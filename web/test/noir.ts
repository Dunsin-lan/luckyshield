// What the tests of the payer share: a pretend NoirWallet, and the page of the payer.
import type { Address } from 'viem';

import { openAsPayer } from '../src/payer';
import { type ZecAddress, readZecAddress } from '../src/zec';
import { type Answer, local, open, openWallet, press } from './world';

export const closeNoir = () => void delete (window as { noirwallet?: unknown }).noirwallet;

export type Sending = { to: string; amount: string; memo: string; fundingSource: string };
/** NoirWallet as a website sees it. It says yes to everything, unless a test gives another answer. */
export type Balance = { spendable: string; shielded: string; synced?: boolean };
let left = 500;
/** A wallet with a lot of ZEC. Like a real one, it has less after each payment. */
export const rich = (): Balance => ({ spendable: String(left), shielded: String(left) });
export function openNoir({ account = local.payerWallet.address, send = pay, balance = rich } = {}) {
  const asked: Sending[] = [];
  const request = async ({ method, params }: { method: string; params?: unknown[] }) => {
    if (method === 'zcash_getAccounts') return null;
    if (method === 'zcash_requestAccounts') return { transparent: 'tm1', shielded: account };
    if (method === 'zcash_getBalance') {
      const { synced = true, ...amounts } = balance();
      return { ...amounts, transparent: '0', accounts: [{ id: 'a', balance: amounts, synced }] };
    }
    if (method !== 'zcash_sendTransaction') throw new Error(`not expected: ${method}`);
    const [payment] = params as [Sending];
    asked.push(payment);
    left--;
    return send(payment);
  };
  Object.assign(window, { noirwallet: { isNoirWallet: true, zcash: { request, on() {}, disconnect() {} } } });
  return asked;
}
export async function pay({ to, amount, memo }: Sending) {
  const { receiver } = readZecAddress(to) as ZecAddress;
  return local.zcash.pay({ receiver, zatoshi: BigInt(Math.round(Number(amount) * 1e8)), memo });
}

export const addressOf = (index = 0) => readZecAddress(local.otherWallets[index]!.address) as ZecAddress;
export const payerAccount = () => local.accounts[8]!;
export const providerOf = (account: Address, answer?: Answer) => {
  const provider = {
    request: (question: { method: string; params?: unknown[] }) => {
      const real = () =>
        question.method === 'eth_requestAccounts'
          ? Promise.resolve([account])
          : (local.reader.request(question as never) as Promise<unknown>);
      return answer ? answer(question, real) : real();
    },
  };
  return { name: 'Test Wallet', provider } as unknown as Parameters<typeof openAsPayer>[0];
};
export const payer = () => openAsPayer(providerOf(payerAccount()));

export const openPage = async () => {
  openWallet(local, payerAccount());
  open('/payer');
  await press('Open with Test Wallet');
};
