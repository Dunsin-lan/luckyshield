import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';

import { network } from 'hardhat';
import {
  type Address,
  type Hex,
  encodeAbiParameters,
  getAddress,
  keccak256,
  parseEther,
  toHex,
  zeroAddress,
  zeroHash,
} from 'viem';
import { type PrivateKeyAccount, generatePrivateKey, privateKeyToAccount } from 'viem/accounts';

const HOUR = 60 * 60;
const DAY = 24 * HOUR;
const usdt = (amount: number) => parseEther(String(amount));
const FEE = parseEther('0.001');
const RANDOM = 123456789n;
const ADDRESS_HASH = keccak256(toHex('an encrypted ZEC address'));
const ZATOSHI = 5_000_000n;
const zecTransaction = (name: string) => keccak256(toHex(name));

// One prize of 100, two of 20 and three of 5. Together 155 USDT.
const PRIZES = [
  { amount: usdt(100), count: 1 },
  { amount: usdt(20), count: 2 },
  { amount: usdt(5), count: 3 },
];
const AMOUNTS = PRIZES.flatMap(({ amount, count }) => Array<bigint>(count).fill(amount));
const TOTAL = usdt(155);

// These keys only exist while the tests run.
const newKeys = (count: number) => Array.from({ length: count }, () => privateKeyToAccount(generatePrivateKey()));

/** The same draw, written again without the contract. Anyone can do this with the public numbers. */
function drawAgain(joined: readonly number[], random: bigint, prizes: number) {
  const cards = [...joined];
  const count = Math.min(cards.length, prizes);
  for (let i = 0; i < count; i++) {
    const hash = keccak256(encodeAbiParameters([{ type: 'uint256' }, { type: 'uint256' }], [random, BigInt(i)]));
    const pick = i + Number(BigInt(hash) % BigInt(cards.length - i));
    [cards[i], cards[pick]] = [cards[pick]!, cards[i]!];
  }
  return cards.slice(0, count);
}

void describe('the draw and the prizes', async () => {
  const { networkHelpers, viem } = await network.create();
  const { time } = networkHelpers;
  const [host, service, payer, guest, stranger] = await viem.getWalletClients();
  assert.ok(host && service && payer && guest && stranger);
  const client = await viem.getPublicClient();
  const token = await viem.deployContract('TestUSDT');
  const random = await viem.deployContract('PretendRandomNumbers');
  const payerKey = `0x${'09'.repeat(32)}` as const;
  const setup = [token.address, random.address, service.account.address, payer.account.address, payerKey] as const;
  const contract = await viem.deployContract('LuckyShield', setup);
  await token.write.takeSome();
  await token.write.approve([contract.address, usdt(1_000_000)]);

  const cards = newKeys(20);
  const phones = newKeys(20);
  const domain = { name: 'LuckyShield', version: '1', chainId: 31337, verifyingContract: contract.address };
  const uint256 = 'uint256';
  const types = {
    Join: [
      { name: 'giveaway', type: uint256 },
      { name: 'phone', type: 'address' },
    ],
    Claim: [
      { name: 'giveaway', type: uint256 },
      { name: 'card', type: 'uint32' },
      { name: 'zatoshi', type: 'uint64' },
      { name: 'addressHash', type: 'bytes32' },
    ],
    TakeUsdt: [
      { name: 'giveaway', type: uint256 },
      { name: 'card', type: 'uint32' },
      { name: 'to', type: 'address' },
    ],
  } as const;

  type ErrorName = Extract<(typeof contract.abi)[number], { type: 'error' }>['name'];
  const refused = (action: Promise<unknown>, error: ErrorName) =>
    viem.assertions.revertWithCustomError(action as Promise<Hex>, contract, error);
  const balance = (of: { account: { address: Address } } | Address) =>
    token.read.balanceOf([typeof of === 'string' ? of : of.account.address]);
  const giveaway = (id = 1n) => contract.read.giveaway([id]);

  const create = async (count = 20, prizes = PRIZES) => {
    const now = await time.latest();
    const list = cards.slice(0, count).map(({ address }) => address);
    await contract.write.create([prizes, list, now, now + DAY]);
  };
  const join = async (index: number, id = 1n) => {
    const phone = phones[index]!.address;
    const message = { giveaway: id, phone };
    const signature = await cards[index]!.signTypedData({ domain, types, primaryType: 'Join', message });
    await contract.write.join([id, phone, signature], { account: service.account });
  };
  const open = (account = host.account, value = FEE, id = 1n) => contract.write.open([id], { account, value });
  const answer = async (number = RANDOM) => random.write.answer([await random.read.lastRequest(), number]);
  const winners = async (id = 1n) => [...(await contract.read.winners([id]))];

  type ClaimOptions = { card: number; id?: bigint; zatoshi?: bigint; hash?: Hex; phone?: PrivateKeyAccount };
  /** Everybody can send this for the winner. Here it is the service. */
  const claim = async ({ card, id = 1n, zatoshi = ZATOSHI, hash = ADDRESS_HASH, phone }: ClaimOptions) => {
    const message = { giveaway: id, card, zatoshi, addressHash: hash };
    const signer = phone ?? phones[card - 1]!;
    const signature = await signer.signTypedData({ domain, types, primaryType: 'Claim', message });
    return contract.write.claim([id, card, zatoshi, hash, signature], { account: service.account });
  };
  const confirm = (card: number, name = `payment ${card}`, account = service.account, id = 1n) =>
    contract.write.confirmPaid([id, card, zecTransaction(name)], { account });
  const take = async (card: number, to: Address = guest.account.address, phone = phones[card - 1]!, id = 1n) => {
    const message = { giveaway: id, card, to };
    const signature = await phone.signTypedData({ domain, types, primaryType: 'TakeUsdt', message });
    return contract.write.takeUsdt([id, card, to, signature], { account: stranger.account });
  };

  let clean: Awaited<ReturnType<typeof networkHelpers.takeSnapshot>>;
  beforeEach(async () => {
    clean = await networkHelpers.takeSnapshot();
  });
  afterEach(() => clean.restore());

  void describe('opening the draw', () => {
    void it('ends joining at once, and pays Chainlink exactly its fee', async () => {
      await create();
      await join(0);
      const before = await client.getBalance({ address: host.account.address });
      const receipt = await client.waitForTransactionReceipt({ hash: await open(host.account, FEE * 5n) });
      const spent = before - (await client.getBalance({ address: host.account.address }));
      assert.equal(spent, FEE + receipt.gasUsed * receipt.effectiveGasPrice);
      assert.equal(await client.getBalance({ address: random.address }), FEE);
      assert.equal(await client.getBalance({ address: contract.address }), 0n);
      assert.equal(await contract.read.isJoining([1n]), false);
      await refused(join(1), 'JoiningIsClosed');
      assert.equal((await giveaway()).joined, 1);
    });

    void it('is only for the host while guests can join, and for everybody after that', async () => {
      await create();
      await join(0);
      await refused(open(stranger.account), 'TooEarly');
      const { joinUntil } = await giveaway();
      await time.setNextBlockTimestamp(joinUntil - 1);
      await refused(open(stranger.account), 'TooEarly');
      await time.setNextBlockTimestamp(joinUntil);
      await open(stranger.account);
      await answer();
      assert.deepEqual(await winners(), [1]);
    });

    void it('needs somebody who joined, and enough money for the fee', async () => {
      await create();
      await refused(open(), 'NobodyJoined');
      await join(0);
      await refused(open(host.account, FEE - 1n), 'FeeTooLow');
      assert.equal((await giveaway()).openedAt, 0);
      await refused(open(host.account, FEE, 2n), 'NoSuchGiveaway');
    });

    void it('says so when the rest of the money cannot come back', async () => {
      await create();
      await join(0);
      await time.increase(DAY);
      // This is a contract that takes no money.
      await networkHelpers.setBalance(token.address, parseEther('1'));
      await networkHelpers.impersonateAccount(token.address);
      const caller = await viem.getWalletClient(token.address);
      await refused(open(caller.account, FEE * 2n), 'RefundFailed');
      await open(caller.account, FEE);
    });

    void it('can ask again after a day without an answer, but not after the draw', async () => {
      await create();
      await join(0);
      await open();
      const { openedAt } = await giveaway();
      await time.setNextBlockTimestamp(openedAt + DAY - 1);
      await refused(open(), 'TooEarly');
      await time.setNextBlockTimestamp(openedAt + DAY);
      await open(stranger.account);
      await answer();
      await time.increase(2 * DAY);
      await refused(open(), 'AlreadyDrawn');
    });

    void it('keeps the first number that arrives, so nobody can throw a result away', async () => {
      await create();
      for (const index of [0, 1, 2, 3, 4, 5, 6, 7]) await join(index);
      await open();
      const first = await random.read.lastRequest();
      await time.increase(DAY);
      await open();
      await random.write.answer([first, 1n]);
      const { drawnAt } = await giveaway();
      const result = await winners();
      await answer(2n);
      assert.equal((await giveaway()).random, 1n);
      assert.equal((await giveaway()).drawnAt, drawnAt);
      assert.deepEqual(await winners(), result);
    });
  });

  void describe('the random number', () => {
    void it('only comes from Chainlink, and only for a question that we asked', async () => {
      await create();
      await join(0);
      await open();
      const request = await random.read.lastRequest();
      await refused(contract.write.rawFulfillRandomWords([request, [1n]]), 'OnlyRandomNumbers');
      await networkHelpers.setBalance(random.address, parseEther('1'));
      await networkHelpers.impersonateAccount(random.address);
      const chainlink = await viem.getWalletClient(random.address);
      await contract.write.rawFulfillRandomWords([request + 1n, [1n]], { account: chainlink.account });
      assert.equal((await giveaway()).drawnAt, 0);
    });

    void it('arrives with the gas that we pay for, and leaves some over', async () => {
      await create();
      await join(0);
      await open();
      const request = await random.read.lastRequest();
      const gas = await contract.estimateGas.rawFulfillRandomWords([request, [RANDOM]], { account: random.address });
      assert.ok(gas < BigInt(await contract.read.CALLBACK_GAS()) - 30_000n, `gas: ${gas}`);
      await viem.assertions.emitWithArgs(answer(), random, 'Answered', [request, true]);
    });

    void it('also counts when it is zero', async () => {
      await create();
      await join(0);
      await open();
      await answer(0n);
      assert.deepEqual(await winners(), [1]);
      await refused(open(), 'AlreadyDrawn');
    });

    void it('changes nothing after the prizes went back to the host', async () => {
      await create();
      await join(0);
      await open();
      await time.increase(32 * DAY);
      await contract.write.finish([1n]);
      await answer();
      assert.equal((await giveaway()).drawnAt, 0);
      await refused(contract.read.winners([1n]), 'NotDrawnYet');
      await refused(open(), 'TooLate');
    });
  });

  void describe('the winners', () => {
    void it('can be found again by anyone, from the public numbers', async () => {
      await create();
      // Not in the order of the card numbers.
      const order = [7, 3, 19, 0, 12, 5, 8, 1, 15, 10, 2, 17];
      for (const index of order) await join(index);
      await open();
      await answer();
      const joined = await contract.read.joinedCards([1n]);
      assert.deepEqual(
        joined,
        order.map((index) => index + 1),
      );
      const { random: number, prizes } = await giveaway();
      const list = await winners();
      assert.deepEqual(list, drawAgain(joined, number, prizes));
      assert.equal(new Set(list).size, 6);
      for (let card = 1; card <= 20; card++) {
        const place = list.indexOf(card);
        assert.equal(await contract.read.prizeOf([1n, card]), place < 0 ? 0n : AMOUNTS[place], `card ${card}`);
      }
    });

    void it('gives every joined card the same chance, wherever it is in the list', () => {
      const joined = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
      const [first, any] = [new Map<number, number>(), new Map<number, number>()];
      const draws = 20_000;
      for (let number = 0; number < draws; number++) {
        const list = drawAgain(joined, BigInt(keccak256(toHex(number))), 3);
        first.set(list[0]!, (first.get(list[0]!) ?? 0) + 1);
        for (const card of list) any.set(card, (any.get(card) ?? 0) + 1);
      }
      for (const card of joined) {
        assert.ok(Math.abs(first.get(card)! / draws - 0.1) < 0.012, `first prize, card ${card}: ${first.get(card)}`);
        assert.ok(Math.abs(any.get(card)! / draws - 0.3) < 0.018, `any prize, card ${card}: ${any.get(card)}`);
      }
    });

    void it('get the largest prizes when fewer people join than there are prizes', async () => {
      await create();
      for (const index of [4, 9]) await join(index);
      await open();
      await answer();
      const list = await winners();
      assert.deepEqual([...list].sort(), [10, 5]);
      assert.equal(await contract.read.prizeOf([1n, list[0]!]), usdt(100));
      assert.equal(await contract.read.prizeOf([1n, list[1]!]), usdt(20));
    });

    void it('are unknown before the number arrives', async () => {
      await create();
      await join(0);
      await refused(contract.read.winners([1n]), 'NotDrawnYet');
      await open();
      await refused(contract.read.prizeOf([1n, 1]), 'NotDrawnYet');
      await refused(claim({ card: 1 }), 'NotDrawnYet');
      await refused(contract.read.winners([2n]), 'NoSuchGiveaway');
    });
  });

  void describe('after the draw', () => {
    let list: number[];
    let loser: number;
    let drawnAt: number;
    beforeEach(async () => {
      await create();
      for (let index = 0; index < 12; index++) await join(index);
      await open();
      await answer();
      list = await winners();
      loser = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].find((card) => !list.includes(card))!;
      ({ drawnAt } = await giveaway());
    });

    void it('a winner claims a prize without a wallet, and the address stays off the chain', async () => {
      const card = list[0]!;
      await viem.assertions.emitWithArgs(claim({ card }), contract, 'Claimed', [
        1n,
        card,
        usdt(100),
        ZATOSHI,
        ADDRESS_HASH,
      ]);
      const claimed = await contract.read.claimOf([1n, card]);
      const claimedAt = await time.latest();
      assert.deepEqual(claimed, {
        amount: usdt(100),
        zatoshi: ZATOSHI,
        claimedAt,
        settled: false,
        addressHash: ADDRESS_HASH,
        zecTransaction: zeroHash,
      });
      assert.equal((await giveaway()).claimed, usdt(100));
      assert.equal(await balance(contract.address), TOTAL);
      await refused(claim({ card }), 'AlreadyClaimed');
      await refused(claim({ card, hash: zecTransaction('another address') }), 'AlreadyClaimed');
    });

    void it('only the phone of the winning card can claim, not the host with the code', async () => {
      const card = list[0]!;
      await refused(claim({ card, phone: cards[card - 1]! }), 'WrongPhone');
      await refused(claim({ card, phone: phones[loser - 1]! }), 'WrongPhone');
      await refused(claim({ card: loser }), 'NoPrize');
      // A card that never joined has no phone at all.
      await refused(claim({ card: 13 }), 'WrongPhone');
      await refused(claim({ card: 0, phone: phones[0]! }), 'WrongPhone');
    });

    void it('nobody can change what the winner signed', async () => {
      const card = list[0]!;
      const message = { giveaway: 1n, card, zatoshi: ZATOSHI, addressHash: ADDRESS_HASH };
      const phone = phones[card - 1]!;
      const signature = await phone.signTypedData({ domain, types, primaryType: 'Claim', message });
      await refused(contract.write.claim([1n, card, ZATOSHI - 1n, ADDRESS_HASH, signature]), 'WrongPhone');
      const otherHash = zecTransaction('the address of a thief');
      await refused(contract.write.claim([1n, card, ZATOSHI, otherHash, signature]), 'WrongPhone');
      const elsewhere = { ...domain, verifyingContract: token.address };
      const foreign = await phone.signTypedData({ domain: elsewhere, types, primaryType: 'Claim', message });
      await refused(contract.write.claim([1n, card, ZATOSHI, ADDRESS_HASH, foreign]), 'WrongPhone');
    });

    void it('one phone with two cards cannot have its message used for the other card', async () => {
      await create();
      const phone = phones[0]!;
      for (const index of [0, 1]) {
        const message = { giveaway: 2n, phone: phone.address };
        const signature = await cards[index]!.signTypedData({ domain, types, primaryType: 'Join', message });
        await contract.write.join([2n, phone.address, signature]);
      }
      await open(host.account, FEE, 2n);
      await answer();
      const message = { giveaway: 2n, card: 1, zatoshi: ZATOSHI, addressHash: ADDRESS_HASH };
      const signature = await phone.signTypedData({ domain, types, primaryType: 'Claim', message });
      await refused(contract.write.claim([2n, 2, ZATOSHI, ADDRESS_HASH, signature]), 'WrongPhone');
      await contract.write.claim([2n, 1, ZATOSHI, ADDRESS_HASH, signature]);
    });

    void it('a claim needs an amount and an address', async () => {
      await refused(claim({ card: list[0]!, zatoshi: 0n }), 'WrongClaim');
      await refused(claim({ card: list[0]!, hash: zeroHash }), 'WrongClaim');
    });

    void it('winners have exactly 30 days', async () => {
      await time.setNextBlockTimestamp(drawnAt + 30 * DAY - 1);
      await claim({ card: list[0]! });
      await time.setNextBlockTimestamp(drawnAt + 30 * DAY);
      await refused(claim({ card: list[1]! }), 'TooLate');
    });

    void it('the payer gets the USDT once the service saw the ZEC, and only once', async () => {
      const [first, second] = [list[0]!, list[1]!];
      await claim({ card: first });
      await claim({ card: second });
      await viem.assertions.emitWithArgs(confirm(first, 'one'), contract, 'Paid', [
        1n,
        first,
        usdt(100),
        zecTransaction('one'),
      ]);
      assert.equal(await balance(payer), usdt(100));
      const settled = await contract.read.claimOf([1n, first]);
      assert.deepEqual([settled.settled, settled.zecTransaction], [true, zecTransaction('one')]);
      await refused(confirm(first, 'two'), 'AlreadySettled');
      await refused(confirm(second, 'one'), 'PaymentAlreadyUsed');
      await confirm(second, 'two');
      assert.equal(await balance(payer), usdt(120));
      await time.increase(8 * DAY);
      await refused(take(first), 'AlreadySettled');
      assert.equal(await balance(contract.address), TOTAL - usdt(120));
    });

    void it('only the service can confirm, and only a claimed prize', async () => {
      const card = list[0]!;
      await refused(confirm(card), 'NotClaimed');
      await claim({ card });
      for (const { account } of [payer, host, stranger]) await refused(confirm(card, 'x', account), 'OnlyService');
      await refused(confirm(card, 'x', service.account, 2n), 'NotClaimed');
      // Zero would look like a winner who took the USDT.
      await refused(contract.write.confirmPaid([1n, card, zeroHash], { account: service.account }), 'WrongPayment');
      assert.equal(await balance(payer), 0n);
    });

    void it('a winner who was not paid takes the USDT after 7 days', async () => {
      const card = list[1]!;
      await refused(take(card), 'NotClaimed');
      await claim({ card });
      const { claimedAt } = await contract.read.claimOf([1n, card]);
      await time.setNextBlockTimestamp(claimedAt + 7 * DAY - 1);
      await refused(take(card), 'TooEarly');
      await time.setNextBlockTimestamp(claimedAt + 7 * DAY);
      await viem.assertions.emitWithArgs(take(card), contract, 'TookUsdt', [
        1n,
        card,
        usdt(20),
        getAddress(guest.account.address),
      ]);
      assert.equal(await balance(guest), usdt(20));
      const settled = await contract.read.claimOf([1n, card]);
      assert.deepEqual([settled.settled, settled.zecTransaction], [true, zeroHash]);
      await refused(take(card), 'AlreadySettled');
      await refused(confirm(card), 'AlreadySettled');
      assert.equal(await balance(payer), 0n);
    });

    void it('nobody else can take the USDT of a winner, or send it somewhere else', async () => {
      const card = list[1]!;
      await claim({ card });
      await time.increase(8 * DAY);
      await refused(take(card, stranger.account.address, phones[loser - 1]!), 'WrongPhone');
      const message = { giveaway: 1n, card, to: guest.account.address };
      const signature = await phones[card - 1]!.signTypedData({ domain, types, primaryType: 'TakeUsdt', message });
      await refused(contract.write.takeUsdt([1n, card, stranger.account.address, signature]), 'WrongPhone');
      await refused(take(card, zeroAddress), 'WrongReceiver');
      await refused(take(card, contract.address), 'WrongReceiver');
    });

    void it('what nobody claimed goes back to the host after 30 days, and claimed prizes stay', async () => {
      const [paid, waiting] = [list[0]!, list[1]!];
      await claim({ card: paid });
      await confirm(paid);
      await time.setNextBlockTimestamp(drawnAt + 29 * DAY);
      await claim({ card: waiting });
      await time.setNextBlockTimestamp(drawnAt + 30 * DAY - 1);
      await refused(contract.write.finish([1n]), 'TooEarly');
      const before = await balance(host);
      await time.setNextBlockTimestamp(drawnAt + 30 * DAY);
      const finish = contract.write.finish([1n], { account: stranger.account });
      await viem.assertions.emitWithArgs(finish, contract, 'Finished', [1n, usdt(35)]);
      assert.equal(await balance(host), before + usdt(35));
      assert.equal(await balance(stranger), 0n);
      await refused(contract.write.finish([1n]), 'AlreadySettled');
      // The late winner still gets the money.
      assert.equal(await balance(contract.address), usdt(20));
      await time.increase(7 * DAY);
      await take(waiting);
      assert.equal(await balance(guest), usdt(20));
      assert.equal(await balance(contract.address), 0n);
    });

    void it('keeps the money of another giveaway apart', async () => {
      await create();
      for (const card of list) await claim({ card });
      for (const card of list) await confirm(card);
      assert.equal(await balance(payer), TOTAL);
      await time.increase(31 * DAY);
      await contract.write.finish([1n]);
      assert.equal(await balance(contract.address), TOTAL);
      assert.equal((await giveaway(2n)).claimed, 0n);
      await contract.write.finish([2n]);
      assert.equal(await balance(contract.address), 0n);
    });
  });

  void describe('without a draw', () => {
    void it('the host gets everything back as soon as joining ended and nobody joined', async () => {
      await create();
      const { joinUntil } = await giveaway();
      await time.setNextBlockTimestamp(joinUntil - 1);
      await refused(contract.write.finish([1n]), 'TooEarly');
      await time.setNextBlockTimestamp(joinUntil);
      await contract.write.finish([1n], { account: stranger.account });
      assert.equal(await balance(host), usdt(1000));
    });

    void it('the host waits 30 more days when somebody joined, so there is time to open the draw', async () => {
      await create();
      await join(0);
      const { joinUntil } = await giveaway();
      await time.setNextBlockTimestamp(joinUntil + 30 * DAY - 1);
      await refused(contract.write.finish([1n]), 'TooEarly');
      await time.setNextBlockTimestamp(joinUntil + 30 * DAY);
      await contract.write.finish([1n]);
      assert.equal(await balance(host), usdt(1000));
      await refused(contract.write.finish([9n]), 'NoSuchGiveaway');
    });
  });

  void it('works with all 500 cards for a normal amount of gas', async () => {
    const [many, everyPhone] = [newKeys(500), newKeys(500)];
    const now = await time.latest();
    const prizes = [{ amount: usdt(1), count: 500 }];
    await contract.write.create([prizes, many.map(({ address }) => address), now, now + DAY]);
    for (const [index, card] of many.entries()) {
      const phone = everyPhone[index]!.address;
      const message = { giveaway: 1n, phone };
      const signature = await card.signTypedData({ domain, types, primaryType: 'Join', message });
      await contract.write.join([1n, phone, signature]);
    }
    await open();
    await answer();
    const list = await winners();
    assert.deepEqual(list, drawAgain(await contract.read.joinedCards([1n]), RANDOM, 500));
    const card = list[499]!;
    const hash = await claim({ card, phone: everyPhone[card - 1]! });
    const { gasUsed } = await client.waitForTransactionReceipt({ hash });
    assert.ok(gasUsed < 1_500_000n, `gas: ${gasUsed}`);
    console.log(`      claiming the last of 500 prizes: ${gasUsed} gas`);
  });

  void it('can only be made on a test network, with all of its parts', async () => {
    assert.equal(await contract.read.PAYER_KEY(), payerKey);
    const [tokenAddress, randomAddress, serviceAddress, payerAddress] = setup;
    for (const wrong of [
      [stranger.account.address, randomAddress, serviceAddress, payerAddress, payerKey],
      [tokenAddress, stranger.account.address, serviceAddress, payerAddress, payerKey],
      [tokenAddress, randomAddress, zeroAddress, payerAddress, payerKey],
      [tokenAddress, randomAddress, serviceAddress, zeroAddress, payerKey],
      [tokenAddress, randomAddress, serviceAddress, payerAddress, zeroHash],
    ] as const)
      await refused(viem.deployContract('LuckyShield', wrong), 'WrongSetup');
    // The number of the real BNB Chain.
    const mainNetwork = await network.create({ override: { chainId: 56 } });
    const realToken = await mainNetwork.viem.deployContract('TestUSDT');
    const args = [realToken.address, realToken.address, serviceAddress, payerAddress, payerKey] as const;
    await assert.rejects(mainNetwork.viem.deployContract('LuckyShield', args), /TestNetworksOnly/);
  });
});
