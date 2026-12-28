import { ZcashClient, getZcashProvider } from '@noir-wallet/sdk/chains/zcash';
import { type Address, type Hex, bytesToHex, parseUnits } from 'viem';

import { fingerprintOf, openBox, payerKeys, sealOf } from './box';
import {
  type Claim,
  type Wallet,
  claimOf,
  claimsOf,
  connect,
  contracts,
  lastGiveaway,
  loadGiveaway,
  payerKey,
  payerOf,
  signPayerQuestion,
} from './chain';
import { askService } from './service';
import { PAY_TIME } from './words';
import { memoOf, readZecAddress, showZec, zatoshiFor } from './zec';

/** The message is for the payer. */
export class PayProblem extends Error {}

/** The winner can take the USDT after 7 days. A payment needs time to arrive, so the last day is not safe. */
const SAFE_TIME = PAY_TIME - 24 * 3600;
const LAST_GIVEAWAYS = 50n;
const nowInSeconds = () => Date.now() / 1000;
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export type Payer = { account: Address; secretKey: Uint8Array };

/** Opens the page with the BNB Chain wallet of the payer. Its signature makes the key of the locked addresses. */
export async function openAsPayer(wallet: Wallet): Promise<Payer> {
  const [account, payer, key] = [await connect(wallet), await payerOf(), await payerKey()];
  if (!same(account, payer))
    throw new PayProblem(`This isn’t the account of the payer. Choose ${payer} in the wallet.`);
  const { secretKey, publicKey } = payerKeys(await signPayerQuestion(wallet, account));
  if (publicKey !== key)
    throw new PayProblem('The wallet signed in another way than before, so the addresses stay closed.');
  return { account, secretKey };
}

/** Before the contract exists: shows the two public values that it needs. They are not secret. */
export async function preparePayer(wallet: Wallet) {
  const account = await connect(wallet);
  const [first, second] = [await signPayerQuestion(wallet, account), await signPayerQuestion(wallet, account)];
  if (first !== second)
    throw new PayProblem('This wallet signs differently each time, so it can’t be the wallet of the payer.');
  return { account, publicKey: payerKeys(first).publicKey };
}

// --- What this browser remembers about payments ---

/** `asked`: the wallet was asked, and we don't know the answer. `not`: the payer says that nothing was sent. */
export type Memory = { state: 'asked' | 'not' } | { state: 'sent'; transaction: string };
const PLACE = 'luckyshield.payments';

function memories(): Record<string, Memory> {
  try {
    return (JSON.parse(localStorage.getItem(PLACE) ?? '{}') ?? {}) as Record<string, Memory>;
  } catch {
    return {};
  }
}
export function remember(claim: Claim, memory: Memory) {
  localStorage.setItem(PLACE, JSON.stringify({ ...memories(), [claim.addressHash]: memory }));
}

// --- The prizes ---

type Box = { box: Hex; seal: Hex; sent: string | null };
type Opened = NonNullable<ReturnType<typeof openBox>>;

export type Waiting = { id: string; number: number; claim: Claim } & (
  | { state: 'pay'; to: Opened; box: Box }
  /** Zcash knows it since so many blocks. Null means that it does not know it yet. */
  | { state: 'sent'; to: Opened; box: Box; transaction: string }
  | { state: 'asked'; to: Opened; box: Box }
  | { state: 'stop'; why: string }
);

/** Takes the locked address apart, and checks everything that the winner or our service could have changed. */
export function readWaiting(id: string, number: number, claim: Claim, box: Box | undefined, key: Uint8Array): Waiting {
  const prize = { id, number, claim };
  const stop = (why: string): Waiting => ({ ...prize, state: 'stop', why });
  if (!box) return stop('We don’t have the address yet. It comes when the winner opens the card again.');
  const to = openBox(key, box.box, { cards: contracts!.cards, id, number });
  const isSigned = fingerprintOf(box.seal, box.box) === claim.addressHash;
  if (!to || !isSigned || sealOf(to.salt, to.receiver) !== box.seal)
    return stop('The address doesn’t match what the winner signed. Don’t pay this prize.');
  if (claim.zatoshi !== zatoshiFor(claim.amount))
    return stop('The winner asks for another amount than the fixed rate. Don’t pay this prize.');
  const memory = memories()[claim.addressHash];
  if (memory?.state === 'sent') return { ...prize, state: 'sent', to, box, transaction: memory.transaction };
  if (memory?.state === 'asked') return { ...prize, state: 'asked', to, box };
  // Another browser of the payer sent it.
  if (box.sent && !memory) return { ...prize, state: 'sent', to, box, transaction: box.sent };
  if (nowInSeconds() >= claim.claimedAt + SAFE_TIME)
    return stop('It’s too late to pay this safely. The winner can take the USDT soon.');
  return { ...prize, state: 'pay', to, box };
}

/** All claimed prizes that are not paid, the oldest claim first, and how many are settled. */
export async function loadPrizes({ secretKey }: Payer) {
  const last = await lastGiveaway();
  const ids: bigint[] = [];
  for (let id = last; id > 0n && id > last - LAST_GIVEAWAYS; id--) ids.push(id);
  const giveaways = (await Promise.all(ids.map(loadGiveaway))).filter(({ claimed }) => claimed > 0n);
  const claims = (await Promise.all(giveaways.map(claimsOf))).flat();
  const open = claims.filter(({ claim }) => !claim.settled).sort((a, b) => a.claim.claimedAt - b.claim.claimedAt);
  const boxes: Record<Hex, Box> = {};
  for (let from = 0; from < open.length; from += 50) {
    const hashes = open.slice(from, from + 50).map(({ claim }) => claim.addressHash);
    const { data, error } = await askService<{ boxes: Record<Hex, Box> }>('boxes', { hashes });
    if (error) throw new PayProblem('Our service doesn’t answer. We keep trying.');
    Object.assign(boxes, data!.boxes);
  }
  return {
    waiting: open.map(({ id, number, claim }) =>
      readWaiting(String(id), number, claim, boxes[claim.addressHash], secretKey),
    ),
    paid: claims.filter(({ claim }) => claim.settled).length,
  };
}

// --- Paying ---

const noir = () => {
  const provider = getZcashProvider();
  if (!provider) throw new PayProblem('NoirWallet isn’t in this browser. Install it, then open this page again.');
  return new ZcashClient(provider);
};

/** Checks that NoirWallet uses test money, and the account whose payments our service can see. */
async function openNoir() {
  const wallet = noir();
  const account = (await wallet.getAccounts()) ?? (await wallet.connect());
  const own = readZecAddress(account.shielded);
  if ('problem' in own) throw new PayProblem('Switch NoirWallet to Testnet Mode in its Developer Settings first.');
  const { data, error } = await askService<{ known: boolean }>('payer', { receiver: bytesToHex(own.receiver) });
  if (error) throw new PayProblem('Our service doesn’t answer, so it could not confirm the payment. Nothing was sent.');
  if (!data!.known)
    throw new PayProblem(
      'Our service can’t see the payments of this NoirWallet account. Choose the account of the payer. Nothing was sent.',
    );
  return wallet;
}

/** The list can be old, for example when the computer was asleep. So this looks again just before paying. */
async function checkAgain({ id, number, claim }: Waiting) {
  const { settled } = await claimOf(BigInt(id), number);
  if (settled || nowInSeconds() >= claim.claimedAt + SAFE_TIME)
    throw new PayProblem('This prize can’t be paid safely any more. Nothing was sent.');
  const { data } = await askService<{ boxes: Record<Hex, Box> }>('boxes', { hashes: [claim.addressHash] });
  if (data?.boxes[claim.addressHash]?.sent && memories()[claim.addressHash]?.state !== 'not')
    throw new PayProblem('Another browser already paid this prize. Nothing was sent.');
}

/** Room for the fee of one Zcash payment, in zatoshi. The usual fee is 10,000. */
const FEE_ROOM = 30_000n;

/**
 * NoirWallet still gives the old balance for a while after it sent a payment. So we keep the balance from before the
 * payment, and don't believe it when we get the same one again. After ten minutes, it is not old any more.
 */
let before = { balance: '', until: 0 };
const nameOf = ({ spendable, shielded }: { spendable?: string; shielded: string }) => `${spendable} ${shielded}`;

/**
 * After a payment, the change needs a few blocks before NoirWallet can spend it.
 * - `yes`: there is enough for this prize now.
 * - `wait`: there will be enough when the last payments are confirmed.
 * - `short`: this wallet does not have enough.
 */
export async function readyToPay({ claim }: Waiting): Promise<'yes' | 'wait' | 'short'> {
  const balance = await (await openNoir()).getBalance();
  const { spendable, shielded, accounts } = balance;
  // Just after it wakes up, NoirWallet says zero until it knows more.
  if (accounts.some(({ synced }) => !synced)) return 'wait';
  if (nameOf(balance) === before.balance && Date.now() < before.until) return 'wait';
  const has = (amount: string) => parseUnits(amount, 8) >= claim.zatoshi + FEE_ROOM;
  if (has(spendable ?? shielded)) return 'yes';
  // This also counts the change that is still on its way.
  return has(shielded) ? 'wait' : 'short';
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Asks NoirWallet to pay one prize. The payer approves it there. */
export async function payPrize(prize: Extract<Waiting, { state: 'pay' }>) {
  const { id, number, claim, to } = prize;
  let wallet: ZcashClient;
  let balance = '';
  try {
    wallet = await openNoir();
    await checkAgain(prize);
    balance = await wallet.getBalance().then(nameOf, () => '');
  } catch (error) {
    if (error instanceof PayProblem) throw error;
    throw new PayProblem(`We couldn’t start the payment: ${messageOf(error)}. Nothing was sent.`);
  }
  try {
    // Before the wallet is asked. If this page closes now, we still know that something may have been sent.
    remember(claim, { state: 'asked' });
  } catch {
    throw new PayProblem('This browser can’t save the payment, so we didn’t start it. Allow storage and try again.');
  }
  let transaction: string;
  try {
    transaction = await wallet.sendTransaction({
      to: to.address,
      amount: showZec(claim.zatoshi),
      memo: memoOf(contracts!.cards, id, number),
      fundingSource: 'shielded',
    });
  } catch (error) {
    // NoirWallet only says these before it sends something.
    if (/rejected the transaction|^Invalid params/i.test(messageOf(error))) {
      remember(claim, { state: 'not' });
      throw new PayProblem('You cancelled it in NoirWallet. Nothing was sent.');
    }
    // It says this when it cannot build the payment, so there was nothing to send.
    if (/^Insufficient balance/i.test(messageOf(error))) {
      remember(claim, { state: 'not' });
      throw new PayProblem('NoirWallet doesn’t have enough ZEC ready for this prize. Nothing was sent.');
    }
    throw new PayProblem(`NoirWallet stopped: ${messageOf(error)}. Look in the wallet if the payment was sent.`);
  }
  before = { balance, until: Date.now() + 10 * 60_000 };
  noteTransaction(claim, transaction);
}

/** Returns false when this is not a transaction ID. */
export function noteTransaction(claim: Claim, text: string) {
  const transaction = text.trim().toLowerCase().replace(/^0x/, '');
  if (!/^[0-9a-f]{64}$/.test(transaction)) return false;
  remember(claim, { state: 'sent', transaction });
  return true;
}

/** Tells our service which payment to look for. Returns what to show to the payer. */
export async function reportPayment({ id, number, to, box, transaction }: Extract<Waiting, { state: 'sent' }>) {
  const { data, error } = await askService<{ blocks?: number | null }>('paid', {
    id,
    number,
    seal: box.seal,
    box: box.box,
    salt: bytesToHex(to.salt),
    receiver: bytesToHex(to.receiver),
    transaction,
  });
  if (error === 'WrongPayment' || error === 'PaymentAlreadyUsed')
    return 'This payment doesn’t match the prize. Compare the transaction ID with NoirWallet.';
  if (error && error !== 'AlreadySettled') return 'Our service doesn’t answer. We keep trying.';
  if (data?.blocks === undefined) return 'We saw the payment. Your USDT is on its way.';
  if (data.blocks === null) return 'Sent. Zcash doesn’t show it yet.';
  return `Sent. Waiting for Zcash: ${data.blocks} of 2 blocks. A block takes about a minute.`;
}
