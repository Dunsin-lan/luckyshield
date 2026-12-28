import { fireEvent, screen, waitFor } from '@testing-library/react';
import { type Hex, bytesToHex, hexToBytes, parseEther } from 'viem';
import { describe, expect, it, vi } from 'vitest';

// A blockchain of its own, so all test files can run at the same time.
vi.hoisted(() => {
  for (const name of ['VITE_LOCAL_RPC', 'VITE_SERVICE'])
    import.meta.env[name] = (import.meta.env[name] as string).replace(/\d+$/, (port) => String(Number(port) + 3));
});

import { makeAddress } from '../../reader/pretend.mjs';
import { BOX_SIZE, closeBox, fingerprintOf, openBox, payerKeys, payerQuestion, sealOf } from '../src/box';
import { claimOf, contracts, payerKey, reader, usdtOf } from '../src/chain';
import { claimPrize, sentFor, takeUsdt } from '../src/claim';
import { askService } from '../src/service';
import { type ZecAddress, memoOf, readZecAddress, showZec, zatoshiFor } from '../src/zec';
import { DAY, heading, later, local, open, press, useWorld, wait, winners } from './world';

useWorld();

const addressOf = (index = 0) => readZecAddress(local.otherWallets[index]!.address) as ZecAddress;
const type = (label: RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const requests = (path: string) => (spy: { mock: { calls: unknown[][] } }) =>
  spy.mock.calls.filter(([to]) => String(to).endsWith(path));
const payersSecret = async () =>
  payerKeys(await local.wallet.signTypedData({ ...payerQuestion(31337), account: local.accounts[8]! })).secretKey;

describe('claiming a prize', () => {
  it('asks for a private address, shows the amount, and sends only a locked address', async () => {
    const [first] = await winners();
    const { card, id } = first!;
    const sent = vi.spyOn(globalThis, 'fetch');
    open(`/card/${id}/${card.number}`);
    await heading('You won!');
    screen.getByText('You get it as 0.25 test ZEC');
    await press('Claim my prize');
    await heading('Where should we send it?');
    screen.getByText('0.25 test ZEC');
    await press('Send it here');
    expect(screen.getByRole('alert').textContent).toMatch(/Paste your private/);
    type(/private ZEC address/, 'u1notatest');
    screen.getByText(/real money/);
    await press('Send it here');
    expect((await claimOf(BigInt(id), card.number)).claimedAt).toBe(0);

    const { address, receiver } = addressOf();
    type(/private ZEC address/, ` ${address}\n`);
    screen.getByText('Private test address');
    await press('Send it here');
    await heading('Your ZEC is on its way');
    const claim = await claimOf(BigInt(id), card.number);
    expect([claim.amount, claim.zatoshi]).toEqual([parseEther('100'), 25_000_000n]);
    screen.getByText('You claimed 0.25 test ZEC');
    expect(sentFor(claim)!.address).toBe(address);

    // Nothing that left the phone holds the address, not even as numbers.
    const texts = sent.mock.calls.map(([, options]) => String(options?.body).toLowerCase());
    expect(texts.length).toBeGreaterThan(3);
    for (const secret of [address, bytesToHex(receiver).slice(2), card.key.slice(2)])
      for (const text of texts) expect(text).not.toContain(secret);

    // The payer can open it, and nobody else.
    const { data } = await askService<{ boxes: Record<Hex, { box: Hex; seal: Hex }> }>('boxes', {
      hashes: [claim.addressHash],
    });
    const { box, seal } = data!.boxes[claim.addressHash]!;
    expect(fingerprintOf(seal, box)).toBe(claim.addressHash);
    const place = { cards: contracts!.cards, id, number: card.number };
    const opened = openBox(await payersSecret(), box, place)!;
    expect(opened.address).toBe(address);
    expect(sealOf(opened.salt, opened.receiver)).toBe(seal);
    expect(openBox(new Uint8Array(32).fill(7), box, place)).toBeNull();
  });

  it('can press again when the answer got lost, and the claim counts once', async () => {
    const [first] = await winners();
    const { card, prize, id } = first!;
    const real = globalThis.fetch;
    let broken = true;
    vi.stubGlobal('fetch', (to: string, options: RequestInit) =>
      broken && String(to).endsWith('/api/claim') ? Promise.reject(new Error('lost')) : real(to, options),
    );
    await expect(claimPrize(card, prize, addressOf(0))).rejects.toThrow(/Try again/);
    broken = false;
    const claim = await claimPrize(card, prize, addressOf(1));
    expect(sentFor(claim)!.address).toBe(addressOf(1).address);
    expect([...local.boxes.keys()]).toEqual([`box:${claim.addressHash}`]);
    // Another box for this prize is refused, and the first one stays.
    const other = closeBox(await payerKey(), addressOf(2), { cards: contracts!.cards, id, number: card.number });
    const { signature } = sentFor(claim)!.body;
    const again = { id, number: card.number, seal: other.seal, box: other.box, signature };
    expect((await askService('claim', again)).error).toBe('AlreadyClaimed');
    expect(local.boxes.size).toBe(1);
    // A second tab that still shows the button gets the claim that counts, not a new one.
    expect((await claimPrize(card, prize, addressOf(2))).addressHash).toBe(claim.addressHash);
    expect((await claimOf(BigInt(id), card.number)).addressHash).toBe(claim.addressHash);
  });

  it('says when another phone with the backup link was faster', async () => {
    const [first] = await winners();
    const { card, prize } = first!;
    await claimPrize(card, prize, addressOf(0));
    localStorage.removeItem('luckyshield.claims');
    await expect(claimPrize(card, prize, addressOf(1))).rejects.toThrow(/another phone/);
  });

  it('sends the locked address again when our service lost it', async () => {
    const [first] = await winners();
    const { card, prize, id } = first!;
    const claim = await claimPrize(card, prize, addressOf());
    local.boxes.clear();
    const spy = vi.spyOn(globalThis, 'fetch');
    open(`/card/${id}/${card.number}`);
    await heading('Your ZEC is on its way');
    await waitFor(() => expect(local.boxes.has(`box:${claim.addressHash}`)).toBe(true), wait);
    await new Promise((done) => setTimeout(done, 3500));
    expect(requests('/api/claim')(spy)).toHaveLength(1);
  });

  it('shows no claim button when the 30 days are over', async () => {
    const [first] = await winners();
    const { card, prize, id } = first!;
    await later(30 * DAY + 60);
    open(`/card/${id}/${card.number}`);
    await heading('You won!');
    screen.getByText(/The time to claim ended/);
    expect(screen.queryByRole('button', { name: 'Claim my prize' })).toBeNull();
    await expect(claimPrize(card, prize, addressOf())).rejects.toThrow(/time to claim is over/);
  });
});

describe('when the payer does not pay', () => {
  it('lets the winner take the USDT after 7 days, and not before', async () => {
    const [first] = await winners();
    const { card, prize, id } = first!;
    await claimPrize(card, prize, addressOf());
    const mine = local.accounts[3]!;
    await expect(takeUsdt(card, mine)).rejects.toThrow(/not over yet/);
    open(`/card/${id}/${card.number}`);
    await heading('Your ZEC is on its way');
    screen.getByText(/a button appears here/);
    expect(screen.queryByLabelText(/BNB Chain address/)).toBeNull();

    await later(7 * DAY + 60);
    open(`/card/${id}/${card.number}`);
    await heading('The payer didn’t pay');
    screen.getByText(/This payment is public/);
    type(/BNB Chain address/, '0x123');
    await press('Take 100 test USDT');
    expect(screen.getByRole('alert').textContent).toMatch(/isn’t a BNB Chain address/);
    type(/BNB Chain address/, contracts!.cards);
    await press('Take 100 test USDT');
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/your own wallet/), wait);
    const before = await usdtOf(mine);
    type(/BNB Chain address/, ` ${mine} `);
    await press('Take 100 test USDT');
    await heading('You took the USDT');
    expect((await usdtOf(mine)) - before).toBe(parseEther('100'));
  });
});

describe('our service checks each ZEC payment', () => {
  async function claimed() {
    const [first, second] = await winners();
    const to = addressOf();
    const { card, prize, id } = first!;
    const claim = await claimPrize(card, prize, to);
    const { body } = sentFor(claim)!;
    const place = { cards: contracts!.cards, id, number: card.number };
    const { salt } = openBox(await payersSecret(), body.box, place)!;
    const good = { receiver: to.receiver, zatoshi: claim.zatoshi, memo: memoOf(contracts!.cards, id, card.number) };
    const { seal, box } = body;
    const proof = { id, number: card.number, seal, box, salt: bytesToHex(salt), receiver: bytesToHex(to.receiver) };
    const report = (transaction: string, change = {}) => askService('paid', { ...proof, transaction, ...change });
    const isPaid = async () => (await claimOf(BigInt(id), card.number)).settled;
    return { good, report, isPaid, claim, id, card, second: second! };
  }
  const twoBlocks = () => [local.zcash.nextBlock(), local.zcash.nextBlock()];

  it('waits until the payment is recorded, and then the payer gets the USDT once', async () => {
    const { good, report, isPaid, id, card, claim } = await claimed();
    const payer = local.accounts[8]!;
    const before = await usdtOf(payer);
    const payment = local.zcash.pay(good);
    expect((await report('ab'.repeat(32))).data).toEqual({ blocks: null });
    expect((await report(payment)).data).toEqual({ blocks: 0 });
    local.zcash.nextBlock();
    expect((await report(payment)).data).toEqual({ blocks: 1 });
    expect(await isPaid()).toBe(false);
    open(`/card/${id}/${card.number}`);
    await heading('Your ZEC is on its way');
    local.zcash.nextBlock();
    // The same message three times at once: one fee, one payment, and three good answers.
    const answers = await Promise.all([report(payment), report(payment), report(payment)]);
    expect(answers.map(({ error }) => error)).toEqual(['', '', '']);
    await heading('Your prize is paid');
    screen.getByText(/0.25 test ZEC is in your wallet/);
    expect((await usdtOf(payer)) - before).toBe(parseEther('100'));
    const settled = await claimOf(BigInt(id), card.number);
    expect(settled.zecTransaction).toBe(`0x${payment}`);
    expect((await report(payment)).error).toBe('');
    expect((await report(local.zcash.pay(good))).error).toBe('AlreadySettled');
    expect(local.boxes.get(`sent:${claim.addressHash}`)).toBe(payment);
  });

  it('does not believe a payment that is wrong in any way', async () => {
    const { good, report, isPaid, id, card } = await claimed();
    const other = local.otherWallets[1]!;
    const wrong = [
      { ...good, zatoshi: good.zatoshi - 1n },
      { ...good, zatoshi: good.zatoshi - 1n, says: good.zatoshi },
      { ...good, receiver: other.receiver },
      { ...good, memo: '' },
      { ...good, memo: memoOf(contracts!.cards, id, card.number + 1) },
      { ...good, memo: memoOf(contracts!.usdt, id, card.number) },
      { ...good, from: other },
    ].map((payment) => local.zcash.pay(payment));
    twoBlocks();
    for (const payment of wrong) expect((await report(payment)).error).toBe('WrongPayment');
    const right = local.zcash.pay(good);
    twoBlocks();
    // Somebody who doesn't know the address or the secret number gets no answer about it.
    const stranger = bytesToHex(other.receiver);
    expect((await report(right, { receiver: stranger })).error).toBe('WrongAddress');
    expect((await report(right, { salt: `0x${'00'.repeat(32)}` })).error).toBe('WrongAddress');
    const salt = `0x${'05'.repeat(32)}` as const;
    const own = { salt, receiver: stranger, seal: sealOf(hexToBytes(salt), other.receiver) };
    expect((await report(right, own)).error).toBe('WrongAddress');
    expect((await report(right, { number: card.number === 1 ? 2 : 1 })).error).toBe('NotClaimed');
    expect(await isPaid()).toBe(false);
    expect((await report(right)).error).toBe('');
    await waitFor(async () => expect(await isPaid()).toBe(true), wait);
  });

  it('never counts one ZEC payment for two prizes', async () => {
    const { good, report, second } = await claimed();
    const payment = local.zcash.pay(good);
    twoBlocks();
    await report(payment);
    const claim = await claimPrize(second.card, second.prize, addressOf());
    const { seal, box } = sentFor(claim)!.body;
    const place = { cards: contracts!.cards, id: second.id, number: second.card.number };
    const { salt, receiver } = openBox(await payersSecret(), box, place)!;
    const proof = { seal, box, salt: bytesToHex(salt), receiver: bytesToHex(receiver) };
    expect((await report(payment, { ...proof, number: second.card.number })).error).toBe('PaymentAlreadyUsed');
  });

  it('knows the wallet of the payer', async () => {
    const ask = (receiver: Uint8Array) => askService('payer', { receiver: bytesToHex(receiver) });
    expect((await ask(local.payerWallet.receiver)).data).toEqual({ known: true });
    expect((await ask(local.otherWallets[0]!.receiver)).data).toEqual({ known: false });
  });

  it('refuses wrong requests without a fee', async () => {
    const [first] = await winners(4);
    const { card, id } = first!;
    const service = local.accounts[7]!;
    const before = await reader.getBalance({ address: service });
    const signature = `0x${'11'.repeat(65)}`;
    const body = { id, number: card.number, seal: `0x${'22'.repeat(32)}`, signature };
    const box = `0x${'33'.repeat(BOX_SIZE)}`;
    expect((await askService('claim', { ...body, box })).error).toBe('ECDSAInvalidSignature');
    expect((await askService('claim', { ...body, box, number: 6 })).error).toBe('NoPrize');
    expect((await askService('claim', { ...body, box, id: '99' })).error).toBe('NoSuchGiveaway');
    expect(local.boxes.size).toBe(0);
    for (const wrong of [{}, { box: `${box}33` }, { box, number: 0 }, { box, number: '1' }, { box, id: '0' }])
      expect((await askService('claim', { ...body, ...wrong })).error, JSON.stringify(wrong)).toBe('WrongRequest');
    const take = { id, number: card.number, to: local.accounts[3]!, signature };
    expect((await askService('take', take)).error).toBe('ECDSAInvalidSignature');
    for (const wrong of [{ to: '0x1' }, { signature: '0x' }])
      expect((await askService('take', { ...take, ...wrong })).error).toBe('WrongRequest');
    for (const wrong of [{}, { hashes: 'x' }, { hashes: ['0x1'] }, { hashes: Array(51).fill(`0x${'22'.repeat(32)}`) }])
      expect((await askService('boxes', wrong)).error).toBe('WrongRequest');
    expect((await askService('nothing', {})).error).toBe('NoAnswer');
    expect(await reader.getBalance({ address: service })).toBe(before);
  });
});

describe('small parts', () => {
  it('uses the fixed rate exactly', () => {
    expect(['20', '100', '5', '0.01'].map((usdt) => showZec(zatoshiFor(parseEther(usdt))))).toEqual([
      '0.05',
      '0.25',
      '0.0125',
      '0.000025',
    ]);
  });

  it('takes only private addresses of the test network', () => {
    const { address, receiver } = addressOf();
    for (const good of [address, `zcash:${address}`, address.toUpperCase(), ` ${address} `])
      expect(readZecAddress(good)).toEqual({ address, receiver });
    const real = makeAddress('u', [[3, receiver]]);
    const publicOnly = makeAddress('utest', [[2, new Uint8Array(43)]]);
    const problems = (
      [
        ['', /Paste/],
        ['apple river stone apple river stone', /never type them/],
        [real, /real money/],
        ['t1abc', /real money/],
        ['zs1abc', /real money/],
        ['uviewtest1abc', /viewing key/],
        ['tmabc', /utest1/],
        [local.accounts[0]!, /utest1/],
        [publicOnly, /can’t receive private/],
        [address.slice(0, -1), /mistake/],
        [address.replace(/.$/, (end) => (end === 'q' ? 'p' : 'q')), /mistake/],
        [
          makeAddress('utest', [
            [3, receiver],
            [250, new Uint8Array(240)],
            [251, new Uint8Array(240)],
          ]),
          /mistake/,
        ],
      ] as const
    ).map(([text, problem]) => [readZecAddress(text), problem] as const);
    for (const [result, problem] of problems) expect('problem' in result && result.problem).toMatch(problem);
  });

  it('locks an address for one payer and one prize only', async () => {
    const place = { cards: contracts!.cards, id: '3', number: 12 };
    const key = await payerKey();
    const secret = await payersSecret();
    const { box, seal, addressHash } = closeBox(key, addressOf(), place);
    expect(addressHash).toBe(fingerprintOf(seal, box));
    expect(openBox(secret, box, place)!.address).toBe(addressOf().address);
    for (const other of [{ number: 13 }, { id: '4' }, { cards: contracts!.usdt }])
      expect(openBox(secret, box, { ...place, ...other })).toBeNull();
    const last = box.endsWith('0') ? '1' : '0';
    expect(openBox(secret, `${box.slice(0, -1)}${last}` as Hex, place)).toBeNull();
    expect(openBox(secret, '0x12', place)).toBeNull();
    const again = closeBox(key, addressOf(), place);
    expect(fingerprintOf(seal, again.box)).not.toBe(addressHash);
    expect(again.box.length).toBe(box.length);
    expect([again.box, again.seal]).not.toContain(box);
    expect(again.seal).not.toBe(seal);
  });
});
