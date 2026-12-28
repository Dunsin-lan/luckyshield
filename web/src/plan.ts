import { formatUnits, parseUnits } from 'viem';

export const MAX_CARDS = 500;
export const MAX_PRIZES = 10;
export const MAX_NAME = 40;
const DAY = 24 * 60 * 60;
const MAX_WAIT = 90 * DAY;
/** The wallet and the network need some time, and the date must still be in the future then. */
const SPARE_TIME = 10 * 60;

/** What the host typed. Everything is text, because a field can be empty or half finished. */
export type Form = {
  name: string;
  cards: string;
  prizes: { id: number; amount: string; count: string }[];
  from: string;
  until: string;
};

export type Prize = { amount: bigint; count: number };
export type Plan = { name: string; cards: number; prizes: Prize[]; total: bigint; from: number; until: number };

export const showUsdt = (amount: bigint) =>
  Number(formatUnits(amount, 18)).toLocaleString('en', { maximumFractionDigits: 2 });

const whole = (text: string) => (/^\d{1,6}$/.test(text.trim()) ? Number(text) : 0);
/** Also takes "20 USDT" and "1,000". A comma in another place, like "1,5", could mean two things. */
function money(text: string) {
  const typed = text.replace(/usdt/i, '').trim();
  const number = /^\d{1,3}(,\d{3})+(\.\d+)?$/.test(typed) ? typed.replaceAll(',', '') : typed;
  return /^\d{1,9}(\.\d{1,2})?$/.test(number) ? parseUnits(number, 18) : 0n;
}

/** The value of a date field, in the time zone of the host. */
export function toField(seconds: number) {
  const date = new Date(seconds * 1000);
  const two = (value: number) => String(value).padStart(2, '0');
  const day = `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
  return `${day}T${two(date.getHours())}:${two(date.getMinutes())}`;
}
const fromField = (text: string) => Math.floor(new Date(text).getTime() / 1000);

export function newForm(now: number): Form {
  const hour = 60 * 60;
  const from = Math.ceil(now / hour) * hour;
  const prizes = [
    { id: 1, amount: '100', count: '1' },
    { id: 2, amount: '20', count: '10' },
    { id: 3, amount: '5', count: '40' },
  ];
  return { name: '', cards: '100', prizes, from: toField(from), until: toField(from + 2 * hour) };
}

export type Check = { ok: boolean; text: string };

export function readForm(form: Form, now: number) {
  const name = form.name.trim();
  const cards = whole(form.cards);
  const [from, until] = [fromField(form.from), fromField(form.until)];
  const lines = form.prizes.map(({ amount, count }) => ({ amount: money(amount), count: whole(count) }));

  // The contract wants the largest prize first, and each amount only once.
  const byAmount = new Map<bigint, number>();
  for (const { amount, count } of lines) byAmount.set(amount, (byAmount.get(amount) ?? 0) + count);
  const prizes = [...byAmount]
    .map(([amount, count]) => ({ amount, count }))
    .sort((a, b) => (a.amount < b.amount ? 1 : -1));
  const total = lines.reduce((sum, { amount, count }) => sum + amount * BigInt(count), 0n);
  const prizeCount = lines.reduce((sum, { count }) => sum + count, 0);

  const check = (ok: boolean, good: string, bad: string): Check => ({ ok, text: ok ? good : bad });
  const complete = lines.length > 0 && lines.every(({ amount, count }) => amount > 0n && count > 0);
  const checks = [
    check(name !== '' && name.length <= MAX_NAME, 'The giveaway has a name', 'Give the giveaway a name'),
    check(complete, 'Every prize has an amount', 'Every prize needs an amount and a number'),
    check(
      cards > 0 && cards <= MAX_CARDS && prizeCount <= cards,
      'There are enough cards for the prizes',
      cards > MAX_CARDS
        ? `You can make ${MAX_CARDS} cards at most`
        : cards > 0
          ? 'You have more prizes than cards'
          : 'Choose the number of cards',
    ),
    check(
      until > from && until >= now + SPARE_TIME && until <= now + MAX_WAIT,
      'The dates are fine',
      Number.isNaN(from) || Number.isNaN(until)
        ? 'Choose both dates'
        : until <= from
          ? 'Joining must end after it starts'
          : until > now + MAX_WAIT
            ? 'Joining must end within 90 days'
            : 'Joining must end at least 10 minutes from now',
    ),
  ];
  const plan: Plan | null = checks.every(({ ok }) => ok) ? { name, cards, prizes, total, from, until } : null;
  return { checks, plan, total, prizeCount, cards, sums: lines.map(({ amount, count }) => amount * BigInt(count)) };
}
