// Reads private Zcash payments with a view-only key. Nothing in here can spend money.
// Rules: ZIP 316 (keys and addresses), ZIP 229 (version 6 payments), Zcash protocol 4.20 (private notes).
import { chacha20poly1305 } from '@noble/ciphers/chacha.js';
import { equal, fromLE, hash, join, reader, text, toLE } from './address.mjs';
import { commit, hashToPoint, P, pointBytes, pointFrom, Q } from './pallas.mjs';

export { readAddress, readViewingKey } from './address.mjs';

// --- Keys ---

const expand = (key, ...data) => hash(text('Zcash_ExpandSeed'), 64, key, ...data);

/** The three parts of a view-only key, for normal payments and for those inside the wallet (change). */
function bothSides(fvk) {
  const [ak, nk, rivk] = [fvk.slice(0, 32), fvk.slice(32, 64), fvk.slice(64, 96)];
  const inner = toLE(fromLE(expand(rivk, [0x83], ak, nk)) % Q, 32);
  return [rivk, inner].map((r) => [ak, nk, r]);
}

/** The two keys that open the payments a wallet sent: normal ones, and those inside the wallet. */
export const outgoingKeys = (fvk) => bothSides(fvk).map(([ak, nk, r]) => expand(r, [0x82], ak, nk).slice(32));

/** The two keys that open the payments a wallet received: normal ones, and its own change. */
export const incomingKeys = (fvk) =>
  bothSides(fvk).map(([ak, nk, r]) =>
    commit('z.cash:Orchard-CommitIvk', fromLE(ak) | (fromLE(nk) << 255n), 510, fromLE(r)),
  );

// --- Payments ---

function actions(read) {
  const count = read.size();
  if (count === 0) return [];
  const list = Array.from({ length: count }, () => {
    const a = read.take(820);
    const cut = (from, length) => a.slice(from, from + length);
    return {
      cv: cut(0, 32),
      nf: cut(32, 32),
      cmx: cut(96, 32),
      epk: cut(128, 32),
      enc: cut(160, 580),
      out: cut(740, 80),
    };
  });
  read.take(1 + 8 + 32);
  read.take(read.size());
  read.take(64 * count + 64);
  return list;
}

/** Takes a version 6 payment apart. It stops if even one byte is left over. */
export function readPayment(bytes) {
  const read = reader(bytes);
  const version = fromLE(read.take(4));
  if (version !== 0x80000006n) throw new Error('This is not a version 6 payment.');
  if (fromLE(read.take(4)) !== 0xd884b698n) throw new Error('Unknown kind of payment.');
  read.take(12);
  const inputs = read.size();
  for (let i = 0; i < inputs; i++) {
    read.take(36);
    read.take(read.size());
    read.take(4);
  }
  const outputs = read.size();
  for (let i = 0; i < outputs; i++) {
    read.take(8);
    read.take(read.size());
  }
  if (read.size()) throw new Error('Payments from the old Sapling pool are not supported.');
  if (read.size()) throw new Error('Payments to the old Sapling pool are not supported.');
  const orchard = actions(read).map((a) => ({ ...a, pool: 'Orchard', lead: 2 }));
  const ironwood = actions(read).map((a) => ({ ...a, pool: 'Ironwood', lead: 3 }));
  if (!read.done()) throw new Error('There is unknown data at the end.');
  return { publicInputs: inputs, publicOutputs: outputs, actions: [...orchard, ...ironwood] };
}

function unlock(key, data) {
  try {
    return chacha20poly1305(key, new Uint8Array(12)).decrypt(data);
  } catch {
    return null;
  }
}

/** The public parts of a note, as the network records them. They follow from everything that is written in it. */
export function publicParts(lead, nf, receiver, zatoshi, rseed) {
  const [d, pkd, v] = [receiver.slice(0, 11), receiver.slice(11), toLE(zatoshi, 8)];
  const base = hashToPoint('z.cash:Orchard-gd', d);
  const gd = pointBytes(base);
  const esk = fromLE(expand(rseed, [4], nf)) % Q;
  if (esk === 0n) return null;
  const psi = fromLE(expand(rseed, [9], nf)) % P;
  // Ironwood notes (3) also mix the whole note into this number (ZIP 2005). Orchard notes (2) do not.
  const whole = lead === 3 ? [[11], gd, pkd, v, nf, toLE(psi, 32)] : [[5], nf];
  const rcm = fromLE(expand(rseed, ...whole)) % Q;
  const message = [gd, pkd, v].reduceRight((n, part) => (n << BigInt(8 * part.length)) | fromLE(part), 0n);
  const all = message | (fromLE(nf) << 576n) | (psi << 831n);
  const cmx = () => toLE(commit('z.cash:Orchard-NoteCommit', all, 1086, rcm), 32);
  return { esk, epk: pointBytes(base.multiply(esk)), cmx };
}

/**
 * Checks that this really is the note that the network recorded, and only then returns what it says.
 * Without this, a cheating payer could write a false amount or address for their own key.
 */
function checked(note, pkd, action) {
  if (note[0] !== action.lead) return null;
  const [receiver, zatoshi] = [join(note.slice(1, 12), pkd), fromLE(note.slice(12, 20))];
  const real = publicParts(action.lead, action.nf, receiver, zatoshi, note.slice(20, 52));
  if (!real || !equal(real.epk, action.epk) || !equal(real.cmx(), action.cmx)) return null;
  const memo = note.slice(52);
  const end = memo.findLastIndex((b) => b !== 0) + 1;
  return { receiver, zatoshi, memo: memo[0] <= 0xf4 ? new TextDecoder().decode(memo.slice(0, end)) : '' };
}

export const noteKey = (shared, action) => hash(text('Zcash_OrchardKDF'), 32, pointBytes(shared), action.epk);

/** Opens one payment that this wallet sent. Returns null when the key does not fit, or when the note is false. */
export function openSent(ovk, action) {
  const ock = hash(text('Zcash_Orchardock'), 32, ovk, action.cv, action.cmx, action.epk);
  const opened = unlock(ock, action.out);
  if (!opened) return null;
  const pkd = opened.slice(0, 32);
  const esk = fromLE(opened.slice(32));
  const point = pointFrom(pkd);
  if (!point || esk === 0n || esk >= Q) return null;
  const note = unlock(noteKey(point.multiply(esk), action), action.enc);
  return note && checked(note, pkd, action);
}

/** Opens one payment that this wallet received. Returns null when the key does not fit, or when the note is false. */
export function openReceived(ivk, action) {
  const point = pointFrom(action.epk);
  if (!point) return null;
  const note = unlock(noteKey(point.multiply(ivk), action), action.enc);
  if (!note) return null;
  return checked(note, pointBytes(hashToPoint('z.cash:Orchard-gd', note.slice(1, 12)).multiply(ivk)), action);
}

/** Does this address belong to the wallet of these keys? */
export function isOwnAddress(ivk, receiver) {
  return equal(pointBytes(hashToPoint('z.cash:Orchard-gd', receiver.slice(0, 11)).multiply(ivk)), receiver.slice(11));
}
