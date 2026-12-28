import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';

import { network } from 'hardhat';
import { type Address, type Hex, getAddress, parseEther, zeroAddress } from 'viem';
import { type PrivateKeyAccount, generatePrivateKey, privateKeyToAccount } from 'viem/accounts';

const HOUR = 60 * 60;
const DAY = 24 * HOUR;
const usdt = (amount: number) => parseEther(String(amount));

// The example of the PRD: one prize of 100, ten of 20 and forty of 5. Together 500 USDT.
const PRIZES = [
  { amount: usdt(100), count: 1 },
  { amount: usdt(20), count: 10 },
  { amount: usdt(5), count: 40 },
];

// These keys only exist while the tests run.
const newKey = () => privateKeyToAccount(generatePrivateKey());
const newCards = (count: number) => Array.from({ length: count }, newKey);
const addresses = (cards: PrivateKeyAccount[]) => cards.map(({ address }) => address);

void describe('LuckyShield', async () => {
  const { networkHelpers, viem } = await network.create();
  const { time } = networkHelpers;
  const [host, service, other] = await viem.getWalletClients();
  assert.ok(host && service && other);
  const client = await viem.getPublicClient();
  const token = await viem.deployContract('TestUSDT');
  const random = await viem.deployContract('PretendRandomNumbers');
  const people = [service.account.address, other.account.address] as const;
  const payerKey = `0x${'09'.repeat(32)}` as const;
  const contract = await viem.deployContract('LuckyShield', [token.address, random.address, ...people, payerKey]);
  await token.write.takeSome();
  await token.write.approve([contract.address, usdt(1_000_000)]);

  let clean: Awaited<ReturnType<typeof networkHelpers.takeSnapshot>>;
  beforeEach(async () => {
    clean = await networkHelpers.takeSnapshot();
  });
  afterEach(() => clean.restore());

  type Options = { prizes?: typeof PRIZES; cards?: Address[]; from?: number; until?: number };
  const cards = newCards(100);

  /** Times are in seconds from now. */
  async function create({ prizes = PRIZES, cards: list = addresses(cards), from = HOUR, until = DAY }: Options = {}) {
    const now = await time.latest();
    return contract.write.create([prizes, list, now + from, now + until]);
  }
  type ErrorName = Extract<(typeof contract.abi)[number], { type: 'error' }>['name'];
  const refused = (action: Promise<unknown>, error: ErrorName) =>
    viem.assertions.revertWithCustomError(action as Promise<Hex>, contract, error);

  const sign = (card: PrivateKeyAccount, phone: Address, giveaway = 1n, verifyingContract = contract.address) =>
    card.signTypedData({
      domain: { name: 'LuckyShield', version: '1', chainId: 31337, verifyingContract },
      types: {
        Join: [
          { name: 'giveaway', type: 'uint256' },
          { name: 'phone', type: 'address' },
        ],
      },
      primaryType: 'Join',
      message: { giveaway, phone },
    });
  // The service sends every join, so the guest pays nothing.
  const send = (phone: Address, signature: Hex, giveaway = 1n) =>
    contract.write.join([giveaway, phone, signature], { account: service.account });
  const join = async (card: PrivateKeyAccount, phone = newKey().address) => send(phone, await sign(card, phone));

  void describe('locking the prizes', () => {
    void it('takes all prize money at once and shows everything to the public', async () => {
      const now = await time.latest();
      const before = await token.read.balanceOf([host.account.address]);
      await viem.assertions.emitWithArgs(create(), contract, 'Created', [
        1n,
        getAddress(host.account.address),
        usdt(500),
        100n,
      ]);
      assert.equal(await token.read.balanceOf([contract.address]), usdt(500));
      assert.equal(await token.read.balanceOf([host.account.address]), before - usdt(500));
      assert.deepEqual(await contract.read.giveaway([1n]), {
        host: getAddress(host.account.address),
        joinFrom: now + HOUR,
        joinUntil: now + DAY,
        cards: 100,
        joined: 0,
        prizes: 51,
        openedAt: 0,
        drawnAt: 0,
        finished: false,
        locked: usdt(500),
        claimed: 0n,
        random: 0n,
      });
      assert.deepEqual(await contract.read.prizesOf([1n]), PRIZES);
      assert.equal(await contract.read.cardNumber([1n, cards[0]!.address]), 1);
      assert.equal(await contract.read.cardNumber([1n, cards[99]!.address]), 100);
    });

    void it('refuses a giveaway without the money, and stores nothing', async () => {
      await token.write.transfer([other.account.address, usdt(501)]);
      await assert.rejects(create(), /ERC20InsufficientBalance/);
      assert.equal(await contract.read.giveawayCount(), 0n);
      await refused(contract.read.giveaway([1n]), 'NoSuchGiveaway');
    });

    void it('refuses money that the host did not approve', async () => {
      await token.write.approve([contract.address, usdt(499)]);
      await assert.rejects(create(), /ERC20InsufficientAllowance/);
    });

    void it('refuses wrong dates', async () => {
      await refused(create({ from: -DAY, until: 0 }), 'WrongDates');
      await refused(create({ from: DAY, until: DAY }), 'WrongDates');
      await refused(create({ from: DAY, until: HOUR }), 'WrongDates');
      await refused(create({ until: 91 * DAY }), 'WrongDates');
      await create({ until: 90 * DAY });
    });

    void it('refuses wrong prizes', async () => {
      const wrong = {
        none: [],
        'without an amount': [{ amount: 0n, count: 1 }],
        'without a count': [{ amount: usdt(5), count: 0 }],
        'from small to large': [PRIZES[1]!, PRIZES[0]!],
        'the same amount twice': [PRIZES[1]!, PRIZES[1]!],
        'more prizes than cards': [{ amount: 1n, count: 101 }],
        'too many groups': Array.from({ length: 11 }, (_, i) => ({ amount: BigInt(11 - i), count: 1 })),
      };
      for (const [name, prizes] of Object.entries(wrong))
        await assert.doesNotReject(refused(create({ prizes }), 'WrongPrizes'), name);
      await create({ prizes: wrong['too many groups'].slice(1) });
      await create({ prizes: [{ amount: 1n, count: 100 }] });
    });

    void it('counts very large prizes correctly instead of locking too little', async () => {
      const prizes = [{ amount: 2n ** 128n - 1n, count: 100 }];
      await assert.rejects(create({ prizes }), /ERC20Insufficient/);
    });

    void it('refuses wrong card lists', async () => {
      const [first, second] = addresses(cards) as [Address, Address];
      const prizes = [{ amount: 1n, count: 1 }];
      await refused(create({ prizes, cards: [] }), 'WrongCards');
      await refused(create({ prizes, cards: [first, zeroAddress] }), 'WrongCards');
      await refused(create({ prizes, cards: [first, second, first] }), 'WrongCards');
    });

    void it('fits 500 cards in one transaction, and no more', async () => {
      const list = addresses(newCards(501));
      await refused(create({ cards: list }), 'WrongCards');
      const receipt = await client.waitForTransactionReceipt({ hash: await create({ cards: list.slice(0, 500) }) });
      // Many networks refuse a transaction above 16,777,216.
      assert.ok(receipt.gasUsed < 15_000_000n, `gas: ${receipt.gasUsed}`);
    });
  });

  void describe('joining', () => {
    void it('ties a card to a phone, sent by someone else', async () => {
      await create({ from: 0 });
      const phone = newKey().address;
      await viem.assertions.emitWithArgs(send(phone, await sign(cards[11]!, phone)), contract, 'Joined', [
        1n,
        12,
        phone,
      ]);
      await join(cards[4]!);
      assert.equal(await contract.read.phoneOf([1n, 12]), phone);
      assert.equal((await contract.read.giveaway([1n])).joined, 2);
      assert.deepEqual(await contract.read.joinedCards([1n]), [12, 5]);
    });

    void it('only works between the two dates', async () => {
      await create();
      const { joinFrom, joinUntil } = await contract.read.giveaway([1n]);
      const at = async (moment: number, card: number) => {
        await time.setNextBlockTimestamp(moment);
        return join(cards[card]!);
      };
      await refused(at(joinFrom - 1, 0), 'JoiningIsClosed');
      await at(joinFrom, 0);
      await at(joinUntil - 1, 1);
      await refused(at(joinUntil, 2), 'JoiningIsClosed');
      assert.equal((await contract.read.giveaway([1n])).joined, 2);
    });

    void it('can start at once', async () => {
      await create({ from: -DAY });
      await join(cards[0]!);
    });

    void it('uses each card once, also for the host who knows every code', async () => {
      await create({ from: 0 });
      const guest = newKey().address;
      await join(cards[0]!, guest);
      await refused(join(cards[0]!), 'AlreadyJoined');
      await refused(join(cards[0]!, guest), 'AlreadyJoined');
      assert.equal(await contract.read.phoneOf([1n, 1]), guest);
      assert.equal((await contract.read.giveaway([1n])).joined, 1);
    });

    void it('refuses a copied message for another phone', async () => {
      await create({ from: 0 });
      const signature = await sign(cards[0]!, newKey().address);
      await refused(send(newKey().address, signature), 'NotACard');
      assert.equal((await contract.read.giveaway([1n])).joined, 0);
    });

    void it('refuses a message for another giveaway, contract or chain', async () => {
      await create({ from: 0 });
      await create({ from: 0 });
      const phone = newKey().address;
      await refused(send(phone, await sign(cards[0]!, phone, 1n), 2n), 'NotACard');
      await refused(send(phone, await sign(cards[0]!, phone, 1n, token.address)), 'NotACard');
      const otherChain = await cards[0]!.signTypedData({
        domain: { name: 'LuckyShield', version: '1', chainId: 56, verifyingContract: contract.address },
        types: {
          Join: [
            { name: 'giveaway', type: 'uint256' },
            { name: 'phone', type: 'address' },
          ],
        },
        primaryType: 'Join',
        message: { giveaway: 1n, phone },
      });
      await refused(send(phone, otherChain), 'NotACard');
    });

    void it('refuses a made-up card, a broken signature and an empty phone', async () => {
      await create({ from: 0 });
      await refused(join(newKey()), 'NotACard');
      await assert.rejects(send(newKey().address, '0x1234'), /ECDSAInvalidSignatureLength/);
      await refused(join(cards[0]!, zeroAddress), 'WrongPhone');
    });

    void it('keeps giveaways apart, even with the same cards', async () => {
      await create({ from: 0 });
      await create({ from: 0 });
      await join(cards[0]!);
      const phone = newKey().address;
      await send(phone, await sign(cards[0]!, phone, 2n), 2n);
      assert.equal(await contract.read.phoneOf([2n, 1]), phone);
      assert.notEqual(await contract.read.phoneOf([1n, 1]), phone);
      assert.equal(await token.read.balanceOf([contract.address]), usdt(1000));
    });
  });

  void it('says so when a giveaway does not exist', async () => {
    const phone = newKey().address;
    await refused(send(phone, await sign(cards[0]!, phone, 9n), 9n), 'NoSuchGiveaway');
    await refused(contract.read.prizesOf([0n]), 'NoSuchGiveaway');
    await refused(contract.read.joinedCards([1n]), 'NoSuchGiveaway');
  });

  void it('gives free test money to anyone', async () => {
    await token.write.takeSome({ account: other.account });
    assert.equal(await token.read.balanceOf([other.account.address]), usdt(1000));
  });
});
