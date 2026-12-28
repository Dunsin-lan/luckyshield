import { screen, waitFor, within } from '@testing-library/react';
import { type Address, keccak256, parseEther, toHex } from 'viem';
import { describe, expect, it, vi } from 'vitest';

// A blockchain of its own, so all test files can run at the same time.
vi.hoisted(() => {
  for (const name of ['VITE_LOCAL_RPC', 'VITE_SERVICE'])
    import.meta.env[name] = (import.meta.env[name] as string).replace(/\d+$/, (port) => String(Number(port) + 2));
});

import { reader } from '../src/chain';
import { newCodes } from '../src/codes';
import { repeatDraw } from '../src/draw';
import { joinWith } from '../src/join';
import {
  DAY,
  cards,
  chainlinkAnswers,
  create,
  heading,
  later,
  local,
  now,
  open,
  openByHost,
  openWallet,
  press,
  rpcOf,
  usdt,
  useWorld,
  wait,
} from './world';

useWorld();

describe('the public page and the draw', () => {
  const squares = () => [...document.querySelectorAll('.grid li')].map((square) => square.className);

  it('shows a live draw: five phones join, the host opens it, and every phone sees its result', async () => {
    const { id, codes } = await create();
    await Promise.all(codes.slice(0, 5).map((code) => joinWith(code, id)));
    const host = local.accounts[0]!;
    openWallet(local, host);
    open(`/giveaway/${id}`);
    await heading('5 of 6 cards joined');
    screen.getByRole('heading', { name: '110 test USDT locked' });
    expect(squares()).toEqual(['joined', 'joined', 'joined', 'joined', 'joined', 'none']);
    const money = await reader.getBalance({ address: host });

    await press('Open the draw');
    await screen.findByText(/Chainlink is making the random number/, {}, wait);
    // The part of the fee that was too much came back: 0.001 is Chainlink's price here.
    expect(money - (await reader.getBalance({ address: host }))).toBeLessThan(parseEther('0.0015'));
    expect(screen.queryByRole('button', { name: 'Open the draw' })).toBeNull();

    const random = BigInt(keccak256(toHex('lucky')));
    await chainlinkAnswers(random);
    await screen.findByText('3 cards won', {}, wait);
    const winners = await reader.readContract({ ...cards, functionName: 'winners', args: [BigInt(id)] });
    const looks = Array<string>(5).fill('out').concat('none');
    looks[winners[0]! - 1] = 'out first';
    looks[winners[1]! - 1] = 'out second';
    looks[winners[2]! - 1] = 'out second';
    expect(squares()).toEqual(looks);
    screen.getByText(String(random));
    await press('Repeat the draw');
    screen.getByText('Same result: all 3 winners match.');

    for (let number = 1; number <= 5; number++) {
      const place = winners.indexOf(number);
      open(`/card/${id}/${number}`);
      await heading(place < 0 ? 'No prize this time' : 'You won!');
      if (place >= 0) expect(document.querySelector('.amount')!.textContent).toBe(place === 0 ? '100' : '5');
    }
  });

  it('changes a waiting phone by itself when the draw comes', async () => {
    const { id, codes } = await create();
    await joinWith(codes[0]!, id);
    open(`/card/${id}/1`);
    await heading('Waiting for the draw');
    await openByHost(id);
    await heading('The draw is open…');
    await chainlinkAnswers(5n);
    await heading('You won!');
  });

  it('says it plainly when the repeated draw is different', async () => {
    const { id, codes } = await create();
    await Promise.all(codes.map((code) => joinWith(code, id)));
    await openByHost(id);
    await chainlinkAnswers(77n);
    const real = reader.readContract;
    vi.spyOn(reader, 'readContract').mockImplementation((async (call: { functionName: string }) => {
      const result = await real(call as never);
      return call.functionName === 'winners' ? [...(result as number[])].reverse() : result;
    }) as never);
    open(`/giveaway/${id}`);
    await press('Repeat the draw');
    screen.getByText(/The result is different/);
  });

  it('only lets the host open it early, and anyone after joining ended', async () => {
    const { id, codes } = await create();
    openWallet(local, local.accounts[2]!);
    open(`/giveaway/${id}`);
    await screen.findByText('Time left', { exact: false }, wait);
    // Nobody joined, so there is nothing to draw.
    expect(screen.queryByRole('button', { name: 'Open the draw' })).toBeNull();
    await joinWith(codes[0]!, id);
    await press('Open the draw');
    expect((await screen.findByRole('alert', {}, wait)).textContent).toMatch(/not the wallet of the host/);

    await later(7300);
    open(`/giveaway/${id}`);
    await screen.findByText(/Now anyone can open the draw/, {}, wait);
    await press('Open the draw');
    await screen.findByText(/Chainlink is making/, {}, wait);
    // An hour later it is still too early to ask again.
    vi.setSystemTime(Date.now() + 3600_000);
    open(`/giveaway/${id}`);
    await screen.findByText(/Chainlink is making/, {}, wait);
    expect(screen.queryByText(/number didn’t come/)).toBeNull();
    // After a day without an answer, anyone can ask again.
    await later(DAY + 60);
    open(`/giveaway/${id}`);
    await press('Ask again');
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Ask again' })).toBeNull(), wait);
  });

  it('explains a cancelled draw without speaking of locked money', async () => {
    const { id, codes } = await create();
    await joinWith(codes[0]!, id);
    openWallet(local, local.accounts[0]!, async (request, next) => {
      if (request.method === 'eth_sendTransaction') throw Object.assign(new Error('no'), { code: 4001 });
      return next();
    });
    open(`/giveaway/${id}`);
    await press('Open the draw');
    expect((await screen.findByRole('alert', {}, wait)).textContent).toBe(
      'You cancelled it in the wallet. The draw is not open.',
    );
  });

  it('sends the rest back to the host after the time to claim, or when nobody joined', async () => {
    const host = local.accounts[0]!;
    const moneyOf = (account: Address) => reader.readContract({ ...usdt, functionName: 'balanceOf', args: [account] });
    const { id, codes } = await create();
    const empty = await create(6, 0, now() + 7200, newCodes(6), local.accounts[1]!);
    await joinWith(codes[0]!, id);
    await openByHost(id);
    await chainlinkAnswers(5n);
    openWallet(local, local.accounts[2]!);

    await later(7300);
    open(`/giveaway/${empty.id}`);
    await screen.findByText(/nobody joined/, {}, wait);
    await press('Send the rest to the host');
    await waitFor(async () => expect(await moneyOf(local.accounts[1]!)).toBe(parseEther('1000')), wait);

    open(`/giveaway/${id}`);
    await screen.findByText('1 card won', {}, wait);
    expect(screen.queryByText(/The money only goes to the host/)).toBeNull();
    await later(30 * DAY);
    open(`/giveaway/${id}`);
    await press('Send the rest to the host');
    await waitFor(async () => expect(await moneyOf(host)).toBe(parseEther('1000')), wait);
    open(`/card/${id}/1`);
    await screen.findByText(/The time to claim ended/, {}, wait);
  });

  it('opens the newest giveaway, and says when one does not exist', async () => {
    open('/giveaway');
    await heading('There are no giveaways yet');
    await create();
    await create(6, now() + 3600);
    open('/giveaway');
    await screen.findByText(/Joining starts on/, {}, wait);
    expect(window.location.pathname).toBe('/giveaway/2');
    expect(within(screen.getByRole('main')).getByText('Starts in', { exact: false }).textContent).toMatch(
      /59:\d\d|1 h/,
    );
    open('/giveaway/77');
    await heading('This giveaway doesn’t exist');
  });

  it('repeats the draw exactly like the contract, for many sizes', async () => {
    const { id, codes } = await create(12);
    await Promise.all(codes.map((code) => joinWith(code, id)));
    await openByHost(id);
    const joined = await reader.readContract({ ...cards, functionName: 'joinedCards', args: [BigInt(id)] });
    const before = await rpcOf(local)('evm_snapshot');
    let last = before;
    for (let i = 0; i < 12; i++) {
      const random = BigInt(keccak256(toHex(i)));
      await chainlinkAnswers(random);
      const winners = await reader.readContract({ ...cards, functionName: 'winners', args: [BigInt(id)] });
      expect(repeatDraw(joined, random, 3)).toEqual(winners);
      await rpcOf(local)('evm_revert', [last]);
      last = await rpcOf(local)('evm_snapshot');
    }
    expect(repeatDraw([4, 2], 9n, 5)).toHaveLength(2);
    expect(repeatDraw([], 9n, 5)).toEqual([]);
  });
});
