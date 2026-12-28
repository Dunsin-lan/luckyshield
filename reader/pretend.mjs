// For tests only: makes Zcash addresses and payments that look like real ones, without the Zcash network. The real
// network would refuse these payments, because they have no proofs. Our reader opens them like any other payment.
import { chacha20poly1305 } from '@noble/ciphers/chacha.js';
import { readFileSync } from 'node:fs';

import { checksum, hash, join, LETTERS, text, toLE, unjumble, xor } from './address.mjs';
import { pointBytes, pointFrom } from './pallas.mjs';
import { noteKey, outgoingKeys, publicParts } from './zcash.mjs';

const bytes = (hex) => new Uint8Array(Buffer.from(hex, 'hex'));
const random = (size) => crypto.getRandomValues(new Uint8Array(size));

const size = (n) => (n < 253 ? [n] : [253, n & 255, n >> 8]);

/** The wallets of the official examples: a viewing key and an address each. */
const rows = JSON.parse(readFileSync(`${import.meta.dirname}/examples/orchard_key_components.json`, 'utf8'));
const names = rows[1][0].split(',').map((n) => n.trim());
export const wallets = rows.slice(2).map((row) => {
  const r = Object.fromEntries(names.map((name, i) => [name, row[i]]));
  const receiver = bytes(r.default_d + r.default_pk_d);
  return { fvk: bytes(r.ak + r.nk + r.rivk), receiver, address: makeAddress('utest', [[3, receiver]]) };
});

/** The reverse of unjumble(). */
function jumble(data) {
  const left = Math.min(64, data.length >> 1);
  const right = data.length - left;
  const h = (i, u) => hash(join(text('UA_F4Jumble_H'), [i, 0, 0]), left, u);
  const g = (i, u) => {
    const parts = Array.from({ length: Math.ceil(right / 64) }, (_, j) =>
      hash(join(text('UA_F4Jumble_G'), [i, j & 255, j >> 8]), 64, u),
    );
    return join(...parts).slice(0, right);
  };
  const [a, b] = [data.slice(0, left), data.slice(left)];
  const x = xor(b, g(0, a));
  const y = xor(a, h(0, x));
  const d = xor(x, g(1, y));
  return join(xor(y, h(1, d)), d);
}

export function makeAddress(prefix, items) {
  const padding = new Uint8Array(16);
  padding.set(text(prefix));
  const mixed = jumble(join(...items.map(([type, value]) => join(size(type), size(value.length), value)), padding));
  const words = [];
  let [bits, held] = [0, 0];
  for (const b of mixed) {
    held = ((held << 8) | b) & 0xfff;
    for (bits += 8; bits >= 5;) words.push((held >> (bits -= 5)) & 31);
  }
  if (bits) words.push((held << (5 - bits)) & 31);
  const check = checksum(prefix, [...words, 0, 0, 0, 0, 0, 0]);
  const last = Array.from({ length: 6 }, (_, i) => (check >> (5 * (5 - i))) & 31);
  return `${prefix}1${[...words, ...last].map((w) => LETTERS[w]).join('')}`;
}

/** One private payment. `says` is the amount that a cheating payer writes in it. */
export function makePayment({ from, receiver, zatoshi, memo = '', says = zatoshi, lead = 3 }) {
  const lock = (key, data) => chacha20poly1305(key, new Uint8Array(12)).encrypt(data);
  // A random number that is small enough for the curve.
  const [nf, rseed] = [join(random(31), [0]), random(32)];
  const real = publicParts(lead, nf, receiver, zatoshi, rseed);
  const cmx = real.cmx();
  const cv = random(32);
  const note = join([lead], receiver.slice(0, 11), toLE(says, 8), rseed, text(memo.padEnd(512, '\0')));
  const pkd = receiver.slice(11);
  const enc = lock(noteKey(pointFrom(pkd).multiply(real.esk), real), note);
  const ock = hash(text('Zcash_Orchardock'), 32, outgoingKeys(from.fvk)[0], cv, cmx, real.epk);
  const out = lock(ock, join(pkd, toLE(real.esk, 32)));
  const action = join(cv, nf, random(32), cmx, real.epk, enc, out);
  const group = join([1], action, new Uint8Array(41), [0], new Uint8Array(128));
  const start = join(toLE(0x80000006n, 4), toLE(0xd884b698n, 4), new Uint8Array(12), [0, 0, 0, 0]);
  return lead === 3 ? join(start, [0], group) : join(start, group, [0]);
}
