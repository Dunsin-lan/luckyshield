import { type Address, type Hex, isAddress } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

import { type Claim, chain, claimOf, contracts, payerKey } from './chain';
import { closeBox } from './box';
import type { PhoneCard } from './phone';
import { askService, sendAndLook } from './service';
import { type ZecAddress, zatoshiFor } from './zec';

/** The message is for the winner. */
export class ClaimProblem extends Error {}

/** What the winner sent. The phone keeps it, so it can send the locked box again when our service lost it. */
type Sent = {
  addressHash: Hex;
  address: string;
  body: { id: string; number: number; seal: Hex; box: Hex; signature: Hex };
};

const PLACE = 'luckyshield.claims';

function allSent(): Sent[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(PLACE) ?? '[]');
    return Array.isArray(list) ? (list as Sent[]).filter((sent) => typeof sent?.addressHash === 'string') : [];
  } catch {
    return [];
  }
}

/** The address that this phone sent for a claim, if it was this phone. */
export const sentFor = (claim: Claim) => allSent().find(({ addressHash }) => addressHash === claim.addressHash);

const domain = () =>
  ({ name: 'LuckyShield', version: '1', chainId: chain.id, verifyingContract: contracts!.cards }) as const;

const isClaimed = async ({ id, number }: PhoneCard) => {
  const claim = await claimOf(BigInt(id), number);
  return claim.claimedAt === 0 ? null : claim;
};

/** Asks for the prize in ZEC. The winner saw the amount and the address before this. */
export async function claimPrize(card: PhoneCard, prize: bigint, to: ZecAddress): Promise<Claim> {
  const { contract, id, number, key } = card;
  const { box, seal, addressHash } = closeBox(await payerKey(), to, { cards: contract, id, number });
  const signature = await privateKeyToAccount(key).signTypedData({
    domain: domain(),
    types: {
      Claim: [
        { name: 'giveaway', type: 'uint256' },
        { name: 'card', type: 'uint32' },
        { name: 'zatoshi', type: 'uint64' },
        { name: 'addressHash', type: 'bytes32' },
      ],
    },
    primaryType: 'Claim',
    message: { giveaway: BigInt(id), card: number, zatoshi: zatoshiFor(prize), addressHash },
  });
  const body = { id, number, seal, box, signature };
  try {
    // Saved first. If the answer gets lost, the phone still knows which address it sent.
    localStorage.setItem(
      PLACE,
      JSON.stringify([{ addressHash, address: to.address, body }, ...allSent()].slice(0, 50)),
    );
  } catch {
    // Claiming also works without it.
  }
  const { found, error } = await sendAndLook('claim', body, () => isClaimed(card));
  if (found?.addressHash === addressHash) return found;
  if (found && sentFor(found)) return found;
  if (found) throw new ClaimProblem('This prize was already claimed on another phone, with your backup link.');
  if (error === 'TooLate') throw new ClaimProblem('The time to claim is over.');
  throw new ClaimProblem('We didn’t get an answer. Try again. That is safe: a prize can only be claimed once.');
}

/** Gives our service the locked box again, in case it lost it. */
export const sendBoxAgain = ({ body }: Sent) => void askService('claim', body);

export const isGoodBnbAddress = (text: string): text is Address => isAddress(text.trim());

/** Nobody paid in 7 days, so the winner takes the USDT on BNB Chain. */
export async function takeUsdt({ id, number, key }: PhoneCard, to: Address): Promise<Claim> {
  const signature = await privateKeyToAccount(key).signTypedData({
    domain: domain(),
    types: {
      TakeUsdt: [
        { name: 'giveaway', type: 'uint256' },
        { name: 'card', type: 'uint32' },
        { name: 'to', type: 'address' },
      ],
    },
    primaryType: 'TakeUsdt',
    message: { giveaway: BigInt(id), card: number, to },
  });
  const { found, error } = await sendAndLook('take', { id, number, to, signature }, async () => {
    const claim = await claimOf(BigInt(id), number);
    return claim.settled ? claim : null;
  });
  if (found) return found;
  if (error === 'TooEarly')
    throw new ClaimProblem('The 7 days of the payer are not over yet. Try again a little later.');
  if (error === 'WrongReceiver')
    throw new ClaimProblem('This address can’t receive it. Use the address of your own wallet.');
  throw new ClaimProblem('We didn’t get an answer. Try again. That is safe: a prize can only be paid once.');
}
