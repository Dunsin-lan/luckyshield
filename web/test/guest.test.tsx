import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { type Hex, zeroAddress } from 'viem';
import { describe, expect, it, vi } from 'vitest';

// A blockchain of its own, so all test files can run at the same time.
vi.hoisted(() => {
  for (const name of ['VITE_LOCAL_RPC', 'VITE_SERVICE'])
    import.meta.env[name] = (import.meta.env[name] as string).replace(/\d+$/, (port) => String(Number(port) + 1));
});

import { JOIN_GAS } from '../../service/service.mjs';
import { reader } from '../src/chain';
import { cardLink, newCodes, readCardLink } from '../src/codes';
import { joinWith } from '../src/join';
import { addressOf, backupLink, findPhoneCard, phoneCards, readBackup } from '../src/phone';
import { showLeft } from '../src/words';
import {
  DAY,
  cards,
  create,
  heading,
  holderOf,
  local,
  now,
  open,
  openByHost,
  pathOf,
  press,
  useWorld,
  wait,
} from './world';

useWorld();

describe('joining with a card', () => {
  it('ties the scanned card to this phone, without a wallet', async () => {
    const { id, codes } = await create();
    open(pathOf(cardLink(window.location.origin, id, codes[2]!)));
    await screen.findByText(/110 test USDT is locked/, {}, wait);
    screen.getByText('Scanned from your card.');
    await press('Join');
    await heading('You’re in');
    await screen.findByText('1 card joined');
    screen.getByText('Card 003');
    const saved = findPhoneCard(cards.address, id, 3)!;
    expect(await holderOf(id, 3)).toBe(addressOf(saved));
    // Neither the code nor the key stays in the address bar.
    expect(window.location.href).toBe(`${window.location.origin}/card/${id}/3`);
    expect(JSON.stringify(localStorage)).not.toContain(codes[2]);
  });

  it('sends our service nothing secret', async () => {
    const { id, codes } = await create();
    const sent = vi.spyOn(globalThis, 'fetch');
    const card = await joinWith(codes[0]!, id);
    const texts = sent.mock.calls.map(([to, options]) => `${String(to)} ${String(options?.body)}`);
    expect(texts.some((text) => text.includes('/api/join'))).toBe(true);
    for (const text of texts) {
      expect(text).not.toContain(codes[0]);
      expect(text).not.toContain(card.key.slice(2));
    }
  });

  it('finds the giveaway of a typed code, and not a copy that somebody made', async () => {
    const { codes } = await create();
    await create(6, 0, now() + 7200, codes, local.accounts[1]!);
    open('/card');
    await userEvent.type(screen.getByLabelText(/Code on the card/), codes[4]!.toLowerCase().replace(/(.{4})/g, '$1-'));
    await press('Join');
    await heading('You’re in');
    expect(window.location.pathname).toBe('/card/1/5');
    expect(await holderOf('2', 5)).toBe(zeroAddress);
  });

  it('refuses codes that are wrong or not ours', async () => {
    const { id } = await create();
    open('/card#1.half');
    expect((await screen.findByRole('alert')).textContent).toMatch(/not complete/);
    await press('Join');
    expect(screen.getByRole('alert').textContent).toMatch(/16 letters/);
    const [other] = newCodes(1);
    await expect(joinWith(other!, id)).rejects.toThrow(/don’t know this code/);
    await expect(joinWith(other!)).rejects.toThrow(/don’t know this code/);
    expect(phoneCards(cards.address)).toEqual([]);
  });

  it('warns at once when somebody else used the card', async () => {
    const { id, codes } = await create();
    await joinWith(codes[0]!, id);
    localStorage.clear();
    open(`/card#${id}.${codes[0]}`);
    await press('Join');
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/tell the host now/), wait);
    expect(phoneCards(cards.address)).toEqual([]);
  });

  it('shows the card again when the same phone scans it twice', async () => {
    const { id, codes } = await create();
    await joinWith(codes[0]!, id);
    open(`/card#${id}.${codes[0]}`);
    await heading('You’re in');
    open('/card');
    await userEvent.click(screen.getByRole('link', { name: `Giveaway ${id}, card 001` }));
    await heading('You’re in');
  });

  it('can press Join again with the same key when the answer got lost', async () => {
    const { id, codes } = await create();
    const real = globalThis.fetch;
    let broken = true;
    vi.stubGlobal('fetch', (to: string, options: RequestInit) =>
      broken && String(to).endsWith('/api/join') ? Promise.reject(new Error('lost')) : real(to, options),
    );
    await expect(joinWith(codes[1]!, id)).rejects.toThrow(/Press Join again/);
    const { key } = findPhoneCard(cards.address, id, 2)!;
    broken = false;
    expect((await joinWith(codes[1]!, id)).key).toBe(key);
  });

  it('believes BNB Chain and not our service', async () => {
    const { id, codes } = await create();
    const real = globalThis.fetch;
    vi.stubGlobal('fetch', async (to: string, options: RequestInit) => {
      if (!String(to).endsWith('/api/join')) return real(to, options);
      await real(to, options);
      return new Response('{"error":"NotACard"}', { status: 409 });
    });
    await joinWith(codes[1]!, id);
    expect(await holderOf(id, 2)).not.toBe(zeroAddress);
  });

  it('does not say that a card joined only because our service says so', async () => {
    const { id, codes } = await create();
    const real = globalThis.fetch;
    let send = () => {};
    vi.stubGlobal('fetch', async (to: string, options: RequestInit) => {
      if (!String(to).endsWith('/api/join')) return real(to, options);
      send = () => void real(to, options);
      return new Response('{}', { status: 200 });
    });
    let joined = false;
    const joining = joinWith(codes[1]!, id).then(() => (joined = true));
    await new Promise((done) => setTimeout(done, 2000));
    expect(joined).toBe(false);
    send();
    await joining;
    expect(await holderOf(id, 2)).not.toBe(zeroAddress);
  });

  it('does not join when the browser cannot save the key', async () => {
    const { id, codes } = await create();
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    await expect(joinWith(codes[0]!, id)).rejects.toThrow(/can’t save your card/);
    expect(await holderOf(id, 1)).toBe(zeroAddress);
  });

  it('says when joining starts, and when it is over', async () => {
    const early = await create(6, now() + 3600);
    await expect(joinWith(early.codes[0]!, early.id)).rejects.toThrow(/Joining starts on/);
    const { id, codes } = await create();
    await joinWith(codes[0]!, id);
    await openByHost(id);
    await expect(joinWith(codes[1]!, id)).rejects.toThrow(/Joining is over/);
    expect(phoneCards(cards.address)).toHaveLength(1);
  });

  it('moves to another phone with the backup link', async () => {
    const { id, codes } = await create();
    const card = await joinWith(codes[0]!, id);
    open(`/card/${id}/1`);
    await heading('You’re in');
    let copied = '';
    vi.stubGlobal('navigator', { clipboard: { writeText: async (text: string) => void (copied = text) } });
    await press('Copy a backup link');
    await screen.findByText(/^Copied/);
    expect(copied).toBe(backupLink(window.location.origin, card));
    // This browser cannot send links to another app, so it has no button for that.
    expect(screen.queryByText('Send it to myself')).toBeNull();

    localStorage.clear();
    open(`/card/${id}/1`);
    await heading('This card isn’t on this phone');
    open(pathOf(copied));
    await heading('You’re in');
    expect(window.location.hash).toBe('');
    expect(findPhoneCard(cards.address, id, 1)).toEqual(card);

    // A link with another key is not a backup of this card.
    localStorage.clear();
    open(pathOf(copied).replace(/.{4}$/, (end) => (end === '1234' ? '4321' : '1234')));
    expect((await screen.findByRole('alert', {}, wait)).textContent).toMatch(/doesn’t belong/);
    expect(phoneCards(cards.address)).toEqual([]);
  });
});

describe('sending the backup link', () => {
  it('gives the link to another app, and says nothing when the guest closes that', async () => {
    const { id, codes } = await create();
    const card = await joinWith(codes[0]!, id);
    let [sent, closed] = ['', true];
    const share = async ({ url }: { url: string }) => {
      if (closed) throw new DOMException('closed', 'AbortError');
      sent = url;
    };
    vi.stubGlobal('navigator', { share });
    open(`/card/${id}/1`);
    await heading('You’re in');
    expect(screen.getByText(/only this link brings your card back/)).toBeTruthy();
    await press('Send it to myself');
    expect(screen.queryByText(/Check that the link arrived/)).toBeNull();
    closed = false;
    await press('Send it to myself');
    await screen.findByText(/Check that the link arrived/);
    expect(sent).toBe(backupLink(window.location.origin, card));
  });
});

describe('our service', () => {
  it('gets every guest in when a whole room joins at the same moment', async () => {
    const { id, codes } = await create(40);
    const phones = await Promise.all(codes.map((code) => joinWith(code, id)));
    const holders = await Promise.all(phones.map(({ number }) => holderOf(id, number)));
    expect(holders).toEqual(phones.map(addressOf));
    expect(await reader.readContract({ ...cards, functionName: 'joinedCards', args: [BigInt(id)] })).toHaveLength(40);
    // The limit has room to spare, also for the joins that cost the most.
    const last = await reader.getBlockNumber();
    const blocks = await Promise.all(
      Array.from({ length: 40 }, (_, i) => reader.getBlock({ blockNumber: last - BigInt(i) })),
    );
    const most = blocks.reduce((max, { gasUsed }) => (gasUsed > max ? gasUsed : max), 0n);
    expect(most).toBeGreaterThan(100_000n);
    expect(most * 5n).toBeLessThan(JOIN_GAS * 4n);
  });

  const ask = (body: string, path = '/api/join', method = 'POST') =>
    fetch(`${import.meta.env.VITE_SERVICE as string}${path}`, { method, ...(method === 'POST' ? { body } : {}) });

  it('refuses everything that is not a good join, and pays no fee for it', async () => {
    const { id } = await create();
    const payer = local.accounts[7]!;
    const before = await reader.getBalance({ address: payer });
    const phone = local.accounts[3]!;
    const good = { id, phone, signature: `0x${'11'.repeat(65)}` };
    const bad = [
      '',
      'null',
      '[]',
      '{}',
      '"x"',
      { ...good, id: 1 },
      { ...good, id: 'x' },
      { ...good, id: '' },
      { ...good, id: '9'.repeat(90) },
      { ...good, phone: '0x1' },
      { ...good, signature: 5 },
    ];
    for (const body of bad)
      expect((await ask(typeof body === 'string' ? body : JSON.stringify(body))).status, JSON.stringify(body)).toBe(
        400,
      );
    expect((await ask(JSON.stringify(good))).status).toBe(409);
    expect((await ask(JSON.stringify({ ...good, id: '99' }))).status).toBe(409);
    expect((await ask('x'.repeat(7000))).status).toBe(413);
    expect((await ask('', '/')).status).toBe(404);
    expect((await ask('', '/api/join', 'GET')).status).toBe(404);
    expect(await reader.getBalance({ address: payer })).toBe(before);
  });
});

describe('small parts', () => {
  it('reads its own links and nothing else', () => {
    const [code] = newCodes(1);
    const hash = (link: string) => link.split('#')[1]!;
    expect(readCardLink(hash(cardLink('https://x', '12', code!)))).toEqual({ id: '12', code });
    const card = { contract: cards.address, id: '12', number: 7, key: `0x${'ab'.repeat(32)}` as Hex };
    expect(readBackup(hash(backupLink('https://x', card)), cards.address)).toEqual(card);
    for (const text of ['', '12', `12.${code}x`, `x.${code}`, '12.UUUUUUUUUUUUUUUU'])
      expect(readCardLink(text)).toBeNull();
    for (const text of ['', `12.0.${'ab'.repeat(32)}`, `12.501.${'ab'.repeat(32)}`, `12.7.${'ab'.repeat(31)}`])
      expect(readBackup(text, cards.address)).toBeNull();
  });

  it('shows the time that is left', () => {
    expect([3 * DAY, 2 * DAY - 1, 3605, 249, 9, -5].map(showLeft)).toEqual([
      '3 days',
      '47 h 59 min',
      '1 h 00 min',
      '4:09',
      '0:09',
      '0:00',
    ]);
  });
});
