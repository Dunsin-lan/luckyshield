import { encodeAbiParameters, keccak256 } from 'viem';

type Prize = { amount: bigint; count: number };

/**
 * The same draw as in the contract, done again on this device. Like taking cards out of a hat: the random number picks
 * one of the cards that are still in it, once for each prize.
 */
export function repeatDraw(joined: readonly number[], random: bigint, prizeCount: number) {
  const cards = [...joined];
  const count = Math.min(cards.length, prizeCount);
  for (let i = 0; i < count; i++) {
    const text = encodeAbiParameters([{ type: 'uint256' }, { type: 'uint256' }], [random, BigInt(i)]);
    const pick = i + Number(BigInt(keccak256(text)) % BigInt(cards.length - i));
    [cards[i], cards[pick]] = [cards[pick]!, cards[i]!];
  }
  return cards.slice(0, count);
}

/** Which card won which amount. The first winner gets the largest prize. */
export function prizesByCard(winners: readonly number[], prizes: readonly Prize[]) {
  const amounts = prizes.flatMap(({ amount, count }) => Array<bigint>(count).fill(amount));
  return new Map(winners.map((card, place) => [card, amounts[place]!]));
}
