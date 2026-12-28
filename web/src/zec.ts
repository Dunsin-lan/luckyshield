import { formatUnits } from 'viem';

import { readAddress } from '../../reader/address.mjs';

/** The fixed rate of this test version: so many test USDT for one test ZEC. The real price goes up and down. */
export const USDT_PER_ZEC = 400n;
/** The smallest part of a ZEC is a zatoshi. One ZEC has 100,000,000 of them. */
export const zatoshiFor = (amount: bigint) => (amount * 100_000_000n) / (USDT_PER_ZEC * 10n ** 18n);
export const showZec = (zatoshi: bigint) => formatUnits(zatoshi, 8);

/** The payer writes this in the private payment. It ties the payment to one prize, and only the winner can read it. */
export const memoOf = (cards: string, id: string, number: number) =>
  `LuckyShield prize: giveaway ${id}, card ${number} (${cards.slice(2, 10).toLowerCase()})`;

export type ZecAddress = { address: string; receiver: Uint8Array };

/** Checks what a winner pasted. Only a private address of the Zcash TEST network is good. */
export function readZecAddress(pasted: string): ZecAddress | { problem: string } {
  const text = pasted.trim().replace(/^zcash:/i, '');
  if (text === '') return { problem: 'Paste your private ZEC address.' };
  if (/\s/.test(text))
    return {
      problem: 'An address has no spaces. If these are the secret words of a wallet, never type them anywhere.',
    };
  const address = text === text.toUpperCase() ? text.toLowerCase() : text;
  if (address.startsWith('uview')) return { problem: 'This is a viewing key, not an address. Keep it to yourself.' };
  if (/^(u1|zs1|t1|t3|tex1|tu1)/.test(address))
    return { problem: 'This address is for real money. Switch your wallet to Testnet Mode and copy the test address.' };
  if (!address.startsWith('utest1'))
    return { problem: 'This isn’t a private test address. It must start with utest1.' };
  try {
    const { receiver } = readAddress(address);
    if (address.length <= 480) return { address, receiver };
  } catch (error) {
    if (/cannot receive/.test((error as Error).message))
      return { problem: 'This address can’t receive private payments. Copy the private address of your wallet.' };
  }
  return { problem: 'This address has a mistake or is not complete. Copy it again.' };
}
