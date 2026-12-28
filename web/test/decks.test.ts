import { afterEach, describe, expect, it, vi } from 'vitest';

import { newCodes } from '../src/codes';
import { type Deck, allDecks, forgetDeck, readDeck, saveDeck } from '../src/decks';

const deck = (): Deck => ({
  contract: '0x00000000000000000000000000000000000000AA',
  host: '0x00000000000000000000000000000000000000bb',
  name: 'Lagos meetup',
  codes: newCodes(3),
  best: '100',
  until: 1_800_000_000,
});

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

describe('the saved cards', () => {
  it('come back in the same order, the newest first', () => {
    const [first, second] = [deck(), deck()];
    saveDeck(first);
    saveDeck(second);
    expect(allDecks()).toEqual([second, first]);
  });

  it('are replaced when the giveaway gets its number', () => {
    const cards = deck();
    saveDeck(cards);
    saveDeck({ ...cards, id: '7' });
    expect(allDecks()).toEqual([{ ...cards, id: '7' }]);
    forgetDeck(cards);
    expect(allDecks()).toEqual([]);
  });

  it('never seem saved when the browser refuses or forgets them', () => {
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('full');
    });
    expect(() => saveDeck(deck())).toThrow('full');
    set.mockImplementation(() => undefined);
    expect(() => saveDeck(deck())).toThrow('Not saved');
  });

  it('that are damaged are left out, without losing the others', () => {
    const good = deck();
    const bad = [null, 5, {}, { ...good, codes: ['K7QM'] }, { ...good, host: 'me' }, { ...good, id: '../1' }];
    localStorage.setItem('luckyshield.decks', JSON.stringify([...bad, good]));
    expect(allDecks()).toEqual([good]);
    localStorage.setItem('luckyshield.decks', '{broken');
    expect(allDecks()).toEqual([]);
    expect(readDeck({ ...good, extra: 'text' })).toEqual(good);
  });
});
