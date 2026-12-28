import {
  type Address,
  type Chain,
  type EIP1193Provider,
  BaseError,
  InsufficientFundsError,
  UserRejectedRequestError,
  createPublicClient,
  createWalletClient,
  custom,
  decodeFunctionResult,
  encodeFunctionData,
  fallback,
  http,
  parseAbi,
  parseEventLogs,
  zeroHash,
} from 'viem';
import { bscTestnet, hardhat } from 'viem/chains';

import { cardsAbi, usdtAbi } from './abi';
import { payerQuestion } from './box';
import { cardAddress } from './codes';
import type { Deck } from './decks';
import deployed from './deployed.json';
import { prizesByCard } from './draw';
import type { Plan } from './plan';

type Network = { chain: Chain; urls: string[]; contracts: { cards: Address; usdt: Address } | null };

const LOCAL: Network = {
  chain: hardhat,
  urls: [import.meta.env.VITE_LOCAL_RPC ?? 'http://127.0.0.1:18545'],
  // scripts/local.mjs always gets these addresses.
  contracts: {
    cards: '0xb19b36b1456e65e3a6d514d3f715f204bd59f431',
    usdt: '0x700b6a60ce7eaaea56f065753d8dcb9653dbad35',
  },
};
const TESTNET: Network = {
  chain: bscTestnet,
  urls: ['https://bsc-testnet-dataseed.bnbchain.org', 'https://bsc-testnet-rpc.publicnode.com'],
  // Empty until the contracts are on BNB testnet. The setup page fills it in.
  contracts: deployed as { cards: Address; usdt: Address } | null,
};

export const isLocal = import.meta.env.MODE === 'practice';
export const { chain, urls, contracts } = isLocal ? LOCAL : TESTNET;

export const reader = createPublicClient({
  chain,
  transport: fallback(urls.map((url) => http(url, { batch: { batchSize: 25 } }))),
});

export type Wallet = { name: string; provider: EIP1193Provider };

/** Finds the wallets in this browser. Each one announces itself when the page asks. */
export function watchWallets(found: (wallets: Wallet[]) => void) {
  const wallets = new Map<string, Wallet>();
  const announce = (event: Event) => {
    const { info, provider } = (
      event as CustomEvent<{ info: { uuid: string; name: string }; provider: EIP1193Provider }>
    ).detail;
    wallets.set(info.uuid, { name: info.name, provider });
    found([...wallets.values()]);
  };
  window.addEventListener('eip6963:announceProvider', announce);
  window.dispatchEvent(new Event('eip6963:requestProvider'));
  // Older wallets, and the browser inside a wallet app.
  const { ethereum } = window as { ethereum?: EIP1193Provider };
  if (wallets.size === 0 && ethereum) found([{ name: 'your wallet', provider: ethereum }]);
  return () => window.removeEventListener('eip6963:announceProvider', announce);
}

export const walletOf = (wallet: Wallet, account?: Address) =>
  createWalletClient({ chain, transport: custom(wallet.provider), ...(account ? { account } : {}) });

export async function connect(wallet: Wallet) {
  const client = walletOf(wallet);
  const [account] = await client.requestAddresses();
  if (!account) throw new Error('The wallet did not share an account.');
  await useOurNetwork(wallet);
  return account;
}

/** The payer signs this to open the locked addresses. It costs nothing, and sends nothing. */
export const signPayerQuestion = (wallet: Wallet, account: Address) =>
  walletOf(wallet, account).signTypedData({ ...payerQuestion(chain.id), account });

async function useOurNetwork(wallet: Wallet) {
  const client = walletOf(wallet);
  if ((await client.getChainId()) === chain.id) return;
  try {
    await client.switchChain({ id: chain.id });
  } catch (error) {
    if (isCancelled(error)) throw error;
    // The wallet does not know this network yet.
    await client.addChain({ chain });
    await client.switchChain({ id: chain.id });
  }
}

const usdt = () => ({ address: contracts!.usdt, abi: usdtAbi }) as const;
const cards = () => ({ address: contracts!.cards, abi: cardsAbi }) as const;

export const usdtOf = (account: Address) =>
  reader.readContract({ ...usdt(), functionName: 'balanceOf', args: [account] });

/** BNB Chain answered, and the answer was no. So nothing happened, and trying again is safe. */
export class Refused extends Error {}

export async function confirmed(hash: `0x${string}`) {
  const receipt = await reader.waitForTransactionReceipt({ hash });
  if (receipt.status !== 'success') throw new Refused();
  return receipt;
}

export async function takeTestUsdt(wallet: Wallet, account: Address) {
  await useOurNetwork(wallet);
  const { request } = await reader.simulateContract({ ...usdt(), functionName: 'takeSome', account });
  await confirmed(await walletOf(wallet, account).writeContract(request));
}

/** Lets the contract take exactly the prize money, and nothing more. */
export async function allowPrizes(wallet: Wallet, account: Address, total: bigint) {
  await useOurNetwork(wallet);
  const args = [account, contracts!.cards] as const;
  if ((await reader.readContract({ ...usdt(), functionName: 'allowance', args })) >= total) return;
  const call = { ...usdt(), functionName: 'approve', args: [contracts!.cards, total] } as const;
  const { request } = await reader.simulateContract({ ...call, account });
  await confirmed(await walletOf(wallet, account).writeContract(request));
}

/** Locks the prizes, and returns the number of the giveaway. */
export async function lockPrizes(wallet: Wallet, account: Address, plan: Plan, codes: string[], asked: () => void) {
  await useOurNetwork(wallet);
  const { request } = await reader.simulateContract({
    ...cards(),
    functionName: 'create',
    args: [plan.prizes, codes.map(cardAddress), plan.from, plan.until],
    account,
  });
  asked();
  const hash = await walletOf(wallet, account).writeContract(request);
  const receipt = await confirmed(hash);
  const [created] = parseEventLogs({ abi: cardsAbi, logs: receipt.logs, eventName: 'Created' });
  if (!created) throw new Error('BNB Chain did not confirm the giveaway.');
  return String(created.args.id);
}

/**
 * Looks for the giveaway of a deck, for when the page was closed before the answer came. The addresses of the cards are
 * public, so somebody else could use them too. That is why the host must also be the same.
 */
export async function findGiveaway(deck: Deck) {
  const first = cardAddress(deck.codes[0]!);
  const last = await reader.readContract({ ...cards(), functionName: 'giveawayCount' });
  for (let id = last; id > 0n && id > last - 200n; id--) {
    if ((await reader.readContract({ ...cards(), functionName: 'cardNumber', args: [id, first] })) !== 1) continue;
    const { host } = await reader.readContract({ ...cards(), functionName: 'giveaway', args: [id] });
    if (host.toLowerCase() === deck.host.toLowerCase()) return String(id);
  }
  return null;
}

export const lastGiveaway = () => reader.readContract({ ...cards(), functionName: 'giveawayCount' });
export const numberOf = (id: bigint, card: Address) =>
  reader.readContract({ ...cards(), functionName: 'cardNumber', args: [id, card] });
export const phoneOf = (id: bigint, number: number) =>
  reader.readContract({ ...cards(), functionName: 'phoneOf', args: [id, number] });

export const claimOf = (id: bigint, number: number) =>
  reader.readContract({ ...cards(), functionName: 'claimOf', args: [id, number] });
export type Claim = Awaited<ReturnType<typeof claimOf>>;
export const NO_PAYMENT = zeroHash;

/** The public key of the payer. It is fixed in the contract, so our website could not secretly change it. */
export const payerKey = () => reader.readContract({ ...cards(), functionName: 'PAYER_KEY' });
export const payerOf = () => reader.readContract({ ...cards(), functionName: 'PAYER' });

/**
 * Finds the giveaway of a written code. The oldest one is the real one: until it was made, nobody else could know the
 * address of the card. Someone can copy the address into a newer giveaway.
 */
export async function giveawayOf(card: Address) {
  const last = await lastGiveaway();
  for (let from = 1n; from <= last; from += 50n) {
    const ids = Array.from({ length: 50 }, (_, i) => from + BigInt(i)).filter((id) => id <= last);
    const numbers = await Promise.all(ids.map((id) => numberOf(id, card)));
    const place = numbers.findIndex((number) => number !== 0);
    if (place !== -1) return ids[place]!;
  }
  return null;
}

/** Everything that the public can see of a giveaway. */
export async function loadGiveaway(id: bigint) {
  const g = await reader.readContract({ ...cards(), functionName: 'giveaway', args: [id] });
  const [prizes, joined, winners] = await Promise.all([
    reader.readContract({ ...cards(), functionName: 'prizesOf', args: [id] }),
    reader.readContract({ ...cards(), functionName: 'joinedCards', args: [id] }),
    g.drawnAt === 0 ? null : reader.readContract({ ...cards(), functionName: 'winners', args: [id] }),
  ]);
  // Two computers of BNB Chain can be a moment apart. Then the next look is better.
  if (joined.length < g.joined) throw new Error('Not up to date');
  return { ...g, id, prizes, joined, winners, wins: prizesByCard(winners ?? [], prizes) };
}
export type Giveaway = Awaited<ReturnType<typeof loadGiveaway>>;

/** The claims of all winners who already claimed. */
export async function claimsOf({ id, winners }: Pick<Giveaway, 'id' | 'winners'>) {
  const claims = (winners ?? []).map(async (number) => ({ id, number, claim: await claimOf(id, number) }));
  return (await Promise.all(claims)).filter(({ claim }) => claim.claimedAt !== 0);
}

export const isMissing = (error: unknown) => error instanceof BaseError && /NoSuchGiveaway/.test(error.message);

const randomAbi = parseAbi(['function calculateRequestPriceNative(uint32, uint32) view returns (uint256)']);

/** Asks Chainlink for the random number. The fee depends on the gas price, so this sends more. The rest comes back. */
export async function openDraw(wallet: Wallet, account: Address, id: bigint) {
  await useOurNetwork(wallet);
  const [to, gas, gasPrice] = await Promise.all([
    reader.readContract({ ...cards(), functionName: 'RANDOM_NUMBERS' }),
    reader.readContract({ ...cards(), functionName: 'CALLBACK_GAS' }),
    reader.getGasPrice(),
  ]);
  const question = { abi: randomAbi, functionName: 'calculateRequestPriceNative' } as const;
  const data = encodeFunctionData({ ...question, args: [gas, 1] });
  const answer = await reader.call({ to, data, account, gasPrice: gasPrice * 2n });
  const value = decodeFunctionResult({ ...question, data: answer.data! }) * 2n;
  const { request } = await reader.simulateContract({ ...cards(), functionName: 'open', args: [id], account, value });
  await confirmed(await walletOf(wallet, account).writeContract(request));
}

/** Sends what nobody won or claimed back to the host. */
export async function finish(wallet: Wallet, account: Address, id: bigint) {
  await useOurNetwork(wallet);
  const { request } = await reader.simulateContract({ ...cards(), functionName: 'finish', args: [id], account });
  await confirmed(await walletOf(wallet, account).writeContract(request));
}

const hasNoFee = (error: unknown) =>
  error instanceof BaseError &&
  (error.walk((e) => e instanceof InsufficientFundsError) !== null || /insufficient funds/i.test(error.message));

/** After the wallet was asked, only these answers prove that nothing was locked. */
export const isSurelyNotLocked = (error: unknown) => error instanceof Refused || isCancelled(error) || hasNoFee(error);

function isCancelled(error: unknown) {
  if ((error as { code?: number } | null)?.code === 4001) return true;
  return error instanceof BaseError && error.walk((e) => e instanceof UserRejectedRequestError) !== null;
}

/** One plain sentence for the person with the wallet. `nothing` says what did not happen. */
export function explain(error: unknown, nothing = 'Nothing was locked.') {
  if (isCancelled(error)) return `You cancelled it in the wallet. ${nothing}`;
  if (hasNoFee(error)) return `Your wallet needs a little test BNB for the fee. ${nothing}`;
  if (error instanceof Refused) return `BNB Chain refused it. ${nothing}`;
  if (error instanceof BaseError) {
    if (/WrongDates/.test(error.message)) return 'The dates don’t fit any more. Choose a later end.';
    if (/TooEarly|TooLate|AlreadyDrawn|AlreadySettled/.test(error.message)) return 'Somebody else was faster.';
    return `It didn’t work: ${error.shortMessage}`;
  }
  return error instanceof Error ? error.message : 'It didn’t work. Try again.';
}
