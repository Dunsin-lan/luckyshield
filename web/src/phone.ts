import { type Address, type Hex, isAddress } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

/**
 * A card that belongs to this phone. The phone makes the key itself, for one card only. It holds no money, but whoever
 * has it can claim the prize of this card. It never leaves the browser, except in the backup link of the guest.
 */
export type PhoneCard = { contract: Address; id: string; number: number; key: Hex };

const PLACE = 'luckyshield.phone';

export const addressOf = (card: PhoneCard) => privateKeyToAccount(card.key).address;

function readPhoneCard(value: unknown): PhoneCard | null {
  if (typeof value !== 'object' || value === null) return null;
  const { contract, id, number, key } = value as Record<string, unknown>;
  if (typeof contract !== 'string' || !isAddress(contract)) return null;
  if (typeof id !== 'string' || !/^\d{1,20}$/.test(id)) return null;
  if (typeof number !== 'number' || !Number.isInteger(number) || number < 1 || number > 500) return null;
  if (typeof key !== 'string' || !/^0x[0-9a-f]{64}$/.test(key)) return null;
  return { contract, id, number, key: key as Hex };
}

export function phoneCards(contract: Address): PhoneCard[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(PLACE) ?? '[]');
    if (!Array.isArray(list)) return [];
    return list.map(readPhoneCard).filter((card) => card !== null && card.contract === contract) as PhoneCard[];
  } catch {
    return [];
  }
}

export const findPhoneCard = (contract: Address, id: string, number: number) =>
  phoneCards(contract).find((card) => card.id === id && card.number === number);

const others = (card: PhoneCard) =>
  phoneCards(card.contract).filter(({ id, number }) => id !== card.id || number !== card.number);

/** Throws when the browser cannot save. */
export function savePhoneCard(card: PhoneCard) {
  localStorage.setItem(PLACE, JSON.stringify([card, ...others(card)]));
  if (findPhoneCard(card.contract, card.id, card.number)?.key !== card.key) throw new Error('Not saved');
}

export const forgetPhoneCard = (card: PhoneCard) => localStorage.setItem(PLACE, JSON.stringify(others(card)));

export const backupLink = (site: string, { id, number, key }: PhoneCard) =>
  `${site}/card#${id}.${number}.${key.slice(2)}`;

/** Reads the part behind the # of a backup link. */
export function readBackup(hash: string, contract: Address): PhoneCard | null {
  const [, id, number, key] = /^(\d{1,20})\.(\d{1,3})\.([0-9a-f]{64})$/.exec(hash) ?? [];
  return id ? readPhoneCard({ contract, id, number: Number(number), key: `0x${key}` }) : null;
}
