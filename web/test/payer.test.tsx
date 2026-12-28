import { fireEvent, screen, waitFor } from '@testing-library/react';
import { parseEther, zeroHash } from 'viem';
import { afterEach, describe, expect, it, vi } from 'vitest';

// A blockchain of its own, so all test files can run at the same time.
vi.hoisted(() => {
  for (const name of ['VITE_LOCAL_RPC', 'VITE_SERVICE'])
    import.meta.env[name] = (import.meta.env[name] as string).replace(/\d+$/, (port) => String(Number(port) + 4));
});

import { makeAddress } from '../../reader/pretend.mjs';
import { closeBox } from '../src/box';
import { claimOf, contracts, payerKey, usdtOf } from '../src/chain';
import { claimPrize, sentFor, takeUsdt } from '../src/claim';
import {
  type Waiting,
  loadPrizes,
  openAsPayer,
  payPrize,
  preparePayer,
  readWaiting,
  remember,
  reportPayment,
} from '../src/payer';
import { memoOf } from '../src/zec';
import { addressOf, closeNoir, openNoir, openPage, pay, payer, payerAccount, providerOf } from './noir';
import { type Answer, DAY, heading, later, local, open, openWallet, press, useWorld, wait, winners } from './world';

useWorld();
afterEach(closeNoir);

async function claimed(index = 0) {
  const { card, prize, id } = (await winners())[index]!;
  const claim = await claimPrize(card, prize, addressOf());
  return { card, prize, id, claim };
}
const only = async () => (await loadPrizes(await payer())).waiting[0]!;
type Payable = Extract<Waiting, { state: 'pay' }>;

describe('the page of the payer', () => {
  it('pays a winner with one approval, and brings the USDT', async () => {
    const { id, card } = await claimed();
    const asked = openNoir();
    const before = await usdtOf(payerAccount());
    await openPage();
    await heading('1 prize waits');
    screen.getByText(`Giveaway ${id}, card 00${card.number}. You get 100 test USDT.`);
    await press('Pay 0.25 test ZEC');
    await screen.findByText(/Waiting for Zcash: 0 of 2|doesn’t show it yet/, {}, wait);
    expect(asked).toEqual([
      {
        to: addressOf().address,
        amount: '0.25',
        memo: memoOf(contracts!.cards, id, card.number),
        fundingSource: 'shielded',
      },
    ]);
    // The button is gone, also when the page is opened again. So the payer can't pay twice.
    expect(screen.queryByRole('button', { name: /^Pay/ })).toBeNull();
    await openPage();
    await screen.findByText(/Waiting for Zcash: 0 of 2/, {}, wait);
    expect(screen.queryByRole('button', { name: /^Pay/ })).toBeNull();
    // Another browser of the payer knows it from our service.
    localStorage.clear();
    local.zcash.nextBlock();
    local.zcash.nextBlock();
    await openPage();
    await screen.findByText(/Your USDT is on its way/, {}, wait);
    await waitFor(async () => expect((await usdtOf(payerAccount())) - before).toBe(parseEther('100')), wait);
    await openPage();
    await heading('0 prizes wait');
    screen.getByText('Finished before: 1');
    expect(asked).toHaveLength(1);
  });

  it('opens only for the payer', async () => {
    openWallet(local, local.accounts[1]!);
    open('/payer');
    await press('Open with Test Wallet');
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/isn’t the account of the payer/), wait);
    // A wallet that signs in another way gets another key, and that one opens nothing.
    const other: Answer = async ({ method }, next) => {
      if (method !== 'eth_signTypedData_v4') return next();
      return `0x${'12'.repeat(65)}`;
    };
    await expect(openAsPayer(providerOf(payerAccount(), other))).rejects.toThrow(/stay closed/);
  });

  it('makes the public key before the contract exists, and notices a wallet that never signs the same', async () => {
    const { account, publicKey } = await preparePayer(providerOf(payerAccount()));
    expect(account.toLowerCase()).toBe(payerAccount().toLowerCase());
    expect(publicKey).toBe(await payerKey());
    let count = 10;
    const other: Answer = async ({ method }, next) =>
      method === 'eth_signTypedData_v4' ? `0x${String(count++).repeat(65)}` : next();
    await expect(preparePayer(providerOf(payerAccount(), other))).rejects.toThrow(/differently each time/);
  });

  it('does not ask for a payment that we could not see, or with real money', async () => {
    const { claim } = await claimed();
    const prize = (await only()) as Payable;
    await expect(payPrize(prize)).rejects.toThrow(/isn’t in this browser/);
    const wrongAccount = openNoir({ account: local.otherWallets[2]!.address });
    await expect(payPrize(prize)).rejects.toThrow(/can’t see the payments/);
    const real = openNoir({ account: makeAddress('u', [[3, local.payerWallet.receiver]]) });
    await expect(payPrize(prize)).rejects.toThrow(/Testnet Mode/);
    const good = openNoir();
    const fetch_ = globalThis.fetch;
    vi.stubGlobal('fetch', (to: string, options: RequestInit) =>
      String(to).includes('/api/') ? Promise.reject(new Error('off')) : fetch_(to, options),
    );
    await expect(payPrize(prize)).rejects.toThrow(/doesn’t answer.*Nothing was sent/);
    vi.unstubAllGlobals();
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('full');
    });
    await expect(payPrize(prize)).rejects.toThrow(/can’t save the payment/);
    expect([...wrongAccount, ...real, ...good]).toEqual([]);
    expect((await claimOf(BigInt(prize.id), prize.number)).addressHash).toBe(claim.addressHash);
  });

  it('lets the payer try again after cancelling', async () => {
    await claimed();
    openNoir({ send: () => Promise.reject(new Error('User rejected the transaction')) });
    await openPage();
    await press('Pay 0.25 test ZEC');
    expect((await screen.findByRole('alert', {}, wait)).textContent).toMatch(/You cancelled it/);
    const asked = openNoir();
    await press('Pay 0.25 test ZEC');
    await screen.findByText(/^Sent\./, {}, wait);
    expect(asked).toHaveLength(1);
  });

  it('warns before a second payment when nobody knows if the first one was sent', async () => {
    const { id, card } = await claimed();
    let sent = '';
    openNoir({
      send: async (payment) => {
        sent = await pay(payment);
        throw new Error('The connection was lost');
      },
    });
    await openPage();
    await press('Pay 0.25 test ZEC');
    await screen.findByText(/we don’t know if it paid/, {}, wait);
    expect(screen.queryByRole('button', { name: /^Pay/ })).toBeNull();
    const field = () => screen.getByLabelText(/Transaction ID/);
    fireEvent.change(field(), { target: { value: 'abc' } });
    await press('Look for this payment');
    await screen.findByText(/64 characters/);
    // The payer finds it in the wallet.
    fireEvent.change(field(), { target: { value: ` ${sent.toUpperCase()} ` } });
    await press('Look for this payment');
    await screen.findByText(/Waiting for Zcash: 0 of 2/, {}, wait);
    // Or it was really not sent.
    await press(/it was not sent/);
    await screen.findByRole('button', { name: 'Pay 0.25 test ZEC' }, wait);
    expect((await claimOf(BigInt(id), card.number)).settled).toBe(false);
  });

  it('says when the transaction is not the right one', async () => {
    const { claim } = await claimed();
    const wrong = local.zcash.pay({ receiver: addressOf(1).receiver, zatoshi: claim.zatoshi });
    local.zcash.nextBlock();
    local.zcash.nextBlock();
    remember(claim, { state: 'sent', transaction: wrong });
    openNoir();
    await openPage();
    await screen.findByText(/doesn’t match the prize/, {}, wait);
  });
});

describe('when a prize must not be paid', () => {
  it('stops a day before the winner can take the USDT', async () => {
    const { claim } = await claimed();
    openNoir();
    expect((await only()).state).toBe('pay');
    const left = claim.claimedAt + 6 * DAY - Math.floor(Date.now() / 1000);
    await later(left - 30);
    expect((await only()).state).toBe('pay');
    await later(60);
    expect(await only()).toMatchObject({ state: 'stop', why: expect.stringMatching(/too late/) });
    // A payment that is already on its way is still followed.
    remember(claim, { state: 'sent', transaction: 'ab'.repeat(32) });
    expect((await only()).state).toBe('sent');
  });

  it('looks again before paying, because the list can be old', async () => {
    const { claim, card } = await claimed();
    const asked = openNoir();
    const prize = (await only()) as Payable;
    // Another browser of the payer was faster.
    local.boxes.set(`sent:${claim.addressHash}`, 'ab'.repeat(32));
    await expect(payPrize(prize)).rejects.toThrow(/Another browser/);
    local.boxes.delete(`sent:${claim.addressHash}`);
    await later(6 * DAY + 60);
    await expect(payPrize(prize)).rejects.toThrow(/safely any more/);
    vi.useRealTimers();
    await later(7 * DAY + 60);
    await takeUsdt(card, local.accounts[3]!);
    vi.useRealTimers();
    await expect(payPrize(prize)).rejects.toThrow(/safely any more/);
    expect(asked).toEqual([]);
  });

  it('waits when the locked address is missing', async () => {
    await claimed();
    local.boxes.clear();
    expect(await only()).toMatchObject({ state: 'stop', why: expect.stringMatching(/don’t have the address/) });
  });

  it('notices a changed address and another amount', async () => {
    const { id, card, claim } = await claimed();
    const { secretKey } = await payer();
    const { seal, box } = sentFor(claim)!.body;
    const good = { box, seal, sent: null };
    const why = (changed: object, other = claim) => {
      const result = readWaiting(id, card.number, other, { ...good, ...changed }, secretKey);
      return result.state === 'stop' ? result.why : result.state;
    };
    expect(why({})).toBe('pay');
    const place = { cards: contracts!.cards, id, number: card.number };
    const thief = closeBox(await payerKey(), addressOf(1), place);
    expect(why({ box: thief.box, seal: thief.seal })).toMatch(/Don’t pay/);
    expect(why({ box: thief.box })).toMatch(/Don’t pay/);
    expect(why({ seal: zeroHash })).toMatch(/Don’t pay/);
    expect(why({}, { ...claim, zatoshi: claim.zatoshi * 2n })).toMatch(/another amount/);
    // A winner who signs a seal that is not the address in the box.
    const { fingerprintOf } = await import('../src/box');
    const lie = { ...claim, addressHash: fingerprintOf(thief.seal, box) };
    expect(why({ seal: thief.seal }, lie)).toMatch(/Don’t pay/);
  });
});

describe('the public page', () => {
  it('shows what was paid, and never to whom', async () => {
    const all = await winners();
    const [first, second] = all;
    const { id } = first!;
    for (const { card, prize } of [first!, second!]) await claimPrize(card, prize, addressOf());
    const rows = () => screen.getAllByRole('row').map((row) => [...row.children].map((cell) => cell.textContent));
    open(`/giveaway/${id}`);
    await waitFor(
      () =>
        expect(rows()).toEqual([
          ['Each prize', 'How many', 'Paid'],
          ['100 USDT', '1', '0 of 1'],
          ['5 USDT', '2', '0 of 2'],
        ]),
      wait,
    );
    screen.getByText('2 winners wait for the ZEC.');
    // From here, the payer finds the page for paying.
    const links = screen.getAllByRole('link', { name: 'Pay the winners' });
    expect(links).toHaveLength(2);
    for (const link of links) expect(link.getAttribute('href')).toBe('/payer');
    fireEvent.click(links[1]!);
    await heading('Pay the winners');
    openNoir();
    const [prize] = (await loadPrizes(await payer())).waiting;
    await payPrize(prize as Payable);
    local.zcash.nextBlock();
    local.zcash.nextBlock();
    const sent = (await only()) as Extract<Waiting, { state: 'sent' }>;
    expect(await reportPayment(sent)).toMatch(/on its way/);
    await later(7 * DAY + 60);
    await takeUsdt(second!.card, local.accounts[3]!);
    open(`/giveaway/${id}`);
    await waitFor(
      () =>
        expect(rows().slice(1)).toEqual([
          ['100 USDT', '1', '1 of 1'],
          ['5 USDT', '2', '1 of 2'],
        ]),
      wait,
    );
    screen.getByText(/Taken as USDT, because the ZEC payer was late: 1/);
    // Nobody waits any more, so only the menu has the link.
    expect(screen.queryByText(/for the ZEC\./)).toBeNull();
    expect(screen.getAllByRole('link', { name: 'Pay the winners' })).toHaveLength(1);
    screen.getByText(sent.transaction);
    expect(document.body.textContent).not.toContain(addressOf().address.slice(0, 16));
  });
});
