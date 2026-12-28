// The arithmetic behind private Zcash notes: the Pallas curve, "hash to a point" and the Sinsemilla hash.
// Rules: Zcash protocol 5.4.1.9 (Sinsemilla), 5.4.8.4 (commitments), 5.4.9.8 (hash to a point).
import { weierstrass } from '@noble/curves/abstract/weierstrass.js';
import { blake2b } from '@noble/hashes/blake2.js';

import { fromLE, join, text, toLE, xor } from './address.mjs';

export { fromLE, join, toLE, xor };

export const P = 0x40000000000000000000000000000000224698fc094cf91b992d30ed00000001n;
export const Q = 0x40000000000000000000000000000000224698fc0994a8dd8c46eb2100000001n;
// The Pallas curve: y² = x³ + 5.
export const Point = weierstrass({ p: P, n: Q, h: 1n, a: 0n, b: 5n, Gx: P - 1n, Gy: 2n });
const { Fp } = Point;

export function pointFrom(bytes) {
  const x = fromLE(bytes.slice(0, 31)) | (BigInt(bytes[31] & 127) << 248n);
  if (x >= P) return null;
  try {
    const y = Fp.sqrt((((x * x) % P) * x + 5n) % P);
    return Point.fromAffine({ x, y: (y & 1n) === BigInt(bytes[31] >> 7) ? y : P - y });
  } catch {
    return null;
  }
}
export function pointBytes(point) {
  const { x, y } = point.toAffine();
  const out = toLE(x, 32);
  out[31] |= Number(y & 1n) << 7;
  return out;
}

// Hashing goes to a sister curve first (y² = x³ + Ax + B), and from there to Pallas.
const A = 0x18354a2eb0ea8c9c49be2d7258370742b74134581a27a59f92bb4b0b657a014bn;
const B = 1265n;
const Z = P - 13n;
const TO_PALLAS = [
  0x0e38e38e38e38e38e38e38e38e38e38e4081775473d8375b775f6034aaaaaaabn,
  0x3509afd51872d88e267c7ffa51cf412a0f93b82ee4b994958cf863b02814fb76n,
  0x17329b9ec525375398c7d7ac3d98fd13380af066cfeb6d690eb64faef37ea4f7n,
  0x1c71c71c71c71c71c71c71c71c71c71c8102eea8e7b06eb6eebec06955555580n,
  0x1d572e7ddc099cff5a607fcce0494a799c434ac1c96b6980c47f2ab668bcd71fn,
  0x325669becaecd5d11d13bf2a7f22b105b4abf9fb9a1fc81c2aa3af1eae5b6604n,
  0x1a12f684bda12f684bda12f684bda12f7642b01ad461bad25ad985b5e38e38e4n,
  0x1a84d7ea8c396c47133e3ffd28e7a09507c9dc17725cca4ac67c31d8140a7dbbn,
  0x3fb98ff0d2ddcadd303216cce1db9ff11765e924f745937802e2be87d225b234n,
  0x025ed097b425ed097b425ed097b425ed0ac03e8e134eb3e493e53ab371c71c4fn,
  0x0c02c5bcca0e6b7f0790bfb3506defb65941a3a4a97aa1b35a28279b1d1b42aen,
  0x17033d3c60c68173573b3d7f7d681310d976bbfabbc5661d4d90ab820b12320an,
  0x40000000000000000000000000000000224698fc094cf91b992d30ecfffffde5n,
];

function onSisterCurve(u) {
  const zu2 = Fp.mul(Z, Fp.sqr(u));
  const t = Fp.add(Fp.sqr(zu2), zu2);
  const x1 = Fp.is0(t) ? Fp.div(B, Fp.mul(Z, A)) : Fp.mul(Fp.neg(Fp.div(B, A)), Fp.add(1n, Fp.inv(t)));
  for (const x of [x1, Fp.mul(zu2, x1)]) {
    const square = Fp.create(x ** 3n + A * x + B);
    if (!Fp.is0(square) && Fp.pow(square, (P - 1n) / 2n) !== 1n) continue;
    const y = Fp.sqrt(square);
    return { x, y: (y & 1n) === (u & 1n) ? y : Fp.neg(y) };
  }
}

function toPallas({ x, y }) {
  const k = TO_PALLAS;
  const poly = (...c) => c.reduce((sum, n) => Fp.create(sum * x + n), 0n);
  return Point.fromAffine({
    x: Fp.div(poly(k[0], k[1], k[2], k[3]), poly(1n, k[4], k[5])),
    y: Fp.mul(y, Fp.div(poly(k[6], k[7], k[8], k[9]), poly(1n, k[10], k[11], k[12]))),
  });
}

export function hashToPoint(domain, message) {
  const name = text(`${domain}-pallas_XMD:BLAKE2b_SSWU_RO_`);
  const end = join(name, [name.length]);
  const h = (...data) => blake2b(join(...data), { dkLen: 64 });
  const b0 = h(new Uint8Array(128), message, [0, 128, 0], end);
  const b1 = h(b0, [1], end);
  const b2 = h(xor(b0, b1), [2], end);
  const [p, q] = [b1, b2].map((b) => toPallas(onSisterCurve(fromLE(b.toReversed()) % P)));
  return p.add(q);
}

const known = new Map();
function fixedPoint(domain, message) {
  const key = `${domain}|${message}`;
  if (!known.has(key)) known.set(key, hashToPoint(domain, message));
  return known.get(key);
}

/** Locks a message of `bits` bits with the random number `r`. The result is one number, and nobody can fake it. */
export function commit(domain, message, bits, r) {
  let sum = fixedPoint('z.cash:SinsemillaQ', text(`${domain}-M`));
  for (let at = 0; at < bits; at += 10) {
    const piece = (message >> BigInt(at)) & 1023n;
    sum = sum.add(fixedPoint('z.cash:SinsemillaS', toLE(piece, 4))).add(sum);
  }
  const blind = fixedPoint(`${domain}-r`, new Uint8Array(0));
  return (r === 0n ? sum : sum.add(blind.multiply(r))).toAffine().x;
}
