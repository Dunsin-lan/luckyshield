// The ZEC address of a winner travels in a locked box. The winner's browser closes it with the public key of the payer,
// which is fixed in the contract. So neither our service nor BNB Chain can read the address.
import { chacha20poly1305 } from '@noble/ciphers/chacha.js';
import { x25519 } from '@noble/curves/ed25519.js';
import { type Hex, bytesToHex, concat, hexToBytes, keccak256, sha256, stringToBytes } from 'viem';

import { type ZecAddress, readZecAddress } from './zec.ts';

/** The prize that a box belongs to. A box of one prize does not open for another. */
export type Place = { cards: string; id: string; number: number };

const SALT = 32;
/** Every address gets the same length, so the size of the box says nothing. */
const ADDRESS = 480;
export const BOX_SIZE = 32 + SALT + ADDRESS + 16;

const placeBytes = ({ cards, id, number }: Place) => stringToBytes(`${cards.toLowerCase()} ${id} ${number}`);
/** Each box has its own key, so the counter of the cipher can always start at zero. */
const NONCE = new Uint8Array(12);
const keyOf = (shared: Uint8Array, from: Uint8Array, to: Uint8Array) =>
  hexToBytes(sha256(concat([stringToBytes('LuckyShield box'), shared, from, to])));

/** Mixed with a secret number. Without that, somebody who knows an address could check if it won here. */
export const sealOf = (salt: Uint8Array, receiver: Uint8Array) => keccak256(concat([salt, receiver]));
/** The fingerprint that the winner signs and BNB Chain stores. It fixes the address and also the box. */
export const fingerprintOf = (seal: Hex, box: Hex) => keccak256(concat([seal, keccak256(box)]));

export function closeBox(payerKey: Hex, { address, receiver }: ZecAddress, place: Place) {
  const salt = crypto.getRandomValues(new Uint8Array(SALT));
  const plain = new Uint8Array(SALT + ADDRESS);
  plain.set(salt);
  plain.set(stringToBytes(address), SALT);
  const { secretKey, publicKey } = x25519.keygen();
  const to = hexToBytes(payerKey);
  const key = keyOf(x25519.getSharedSecret(secretKey, to), publicKey, to);
  const box = bytesToHex(concat([publicKey, chacha20poly1305(key, NONCE, placeBytes(place)).encrypt(plain)]));
  const seal = sealOf(salt, receiver);
  return { box, seal, addressHash: fingerprintOf(seal, box) };
}

/** Only the payer can do this. Returns null when the box is not for this key or this prize, or holds no good address. */
export function openBox(secretKey: Uint8Array, box: Hex, place: Place) {
  try {
    const bytes = hexToBytes(box);
    const from = bytes.slice(0, 32);
    const key = keyOf(x25519.getSharedSecret(secretKey, from), from, x25519.getPublicKey(secretKey));
    const plain = chacha20poly1305(key, NONCE, placeBytes(place)).decrypt(bytes.slice(32));
    const text = new TextDecoder().decode(plain.slice(SALT)).replace(/\0+$/, '');
    const found = readZecAddress(text);
    if ('problem' in found || found.address !== text) return null;
    return { ...found, salt: plain.slice(0, SALT) };
  } catch {
    return null;
  }
}

/**
 * The payer signs this with their BNB Chain wallet, and the signature makes the key of the boxes. A wallet always gives
 * the same signature for the same text, so the key never has to be saved.
 */
export const payerQuestion = (chainId: number) =>
  ({
    domain: { name: 'LuckyShield payer', version: '1', chainId },
    types: { Payer: [{ name: 'purpose', type: 'string' }] },
    primaryType: 'Payer',
    message: {
      purpose: 'This opens the ZEC addresses of all winners. Only sign it on the payer page of LuckyShield.',
    },
  }) as const;

export function payerKeys(signature: Hex) {
  const secretKey = hexToBytes(sha256(concat([stringToBytes('LuckyShield payer key'), hexToBytes(signature)])));
  return { secretKey, publicKey: bytesToHex(x25519.getPublicKey(secretKey)) };
}
