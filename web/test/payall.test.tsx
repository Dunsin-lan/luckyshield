import { fireEvent, screen, waitFor } from '@testing-library/react';
import { parseEther } from 'viem';
import { afterEach, describe, expect, it, vi } from 'vitest';

// A blockchain of its own, so all test files can run at the same time.
vi.hoisted(() => {
  for (const name of ['VITE_LOCAL_RPC', 'VITE_SERVICE'])
    import.meta.env[name] = (import.meta.env[name] as string).replace(/\d+$/, (port) => String(Number(port) + 6));
});

import { usdtOf } from '../src/chain';
import { claimPrize } from '../src/claim';
import { type Balance, type Sending, addressOf, closeNoir, openNoir, openPage, pay, payerAccount, rich } from './noir';
import { local, press, useWorld, wait, winners } from './world';

useWorld();
afterEach(closeNoir);

describe('paying all winners', () => {
  /** Three winners: one of 100 USDT and two of 5. */
  async function threeClaims(count = 3) {
    const all = await winners();
    for (const { card, prize } of all.slice(0, count)) await claimPrize(card, prize, addressOf());
    return all;
  }
  const button = (count: number, zec: string) => `Pay all ${count} winners: ${zec} test ZEC`;
  const amounts = (asked: Sending[]) => asked.map(({ amount }) => amount).sort();

  it('pays everyone who claimed with one click, also someone who claims meanwhile', async () => {
    const all = await threeClaims(2);
    let open_ = 0;
    const asked = openNoir({
      send: async (payment) => {
        // NoirWallet never gets two questions at the same time.
        expect(++open_).toBe(1);
        if (asked.length === 1) await claimPrize(all[2]!.card, all[2]!.prize, addressOf());
        // While it works, no other button can start a payment.
        for (const other of screen.queryAllByRole('button', { name: /^(Pay|Approve)/ }))
          expect(other.hasAttribute('disabled')).toBe(true);
        const transaction = await pay(payment);
        open_--;
        return transaction;
      },
    });
    await openPage();
    await press(button(2, '0.2625'));
    await screen.findByText('3 payments were sent.', {}, wait);
    expect(amounts(asked)).toEqual(['0.0125', '0.0125', '0.25']);
    expect(new Set(asked.map(({ memo }) => memo)).size).toBe(3);
    expect(screen.queryByRole('button', { name: /^Pay/ })).toBeNull();
    const before = await usdtOf(payerAccount());
    local.zcash.nextBlock();
    local.zcash.nextBlock();
    await openPage();
    await waitFor(async () => expect((await usdtOf(payerAccount())) - before).toBe(parseEther('110')), wait);
  });

  it('waits until the change is back, and continues by itself', async () => {
    await threeClaims();
    const answers: Balance[] = [
      { spendable: '0', shielded: '0', synced: false },
      { spendable: '0', shielded: '0.28' },
    ];
    const asked = openNoir({ balance: () => answers.shift() ?? rich() });
    await openPage();
    await screen.findByRole('button', { name: button(3, '0.275') }, wait);
    fireEvent.click(screen.getByRole('button', { name: button(3, '0.275') }));
    await screen.findByText(/needs a few minutes/, {}, wait);
    expect(asked).toEqual([]);
    await screen.findByText('3 payments were sent.', {}, wait);
    expect(answers).toEqual([]);
    expect(asked).toHaveLength(3);
  });

  it('does not believe the old balance that NoirWallet still gives just after a payment', async () => {
    await threeClaims(2);
    // As the real NoirWallet does it: the old balance, then nothing is ready, then the change is back.
    let answers: Balance[] = [];
    let now = rich();
    const asked = openNoir({
      balance: () => (now = answers.shift() ?? now),
      send: async (payment) => {
        if (asked.length === 1)
          answers = [now, now, { spendable: '0', shielded: '4.9' }, { spendable: '4.9', shielded: '4.9' }];
        else expect(answers).toEqual([]);
        screen.getByText(`${asked.length - 1} of 2 sent.`);
        return pay(payment);
      },
    });
    await openPage();
    await press(button(2, '0.2625'));
    await screen.findByText('1 of 2 sent.', {}, wait);
    await screen.findByText('2 payments were sent.', {}, { timeout: 15_000 });
    expect(answers).toEqual([]);
    expect(asked).toHaveLength(2);
  });

  it('stops when the payer cancels, and starts again with the rest', async () => {
    await threeClaims();
    let cancel = true;
    const asked = openNoir({
      send: (payment) =>
        cancel && asked.length === 2 ? Promise.reject(new Error('User rejected the transaction')) : pay(payment),
    });
    await openPage();
    await press(button(3, '0.275'));
    await screen.findByText(/We stopped/, {}, wait);
    screen.getByText(/You cancelled it/);
    screen.getByText('1 payment was sent.');
    expect(asked).toHaveLength(2);
    cancel = false;
    await press(/^Pay all 2 winners/);
    await screen.findByText('2 payments were sent.', {}, wait);
    expect(asked).toHaveLength(4);
    expect(new Set(asked.map(({ memo }) => memo)).size).toBe(3);
  });

  it('stops when it is not clear if a payment was sent, and never asks for it again', async () => {
    await threeClaims();
    const asked = openNoir({ send: () => Promise.reject(new Error('The connection was lost')) });
    await openPage();
    await press(button(3, '0.275'));
    await screen.findByText(/we don’t know if it paid/, {}, wait);
    await screen.findByRole('button', { name: /^Pay all 2 winners/ }, wait);
    expect(asked).toHaveLength(1);
  });

  it('says when there is not enough ZEC, and asks NoirWallet for nothing', async () => {
    await threeClaims();
    const asked = openNoir({ balance: () => ({ spendable: '0.01', shielded: '0.01' }) });
    await openPage();
    await press(button(3, '0.275'));
    await screen.findByText(/doesn’t have enough test ZEC/, {}, wait);
    expect(asked).toEqual([]);
    // NoirWallet can also notice it later. Then nothing was sent, and the payer can try again.
    openNoir({ send: () => Promise.reject(new Error('Insufficient balance for this transaction.')) });
    await press(button(3, '0.275'));
    await screen.findByText(/enough ZEC ready for this prize. Nothing was sent/, {}, wait);
    await screen.findByRole('button', { name: button(3, '0.275') }, wait);
  });

  it('can be stopped', async () => {
    await threeClaims();
    const asked = openNoir({
      send: async (payment) => {
        fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
        return pay(payment);
      },
    });
    await openPage();
    await press(button(3, '0.275'));
    await screen.findByText('1 payment was sent.', {}, wait);
    expect(asked).toHaveLength(1);
    await screen.findByRole('button', { name: /^Pay all 2 winners/ }, wait);
  });
});
