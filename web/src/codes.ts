import { type Hex, keccak256, toBytes } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

/** 32 letters and numbers that people do not mix up. There is no I, L, O or U. */
const LETTERS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const LENGTH = 16;

/**
 * A new secret code for one card. The addresses of all cards are public, so a code must be too long to guess on a
 * computer: 16 letters with 32 choices each.
 */
export function newCode() {
  // 256 is a multiple of 32, so every letter has the same chance.
  return Array.from(crypto.getRandomValues(new Uint8Array(LENGTH)), (byte) => LETTERS[byte % 32]).join('');
}

export function newCodes(count: number) {
  const codes = new Set<string>();
  while (codes.size < count) codes.add(newCode());
  return [...codes];
}

/** Four groups of four, as printed on the card. */
export const showCode = (code: string) => code.replace(/.{4}(?=.)/g, '$& ');

/** Reads a code that somebody typed. It forgives small letters, spaces, and letters that look like numbers. */
export function readCode(text: string) {
  const code = text.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  return code.length === LENGTH && [...code].every((letter) => LETTERS.includes(letter)) ? code : null;
}

/** The secret key that belongs to a code. It signs that a card joins with a phone. */
export const cardKey = (code: string): Hex => keccak256(toBytes(`LuckyShield card: ${code}`));

/** The public address of a card. This is what the contract stores. */
export const cardAddress = (code: string) => privateKeyToAccount(cardKey(code)).address;

/** The link in the QR code. Browsers never send the part after # to a website, so the code stays secret. */
export const cardLink = (site: string, giveaway: string, code: string) => `${site}/card#${giveaway}.${code}`;

/** Reads the part behind the # of such a link. */
export function readCardLink(hash: string) {
  const [, id, text] = /^(\d{1,20})\.([0-9A-Za-z]{16})$/.exec(hash) ?? [];
  const code = text === undefined ? null : readCode(text);
  return id !== undefined && code !== null ? { id, code } : null;
}
