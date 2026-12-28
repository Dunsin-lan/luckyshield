import { zeroAddress } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';

import { chain, contracts, giveawayOf, loadGiveaway, numberOf, phoneOf } from './chain';
import { cardAddress, cardKey } from './codes';
import { type PhoneCard, addressOf, findPhoneCard, forgetPhoneCard, savePhoneCard } from './phone';
import { sendAndLook } from './service';
import { showTime } from './words';

/** The message is for the guest. */
export class JoinProblem extends Error {}

const TAKEN = 'Somebody already joined with this card. If it wasn’t you, tell the host now, before the draw.';
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const isMine = async (card: PhoneCard) => same(await phoneOf(BigInt(card.id), card.number), addressOf(card));

/** Has this phone already joined with this code? Then it does not have to do it again. */
export async function findJoined(id: string, code: string) {
  const number = await numberOf(BigInt(id), cardAddress(code));
  const card = findPhoneCard(contracts!.cards, id, number);
  return card && (await isMine(card)) ? card : null;
}

/** Puts the card of a backup link on this phone. */
export async function openBackup(card: PhoneCard) {
  if (!(await isMine(card))) throw new JoinProblem('This backup link doesn’t belong to a card that joined.');
  savePhoneCard(card);
}

/** Ties the card to this phone. Without `known`, it looks for the giveaway of the code. */
export async function joinWith(code: string, known?: string): Promise<PhoneCard> {
  const contract = contracts!.cards;
  const address = cardAddress(code);
  const id = known === undefined ? await giveawayOf(address) : BigInt(known);
  const number = id === null ? 0 : await numberOf(id, address);
  if (id === null || number === 0) throw new JoinProblem('We don’t know this code. Compare it with your card.');

  // The same key as last time, if the answer got lost then. The contract only takes the first one.
  const old = findPhoneCard(contract, String(id), number);
  const card = old ?? { contract, id: String(id), number, key: generatePrivateKey() };
  const phone = addressOf(card);

  const holder = await phoneOf(id, number);
  if (same(holder, phone)) return card;
  if (holder !== zeroAddress) throw new JoinProblem(TAKEN);
  const { joinFrom, joinUntil, openedAt } = await loadGiveaway(id);
  const now = Date.now() / 1000;
  if (openedAt !== 0 || now >= joinUntil) throw new JoinProblem('Joining is over, so this card can’t join any more.');
  if (now < joinFrom)
    throw new JoinProblem(`Joining starts on ${showTime(joinFrom)}. Keep your code secret until then.`);

  try {
    // Saved before it is sent. Without this key, nobody could claim the prize.
    savePhoneCard(card);
  } catch {
    throw new JoinProblem('This browser can’t save your card. Open the link in Chrome or Safari, not in private mode.');
  }
  const signature = await privateKeyToAccount(cardKey(code)).signTypedData({
    domain: { name: 'LuckyShield', version: '1', chainId: chain.id, verifyingContract: contract },
    types: {
      Join: [
        { name: 'giveaway', type: 'uint256' },
        { name: 'phone', type: 'address' },
      ],
    },
    primaryType: 'Join',
    message: { giveaway: id, phone },
  });

  // Only BNB Chain can say that the card joined. The phone does not believe our service.
  const { found, error } = await sendAndLook('join', { id: String(id), phone, signature }, async () => {
    const now = await phoneOf(id, number);
    return now === zeroAddress ? null : now;
  });
  if (found && same(found, phone)) return card;
  if (found) {
    forgetPhoneCard(card);
    throw new JoinProblem(TAKEN);
  }
  if (error === 'JoiningIsClosed') throw new JoinProblem('Joining is over, so this card can’t join any more.');
  throw new JoinProblem('We didn’t get an answer. Press Join again. That is safe: your card can only join once.');
}
