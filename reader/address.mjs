// Reads Zcash addresses and viewing keys. It is small, because the phone of a winner loads it too.
// Rules: ZIP 316.
import { blake2b } from '@noble/hashes/blake2.js';

export const text = (s) => new TextEncoder().encode(s);
export const join = (...parts) => Uint8Array.from(parts.flatMap((p) => [...p]));
export const xor = (a, b) => a.map((x, i) => x ^ b[i]);
export const fromLE = (bytes) => bytes.reduceRight((n, b) => (n << 8n) | BigInt(b), 0n);
export const toLE = (n, size) => Uint8Array.from({ length: size }, (_, i) => Number((n >> BigInt(8 * i)) & 255n));
export const equal = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
export const hash = (personalization, dkLen, ...data) => blake2b(join(...data), { dkLen, personalization });

export function reader(bytes) {
  let at = 0;
  const take = (n) => {
    if (!Number.isSafeInteger(n) || n < 0 || at + n > bytes.length) throw new Error('The data ends too early.');
    return bytes.slice(at, (at += n));
  };
  const size = () => {
    const [first] = take(1);
    return first < 253 ? first : Number(fromLE(take({ 253: 2, 254: 4, 255: 8 }[first])));
  };
  return { take, size, done: () => at === bytes.length };
}

export const LETTERS = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
/** The last six letters of an address check all the others. This is that calculation. */
export function checksum(prefix, words) {
  let check = 1;
  const codes = [...prefix].map((c) => c.charCodeAt(0));
  for (const v of [...codes.map((c) => c >> 5), 0, ...codes.map((c) => c & 31), ...words]) {
    const top = check >>> 25;
    check = ((check & 0x1ffffff) << 5) ^ v;
    [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3].forEach((g, i) => (check ^= (top >> i) & 1 ? g : 0));
  }
  return (check ^ 0x2bc830a3) >>> 0;
}
function bech32m(value) {
  const at = value.lastIndexOf('1');
  if (at < 1 || value !== value.toLowerCase()) throw new Error('This is not a Zcash key or address.');
  const prefix = value.slice(0, at);
  const words = [...value.slice(at + 1)].map((c) => LETTERS.indexOf(c));
  if (words.includes(-1)) throw new Error('There is a wrong character in the key or address.');
  if (checksum(prefix, words) !== 0) throw new Error('The key or address is incomplete or has a mistake.');
  const bytes = [];
  let bits = 0;
  let held = 0;
  for (const w of words.slice(0, -6)) {
    held = ((held << 5) | w) & 0xfff;
    bits += 5;
    if (bits >= 8) bytes.push((held >> (bits -= 8)) & 255);
  }
  return { prefix, bytes: Uint8Array.from(bytes) };
}

export function unjumble(data) {
  const left = Math.min(64, data.length >> 1);
  const right = data.length - left;
  const h = (i, u) => hash(join(text('UA_F4Jumble_H'), [i, 0, 0]), left, u);
  const g = (i, u) => {
    const parts = Array.from({ length: Math.ceil(right / 64) }, (_, j) =>
      hash(join(text('UA_F4Jumble_G'), [i, j & 255, j >> 8]), 64, u),
    );
    return join(...parts).slice(0, right);
  };
  const [c, d] = [data.slice(0, left), data.slice(left)];
  const y = xor(c, h(1, d));
  const x = xor(d, g(1, y));
  const a = xor(y, h(0, x));
  return join(a, xor(x, g(0, a)));
}

function parts(value) {
  const { prefix, bytes } = bech32m(value);
  if (bytes.length < 48) throw new Error('The key or address is too short.');
  const plain = unjumble(bytes);
  const padding = new Uint8Array(16);
  padding.set(text(prefix).slice(0, 16));
  if (!equal(plain.slice(-16), padding)) throw new Error('The key or address is damaged.');
  const read = reader(plain.slice(0, -16));
  const items = new Map();
  while (!read.done()) {
    const type = read.size();
    items.set(type, read.take(read.size()));
  }
  return { prefix, items };
}

export function readViewingKey(value) {
  const { prefix, items } = parts(value);
  const fvk = items.get(3);
  if (!fvk || fvk.length !== 96) throw new Error('This key has no private part that we can use.');
  return { prefix, fvk };
}

export function readAddress(value) {
  const { prefix, items } = parts(value);
  const receiver = items.get(3);
  if (!receiver || receiver.length !== 43) throw new Error('This address cannot receive this kind of private payment.');
  return { prefix, receiver };
}
