import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { chacha20poly1305 } from '@noble/ciphers/chacha.js';
import { blake2b } from '@noble/hashes/blake2.js';
import { makeAddress, makePayment, wallets } from './pretend.mjs';
import { hashToPoint, pointBytes, pointFrom, Q } from './pallas.mjs';
import {
  incomingKeys,
  isOwnAddress,
  openReceived,
  openSent,
  outgoingKeys,
  readAddress,
  readPayment,
  readViewingKey,
} from './zcash.mjs';

const bytes = (hex) => Uint8Array.from(Buffer.from(hex, 'hex'));
const hex = (b) => Buffer.from(b).toString('hex');
function examples(name) {
  const [, [names], ...rows] = JSON.parse(readFileSync(new URL(`examples/${name}.json`, import.meta.url)));
  const keys = names.split(',').map((n) => n.trim());
  return rows.map((row) => Object.fromEntries(keys.map((k, i) => [k, row[i]])));
}

test('official examples: the keys that open sent payments', () => {
  const rows = examples('orchard_key_components');
  assert.ok(rows.length >= 10);
  for (const r of rows) {
    const keys = outgoingKeys(bytes(r.ak + r.nk + r.rivk)).map(hex);
    assert.deepEqual(keys, [r.ovk, r.internal_ovk]);
  }
});

test('official examples: viewing keys', () => {
  const rows = examples('unified_full_viewing_keys').filter((r) => r.orchard_fvk_bytes);
  assert.ok(rows.length >= 5);
  for (const r of rows) assert.equal(hex(readViewingKey(r.unified_fvk).fvk), r.orchard_fvk_bytes);
});

test('official examples: private addresses', () => {
  const rows = examples('unified_address').filter((r) => r.orchard_raw_addr);
  assert.ok(rows.length >= 5);
  for (const r of rows) assert.equal(hex(readAddress(r.unified_addr).receiver), r.orchard_raw_addr);
});

const sent = examples('orchard_note_encryption');
const names = sent[0];
const action = (r, lead = 2) => ({
  cv: bytes(r.cv_net),
  nf: bytes(r.rho),
  cmx: bytes(r.cmx),
  epk: bytes(r.ephemeral_key),
  enc: bytes(r.c_enc),
  out: bytes(r.c_out),
  lead,
});

test('official examples: open a sent payment and read the address, amount and memo', () => {
  assert.ok(sent.length >= 10, Object.keys(names).join());
  for (const r of sent) {
    const open = openSent(bytes(r.ovk), action(r));
    assert.equal(hex(open.receiver), r.default_d + r.default_pk_d);
    assert.equal(open.zatoshi, Buffer.from(r.p_enc, 'hex').readBigUInt64LE(12));
  }
});

test('a different key opens nothing', () => {
  sent.forEach((r, i) => assert.equal(openSent(bytes(sent[(i + 1) % sent.length].ovk), action(r)), null));
});

test('one changed bit anywhere in the payment opens nothing', () => {
  for (const part of ['cv', 'nf', 'cmx', 'epk', 'enc', 'out']) {
    const a = action(sent[0]);
    a[part][5] ^= 1;
    assert.equal(openSent(bytes(sent[0].ovk), a), null, part);
  }
});

test('a note of the wrong kind for its pool is refused', () => {
  assert.equal(openSent(bytes(sent[0].ovk), action(sent[0], 3)), null);
});

test('a mistake in a key or address is noticed', () => {
  const key = examples('unified_full_viewing_keys')[0].unified_fvk;
  for (const wrong of [key.slice(0, -1), key.replace('q', 'p'), key + 'q', '', 'hello'])
    assert.throws(() => readViewingKey(wrong));
});

const ours = new Uint8Array(readFileSync(new URL('examples/our-payment.bin', import.meta.url)));

test('our real payment: private on both sides, and every byte is understood', () => {
  const p = readPayment(ours);
  assert.equal(p.publicInputs, 0);
  assert.equal(p.publicOutputs, 0);
  assert.ok(p.actions.length > 0 && p.actions.every((a) => a.pool === 'Ironwood'));
  assert.throws(() => readPayment(ours.slice(0, -1)));
  assert.throws(() => readPayment(Uint8Array.from([...ours, 0])));
});

test("our real payment stays closed for a stranger's key", () => {
  for (const r of examples('orchard_key_components'))
    for (const ovk of outgoingKeys(bytes(r.ak + r.nk + r.rivk)))
      for (const a of readPayment(ours).actions) assert.equal(openSent(ovk, a), null);
});

const ivk = (hexValue) => bytes(hexValue).reduceRight((n, b) => (n << 8n) | BigInt(b), 0n);

test('official examples: the keys that open received payments and change', () => {
  for (const r of examples('orchard_key_components'))
    assert.deepEqual(incomingKeys(bytes(r.ak + r.nk + r.rivk)), [ivk(r.ivk), ivk(r.internal_ivk)]);
});

test('official examples: open a received payment', () => {
  sent.forEach((r, i) => {
    const key = (row) => ivk(row.incoming_viewing_key.slice(64));
    const open = openReceived(key(r), action(r));
    assert.equal(hex(open.receiver), r.default_d + r.default_pk_d);
    assert.equal(open.zatoshi, Buffer.from(r.p_enc, 'hex').readBigUInt64LE(12));
    assert.equal(openReceived(key(sent[(i + 1) % sent.length]), action(r)), null);
  });
});

// Locks an official Ironwood note in the way a wallet does. `says` is the amount that is written inside.
const OVK = new Uint8Array(32).fill(7);
function ironwood(r, says = r.note_v) {
  const [nf, rseed] = [bytes(r.note_rho), bytes(r.note_rseed)];
  const h = (person, dkLen, ...data) =>
    blake2b(Buffer.concat(data.map((d) => Uint8Array.from(d))), {
      dkLen,
      personalization: new TextEncoder().encode(person),
    });
  const secret = ivk(hex(h('Zcash_ExpandSeed', 64, rseed, [4], nf))) % Q;
  const epk = pointBytes(hashToPoint('z.cash:Orchard-gd', bytes(r.default_d)).multiply(secret));
  const pkd = bytes(r.default_pk_d);
  const lock = (key, data) => chacha20poly1305(key, new Uint8Array(12)).encrypt(Uint8Array.from(data));
  const amount = Buffer.alloc(8);
  amount.writeBigUInt64LE(BigInt(says));
  const note = Buffer.concat([
    Uint8Array.of(3),
    bytes(r.default_d),
    amount,
    rseed,
    Buffer.from('card 12'.padEnd(512, '\0')),
  ]);
  const [cv, cmx] = [new Uint8Array(32), bytes(r.note_qr_cmx)];
  const esk = bytes(secret.toString(16).padStart(64, '0')).reverse();
  const enc = lock(h('Zcash_OrchardKDF', 32, pointBytes(pointFrom(pkd).multiply(secret)), epk), note);
  const out = lock(h('Zcash_Orchardock', 32, OVK, cv, cmx, epk), Buffer.concat([pkd, esk]));
  return { cv, nf, cmx, epk, enc, out, lead: 3 };
}

test('official Ironwood notes: the payer and the receiver read the same, and it is what the network recorded', () => {
  const rows = examples('ironwood_notes');
  assert.equal(rows.length, 10);
  for (const r of rows) {
    const expected = { receiver: bytes(r.default_d + r.default_pk_d), zatoshi: BigInt(r.note_v), memo: 'card 12' };
    assert.deepEqual(openSent(OVK, ironwood(r)), expected);
    assert.deepEqual(openReceived(ivk(r.ivk), ironwood(r)), expected);
  }
});

test('a payer who writes a false amount is caught', () => {
  const [r] = examples('ironwood_notes');
  const false_ = ironwood(r, BigInt(r.note_v) + 1n);
  assert.equal(openSent(OVK, false_), null);
  assert.equal(openReceived(ivk(r.ivk), false_), null);
});

test('knows if an address belongs to a wallet', () => {
  const [mine, other] = wallets;
  const [key] = incomingKeys(mine.fvk);
  assert.equal(isOwnAddress(key, mine.receiver), true);
  assert.equal(isOwnAddress(key, other.receiver), false);
});

test('pretend addresses follow the official rules', () => {
  const rows = examples('unified_address').filter((r) => r.orchard_raw_addr);
  for (const r of rows) {
    const items = [
      [0, r.p2pkh_bytes],
      [1, r.p2sh_bytes],
      [2, r.sapling_raw_addr],
      [3, r.orchard_raw_addr],
      [r.unknown_typecode, r.unknown_bytes],
    ].filter(([, value]) => value);
    assert.equal(
      makeAddress(
        'u',
        items.map(([type, value]) => [type, bytes(value)]),
      ),
      r.unified_addr,
    );
  }
  const { address, receiver } = wallets[0];
  assert.deepEqual(readAddress(address), { prefix: 'utest', receiver });
});

test('pretend payments open like real ones, and lies are noticed in both kinds', () => {
  const [from, to, stranger] = wallets;
  for (const lead of [2, 3]) {
    const payment = { from, receiver: to.receiver, zatoshi: 250_000n, memo: 'giveaway 3, card 12', lead };
    const [one, ...none] = readPayment(makePayment(payment)).actions;
    assert.equal(none.length, 0);
    const expected = { receiver: to.receiver, zatoshi: 250_000n, memo: payment.memo };
    assert.deepEqual(openSent(outgoingKeys(from.fvk)[0], one), expected);
    assert.deepEqual(openReceived(incomingKeys(to.fvk)[0], one), expected);
    assert.equal(openSent(outgoingKeys(stranger.fvk)[0], one), null);
    const [lie] = readPayment(makePayment({ ...payment, says: 250_001n })).actions;
    assert.equal(openSent(outgoingKeys(from.fvk)[0], lie), null);
  }
});
