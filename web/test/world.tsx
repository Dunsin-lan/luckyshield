// The real contract on a local blockchain, our service, and a wallet that a test can control.
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { type Address, parseAbi, parseEther } from 'viem';
import { afterAll, afterEach, beforeAll, beforeEach, vi } from 'vitest';

import { startLocal } from '../../scripts/local.mjs';
import { App } from '../src/App';
import { cardsAbi, usdtAbi } from '../src/abi';
import { contracts, loadGiveaway, reader } from '../src/chain';
import { cardAddress, newCodes } from '../src/codes';
import { joinWith } from '../src/join';

export type Request = { method: string; params?: unknown[] };
export type Answer = (request: Request, next: () => Promise<unknown>) => Promise<unknown>;

export const start = () => startLocal(Number(new URL(import.meta.env.VITE_LOCAL_RPC as string).port));
export type Local = Awaited<ReturnType<typeof start>>;

export const usdt = { address: contracts!.usdt, abi: usdtAbi } as const;
export const cards = { address: contracts!.cards, abi: cardsAbi } as const;

export const rpcOf =
  (local: Local) =>
  (method: string, params: unknown[] = []) =>
    local.reader.request({ method, params } as never) as Promise<unknown>;

let close = () => {};
export const closeWallet = () => close();

const FIELDS = 'from to value data chainId gas gasLimit gasPrice maxFeePerGas maxPriorityFeePerGas type'.split(' ');
/** NoirWallet refuses other fields, and transactions without a receiver. So our website must never send those. */
function checkLikeNoirWallet(transaction: unknown) {
  const fields = Object.keys(transaction as object);
  if (!fields.includes('to') || fields.some((field) => !FIELDS.includes(field)))
    throw Object.assign(new Error('Not for NoirWallet: ' + fields.join(' ')), { code: 4200 });
}

/** A wallet that says yes to everything. A test can put its own answers in front. */
export function openWallet(local: Local, account: Address, answer?: Answer) {
  const asked: string[] = [];
  const rpc = rpcOf(local);
  const real = (request: Request) =>
    request.method === 'eth_requestAccounts' ? Promise.resolve([account]) : rpc(request.method, request.params);
  const request = async (question: Request) => {
    asked.push(question.method);
    if (question.method === 'eth_sendTransaction') checkLikeNoirWallet(question.params?.[0]);
    return answer ? answer(question, () => real(question)) : real(question);
  };
  const detail = { info: { uuid: 'test', name: 'Test Wallet' }, provider: { request, on() {}, removeListener() {} } };
  const announce = () => window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail }));
  window.addEventListener('eip6963:requestProvider', announce);
  close = () => window.removeEventListener('eip6963:requestProvider', announce);
  return asked;
}

export const press = async (name: string | RegExp) =>
  userEvent.click(await screen.findByRole('button', { name }, { timeout: 8000 }));

// Below: what the tests of guests and of the draw share. Each of these files has a blockchain of its own.
export let local: Local;
let clean: unknown;
const rpc = (method: string, params: unknown[] = []) => rpcOf(local)(method, params);
export const wait = { timeout: 8000 };
export const now = () => Math.floor(Date.now() / 1000);
export const DAY = 24 * 3600;

export const open = (path: string) => {
  cleanup();
  window.history.replaceState(null, '', path);
  return render(<App />);
};
export const heading = (name: string | RegExp) => screen.findByRole('heading', { name }, wait);
export const pathOf = (link: string) => link.slice(window.location.origin.length);

/** One prize of 100 and two of 5, for as many cards as the test wants. */
export async function create(
  count = 6,
  from = 0,
  until = now() + 7200,
  codes = newCodes(count),
  host = local.accounts[0]!,
) {
  await local.wallet.writeContract({ ...usdt, functionName: 'takeSome', account: host });
  const args = [cards.address, parseEther('110')] as const;
  await local.wallet.writeContract({ ...usdt, functionName: 'approve', args, account: host });
  const prizes = [
    { amount: parseEther('100'), count: 1 },
    { amount: parseEther('5'), count: 2 },
  ];
  await local.wallet.writeContract({
    ...cards,
    functionName: 'create',
    args: [prizes, codes.map(cardAddress), from, until],
    account: host,
  });
  return { id: String(await reader.readContract({ ...cards, functionName: 'giveawayCount' })), codes };
}
const answerAbi = parseAbi(['function lastRequest() view returns (uint256)', 'function answer(uint256, uint256)']);
export async function chainlinkAnswers(random: bigint) {
  const pretend = { address: local.random, abi: answerAbi } as const;
  const request = await reader.readContract({ ...pretend, functionName: 'lastRequest' });
  await local.wallet.writeContract({
    ...pretend,
    functionName: 'answer',
    args: [request, random],
    account: local.accounts[5]!,
  });
}
export const openByHost = (id: string, account = local.accounts[0]!) =>
  local.wallet.writeContract({ ...cards, functionName: 'open', args: [BigInt(id)], value: 10n ** 15n, account });
export const holderOf = (id: string, number: number) =>
  reader.readContract({ ...cards, functionName: 'phoneOf', args: [BigInt(id), number] });
/** The clock of the blockchain and of the page. */
export async function later(seconds: number) {
  await rpc('evm_increaseTime', [seconds]);
  await rpc('evm_mine');
  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + seconds * 1000 });
}

/** A drawn giveaway. All cards that joined on this phone, the one with the largest prize first. */
export async function winners(joined = 3) {
  const { id, codes } = await create();
  const mine = await Promise.all(codes.slice(0, joined).map((code) => joinWith(code, id)));
  await openByHost(id);
  await chainlinkAnswers(12345n);
  const { wins } = await loadGiveaway(BigInt(id));
  return mine
    .map((card) => ({ card, id, prize: wins.get(card.number) ?? 0n }))
    .sort((a, b) => Number(b.prize - a.prize));
}

export function useWorld() {
  beforeAll(async () => {
    local = await start();
  });
  afterAll(() => local?.stop());
  beforeEach(async () => {
    clean = await rpc('evm_snapshot');
    window.scrollTo = () => {};
  });
  afterEach(async () => {
    cleanup();
    closeWallet();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    localStorage.clear();
    local.boxes.clear();
    await rpc('evm_revert', [clean]);
  });
}
