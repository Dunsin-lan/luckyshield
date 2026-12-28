import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { type Address, getAddress, parseEther } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { App } from '../src/App';
import { findGiveaway, reader } from '../src/chain';
import { cardAddress, cardKey, newCodes, readCode } from '../src/codes';
import { allDecks, saveDeck } from '../src/decks';
import { go } from '../src/route';
import {
  type Answer,
  type Local,
  type Request,
  cards,
  closeWallet,
  openWallet,
  press,
  rpcOf,
  start,
  usdt,
} from './world';

let local: Local;
let clean: unknown;
const rpc = (method: string, params: unknown[] = []) => rpcOf(local)(method, params);

const locked = () => reader.readContract({ ...usdt, functionName: 'balanceOf', args: [cards.address] });
const count = () => reader.readContract({ ...cards, functionName: 'giveawayCount' });
const takeUsdt = (account: Address) => local.wallet.writeContract({ ...usdt, functionName: 'takeSome', account });

const type = async (label: RegExp, text: string) => {
  const field = screen.getByLabelText(label);
  await userEvent.clear(field);
  await userEvent.type(field, text);
};
const open = (path: string) => {
  window.history.replaceState(null, '', path);
  return render(<App />);
};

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
  vi.restoreAllMocks();
  localStorage.clear();
  await rpc('evm_revert', [clean]);
});

describe('creating a giveaway', () => {
  it('uses the contracts of the local blockchain', () => {
    expect(getAddress(local.cards)).toBe(getAddress(cards.address));
    expect(getAddress(local.usdt)).toBe(getAddress(usdt.address));
  });

  it('asks for the prize while its field is empty, and never shows zero', async () => {
    open('/create');
    const [amount] = await screen.findAllByLabelText('Prize in test USDT');
    fireEvent.change(amount!, { target: { value: '' } });
    expect(screen.getByText('Fill in both')).toBeTruthy();
    fireEvent.change(amount!, { target: { value: '30 USDT' } });
    expect(screen.queryByText('Fill in both')).toBeNull();
    expect(screen.getByText('30 USDT')).toBeTruthy();
  });

  it('goes from an empty wallet to printed cards that a guest can join with', async () => {
    const host = local.accounts[0]!;
    openWallet(local, host);
    open('/create');
    await press('Connect Test Wallet');
    await press('Get 1,000 free test USDT');
    const lock = await screen.findByRole('button', { name: 'Lock 500 test USDT' }, { timeout: 8000 });
    expect(lock.hasAttribute('disabled')).toBe(true);
    await type(/Name of the giveaway/, 'Lagos meetup');
    await type(/Number of cards/, '52');
    const yesterday = new Date(Date.now() - 24 * 3600 * 1000).toISOString().slice(0, 16);
    fireEvent.change(screen.getByLabelText(/Joining starts/), { target: { value: yesterday } });
    const until = (screen.getByLabelText(/Joining ends/) as HTMLInputElement).value;
    await userEvent.click(lock);
    await screen.findByRole('heading', { name: 'Your prizes are locked' }, { timeout: 8000 });

    expect(window.location.pathname).toBe('/cards/1');
    expect(await locked()).toBe(parseEther('500'));
    const args = [host, cards.address] as const;
    expect(await reader.readContract({ ...usdt, functionName: 'allowance', args })).toBe(0n);
    const saved = await reader.readContract({ ...cards, functionName: 'giveaway', args: [1n] });
    expect([saved.joinFrom, saved.joinUntil]).toEqual(
      [yesterday, until].map((text) => new Date(text).getTime() / 1000),
    );
    const prizes = await reader.readContract({ ...cards, functionName: 'prizesOf', args: [1n] });
    expect(prizes.map(({ amount, count }) => [amount, count])).toEqual([
      [parseEther('100'), 1],
      [parseEther('20'), 10],
      [parseEther('5'), 40],
    ]);

    // On the screen the codes are covered. On paper all of them are there.
    screen.getByText('Page 1 of 6');
    expect(screen.getAllByText('Scratch here')).toHaveLength(10);
    expect(document.querySelector('.code')).toBeNull();
    act(() => void window.dispatchEvent(new Event('beforeprint')));
    const printed = [...document.querySelectorAll('.card')];
    expect(printed).toHaveLength(52);
    expect(printed[51]!.textContent).toContain('Card 052');
    expect(printed[51]!.querySelector('.win')!.textContent).toBe('Win up to 100 USDT');
    expect(printed[51]!.textContent).toContain('Lagos meetup');
    const code = readCode(printed[51]!.querySelector('.code')!.textContent!)!;
    act(() => void window.dispatchEvent(new Event('afterprint')));
    expect(document.querySelector('.code')).toBeNull();

    // The guest: only this code, a new key on the phone, and somebody else who sends it.
    const phone = privateKeyToAccount(generatePrivateKey()).address;
    const signature = await privateKeyToAccount(cardKey(code)).signTypedData({
      domain: { name: 'LuckyShield', version: '1', chainId: 31337, verifyingContract: cards.address },
      types: {
        Join: [
          { name: 'giveaway', type: 'uint256' },
          { name: 'phone', type: 'address' },
        ],
      },
      primaryType: 'Join',
      message: { giveaway: 1n, phone },
    });
    const join = { ...cards, functionName: 'join', args: [1n, phone, signature], account: local.accounts[7]! } as const;
    await local.wallet.writeContract(join);
    expect(await reader.readContract({ ...cards, functionName: 'joinedCards', args: [1n] })).toEqual([52]);
  });

  /** Everything is ready, so a test can press the red button. */
  const ready = async (answer?: Answer, account = local.accounts[1]!) => {
    await takeUsdt(account);
    const asked = openWallet(local, account, answer);
    open('/create');
    await type(/Name of the giveaway/, 'Test');
    await press('Connect Test Wallet');
    return asked;
  };
  const LOCK = 'Lock 500 test USDT';
  const sends = (request: Request) => request.method === 'eth_sendTransaction';

  it('locks nothing when the host cancels, and forgets the unused codes', async () => {
    let sent = 0;
    await ready(async (request, next) => {
      if (sends(request) && ++sent === 2) throw Object.assign(new Error('User rejected'), { code: 4001 });
      return next();
    });
    await press(LOCK);
    expect((await screen.findByRole('alert')).textContent).toMatch(/You cancelled it/);
    expect(allDecks()).toEqual([]);
    expect(await locked()).toBe(0n);
    await press(LOCK);
    await screen.findByRole('heading', { name: 'Your prizes are locked' }, { timeout: 8000 });
    expect(await count()).toBe(1n);
  });

  it('says what is missing when the wallet has no BNB for the fee', async () => {
    let sent = 0;
    await ready(async (request, next) => {
      if (sends(request) && ++sent === 2)
        throw Object.assign(new Error('insufficient funds for gas * price + value'), { code: -32000 });
      return next();
    });
    await press(LOCK);
    expect((await screen.findByRole('alert')).textContent).toMatch(/needs a little test BNB/);
    expect(allDecks()).toEqual([]);
  });

  it('asks the wallet for nothing more when the browser cannot save the codes', async () => {
    const asked = await ready();
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    await press(LOCK);
    expect((await screen.findByRole('alert')).textContent).toMatch(/can’t save your cards/);
    expect(await count()).toBe(0n);
    expect(asked.filter((method) => method === 'eth_sendTransaction')).toHaveLength(1);
  });

  it('keeps the codes when the wallet goes silent after sending, and finds the giveaway later', async () => {
    let sent = 0;
    await ready(async (request, next) => {
      const result = await next();
      if (sends(request) && ++sent === 2) throw new Error('connection lost');
      return result;
    });
    await press(LOCK);
    expect((await screen.findByRole('alert')).textContent).toMatch(/Your cards are saved/);
    expect(screen.queryByRole('button', { name: /^Lock/ })).toBeNull();
    expect(await locked()).toBe(parseEther('500'));
    expect(allDecks()[0]).toMatchObject({ name: 'Test' });
    expect(allDecks()[0]!.id).toBeUndefined();

    await userEvent.click(screen.getByRole('link', { name: 'Look at Cards I made' }));
    await userEvent.click(await screen.findByRole('link', { name: 'Open the cards' }, { timeout: 8000 }));
    await screen.findByText('Page 1 of 10');
    expect(allDecks()[0]!.id).toBe('1');
  });

  it('changes the wallet to our network first, and adds the network when it is new', async () => {
    let chain = '0x1';
    let known = false;
    const asked = await ready(async (request, next) => {
      if (request.method === 'eth_chainId') return chain;
      if (request.method === 'wallet_addEthereumChain') known = true;
      else if (request.method === 'wallet_switchEthereumChain') {
        if (!known) throw Object.assign(new Error('Unknown chain'), { code: 4902 });
        chain = '0x7a69';
      } else return next();
      return null;
    });
    await screen.findByText(/Your wallet has 1,000 test USDT/);
    expect(chain).toBe('0x7a69');
    expect(asked).toContain('wallet_addEthereumChain');
    expect(asked).not.toContain('eth_sendTransaction');
  });

  it('works with a wallet that does not announce itself, and helps when there is none', async () => {
    const { unmount } = open('/create');
    expect(screen.getByRole('link', { name: 'Install NoirWallet' })).toBeTruthy();
    unmount();
    vi.stubGlobal('ethereum', { request: (request: Request) => rpc(request.method, request.params) });
    open('/create');
    await screen.findByRole('button', { name: 'Connect your wallet' });
    vi.unstubAllGlobals();
  });
});

describe('my cards', () => {
  const deck = (host = local.accounts[1]!) => ({
    contract: cards.address,
    host,
    name: 'Saved',
    codes: newCodes(12),
    best: '100',
    until: Math.floor(Date.now() / 1000) + 3600,
  });
  const create = async (account: Address, codes: string[]) => {
    await takeUsdt(account);
    await local.wallet.writeContract({ ...usdt, functionName: 'approve', args: [cards.address, 10n], account });
    const until = Math.floor(Date.now() / 1000) + 7200;
    const args = [[{ amount: 10n, count: 1 }], codes.map(cardAddress), 0, until] as const;
    await local.wallet.writeContract({ ...cards, functionName: 'create', args, account });
  };

  it('ignores a giveaway of somebody else who copied the public card addresses', async () => {
    const mine = deck();
    await create(local.accounts[2]!, mine.codes);
    expect(await findGiveaway(mine)).toBeNull();
    await create(mine.host, mine.codes);
    await create(local.accounts[2]!, mine.codes);
    expect(await findGiveaway(mine)).toBe('2');
  });

  it('only deletes cards after a question, and only when nothing was locked', async () => {
    saveDeck(deck());
    open('/cards');
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    await press('Delete');
    expect(allDecks()).toHaveLength(1);
    ask.mockReturnValue(true);
    await press('Delete');
    expect(allDecks()).toHaveLength(0);
    screen.getByText('There are no cards here yet.');
  });

  it('comes back from a backup file, and refuses other files', async () => {
    open('/cards');
    const saved = { ...deck(), id: '3' };
    const input = screen.getByLabelText('Open a backup file');
    const file = (text: string) => new File([text], 'backup.json', { type: 'application/json' });
    for (const text of ['hello', '{}', JSON.stringify({ ...saved, contract: local.usdt }), JSON.stringify(deck())]) {
      await userEvent.upload(input, file(text));
      expect((await screen.findByRole('alert')).textContent).toMatch(/not a backup file/);
      expect(allDecks()).toEqual([]);
    }
    await userEvent.upload(input, file(JSON.stringify(saved)));
    await screen.findByText('Page 1 of 2');
    await press('Next');
    await press('Show the codes');
    const shown = [...document.querySelectorAll('.code')].map((code) => readCode(code.textContent!));
    expect(shown).toEqual(saved.codes.slice(10));
  });

  it('says so when the cards were made somewhere else', () => {
    open('/cards/99');
    screen.getByRole('heading', { name: 'These cards aren’t in this browser' });
    act(() => go('/nothing'));
    screen.getByRole('heading', { name: 'This page doesn’t exist' });
  });
});

it('the front page has a button for everything in the menu', () => {
  open('/');
  const linksIn = (place: HTMLElement) =>
    within(place)
      .getAllByRole('link')
      .map((link) => link.getAttribute('href'));
  const menu = linksIn(screen.getByRole('navigation', { name: 'Main' }));
  expect(menu).toHaveLength(5);
  expect(linksIn(screen.getByRole('main'))).toEqual(expect.arrayContaining(menu));
});

it('the front page leads to the form', async () => {
  open('/');
  await userEvent.click(within(screen.getByRole('main')).getByRole('link', { name: /^Create a giveaway/ }));
  await waitFor(() => expect(window.location.pathname).toBe('/create'));
});

it('somebody without a card finds the other ways', () => {
  open('/card');
  expect(screen.getByRole('link', { name: 'watch the newest giveaway' }).getAttribute('href')).toBe('/giveaway');
  expect(screen.getByRole('link', { name: 'create your own' }).getAttribute('href')).toBe('/create');
});
