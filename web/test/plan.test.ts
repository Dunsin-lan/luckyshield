import { describe, expect, it } from 'vitest';
import { parseUnits } from 'viem';

import { type Form, newForm, readForm, showUsdt, toField } from '../src/plan';

const NOW = Math.floor(new Date('2027-01-05T10:20:00').getTime() / 1000);
const HOUR = 3600;
const usdt = (amount: string) => parseUnits(amount, 18);
const form = (changes: Partial<Form> = {}): Form => ({ ...newForm(NOW), name: 'Lagos meetup', ...changes });
const prize = (amount: string, count: string, id = 1) => ({ id, amount, count });
const problems = (changes: Partial<Form>) =>
  readForm(form(changes), NOW)
    .checks.filter(({ ok }) => !ok)
    .map(({ text }) => text);

describe('the form', () => {
  it('starts with an example that only needs a name', () => {
    expect(problems({ name: ' ' })).toEqual(['Give the giveaway a name']);
    const { plan } = readForm(form(), NOW);
    expect(plan).toMatchObject({ name: 'Lagos meetup', cards: 100, total: usdt('500') });
    expect(plan!.until - plan!.from).toBe(2 * HOUR);
    expect(plan!.from).toBe(Math.floor(new Date('2027-01-05T11:00:00').getTime() / 1000));
  });

  it('puts the prizes in the order that the contract wants, and joins equal ones', () => {
    const prizes = [prize('5', '2'), prize('100', '1', 2), prize('5.00', '3', 3), prize('0.5', '1', 4)];
    const { plan, sums } = readForm(form({ prizes }), NOW);
    expect(plan!.prizes).toEqual([
      { amount: usdt('100'), count: 1 },
      { amount: usdt('5'), count: 5 },
      { amount: usdt('0.5'), count: 1 },
    ]);
    expect(plan!.total).toBe(usdt('125.5'));
    expect(sums).toEqual([usdt('10'), usdt('100'), usdt('15'), usdt('0.5')]);
  });

  it('says what is wrong with the prizes', () => {
    const wrong = ['Every prize needs an amount and a number'];
    expect(problems({ prizes: [] })).toEqual(wrong);
    for (const [typed, value] of [
      ['20 USDT', '20'],
      ['20usdt', '20'],
      ['1,000', '1000'],
      ['12,500.50', '12500.5'],
    ] as const) {
      expect(readForm(form({ prizes: [prize(typed, '1')] }), NOW).sums, typed).toEqual([usdt(value)]);
    }
    for (const amount of ['', '0', '-5', '1.234', 'abc', '1e9', '1,5', '1,00', 'USDT']) {
      expect(problems({ prizes: [prize(amount, '1')] }), amount).toEqual(wrong);
    }
    for (const count of ['', '0', '1.5', '-1']) expect(problems({ prizes: [prize('5', count)] }), count).toEqual(wrong);
  });

  it('says what is wrong with the number of cards', () => {
    expect(problems({ cards: '51' })).toEqual([]);
    expect(problems({ cards: '50' })).toEqual(['You have more prizes than cards']);
    expect(problems({ cards: '500' })).toEqual([]);
    expect(problems({ cards: '501' })).toEqual(['You can make 500 cards at most']);
    for (const cards of ['', '0', '1.5']) expect(problems({ cards })).toEqual(['Choose the number of cards']);
  });

  it('says what is wrong with the dates', () => {
    const at = (seconds: number) => toField(NOW + seconds);
    expect(problems({ from: at(-HOUR), until: at(600) })).toEqual([]);
    expect(problems({ from: at(-HOUR), until: at(540) })).toEqual(['Joining must end at least 10 minutes from now']);
    expect(problems({ from: at(HOUR), until: at(HOUR) })).toEqual(['Joining must end after it starts']);
    expect(problems({ until: at(90 * 24 * HOUR) })).toEqual([]);
    expect(problems({ until: at(90 * 24 * HOUR + 60) })).toEqual(['Joining must end within 90 days']);
    expect(problems({ until: '' })).toEqual(['Choose both dates']);
  });

  it('shows money in a way that people read', () => {
    expect([usdt('1000'), usdt('0.5'), usdt('1234567.25')].map(showUsdt)).toEqual(['1,000', '0.5', '1,234,567.25']);
  });
});
