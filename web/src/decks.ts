import { type Address, isAddress } from 'viem';

import { readCode } from './codes';

/** The cards of one giveaway, with their secret codes. They only exist in the browser of the host. */
export type Deck = {
  contract: Address;
  host: Address;
  name: string;
  /** Card number 1 is the first one. */
  codes: string[];
  /** The largest prize, in USDT, for the text on the card. */
  best: string;
  until: number;
  /** The number of the giveaway. It is missing until BNB Chain has confirmed it. */
  id?: string;
};

const PLACE = 'luckyshield.decks';

export function readDeck(value: unknown): Deck | null {
  if (typeof value !== 'object' || value === null) return null;
  const { contract, host, name, codes, best, until, id } = value as Record<string, unknown>;
  const good =
    typeof contract === 'string' &&
    isAddress(contract) &&
    typeof host === 'string' &&
    isAddress(host) &&
    typeof name === 'string' &&
    name.length <= 100 &&
    typeof best === 'string' &&
    best.length <= 20 &&
    Number.isSafeInteger(until) &&
    Array.isArray(codes) &&
    codes.length > 0 &&
    codes.length <= 500 &&
    codes.every((code) => typeof code === 'string' && readCode(code) === code) &&
    (id === undefined || (typeof id === 'string' && /^\d{1,20}$/.test(id)));
  return good
    ? { contract, host, name, codes, best, until: until as number, ...(id === undefined ? {} : { id }) }
    : null;
}

export function allDecks(): Deck[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(PLACE) ?? '[]');
    return Array.isArray(list) ? list.map(readDeck).filter((deck) => deck !== null) : [];
  } catch {
    return [];
  }
}

const isSame = (a: Deck, b: Deck) => a.contract === b.contract && a.codes[0] === b.codes[0];

/** Adds the deck, or replaces the older copy of the same one. Throws when the browser cannot save. */
export function saveDeck(deck: Deck) {
  localStorage.setItem(PLACE, JSON.stringify([deck, ...allDecks().filter((other) => !isSame(other, deck))]));
  if (!allDecks().some((other) => isSame(other, deck) && other.id === deck.id)) throw new Error('Not saved');
}

export function forgetDeck(deck: Deck) {
  localStorage.setItem(PLACE, JSON.stringify(allDecks().filter((other) => !isSame(other, deck))));
}

export function downloadText(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
  const link = Object.assign(document.createElement('a'), { href: url, download: name });
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
