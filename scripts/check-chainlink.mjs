// Plays a small giveaway with Chainlink's real contract on BNB testnet. The server only simulates it: nothing is sent,
// nothing is stored, and no key or test BNB is needed. Run `npm run compile` first.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  createPublicClient,
  decodeFunctionResult,
  encodeDeployData,
  encodeFunctionData,
  formatEther,
  getContractAddress,
  http,
  parseAbi,
  parseEther,
  parseEventLogs,
} from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';

const RANDOM_NUMBERS = '0x471506e6ADED0b9811D05B8cAc8Db25eE839Ac94';
const COORDINATOR = '0xDA3b641D438362C440Ac5458c57e00a712b66700';
const SENT = parseEther('0.01');

const client = createPublicClient({ transport: http('https://bsc-testnet-dataseed.bnbchain.org') });
assert.equal(await client.getChainId(), 97);
const readBuild = (name) =>
  JSON.parse(readFileSync(new URL(`../artifacts/contracts/${name}.sol/${name}.json`, import.meta.url), 'utf8'));
const [cardsBuild, tokenBuild] = [readBuild('LuckyShield'), readBuild('TestUSDT')];

// New addresses, so nothing was done with them before.
const newKey = () => privateKeyToAccount(generatePrivateKey());
const [host, service, payer] = [newKey().address, newKey().address, newKey().address];
const token = getContractAddress({ from: host, nonce: 0n });
const contract = getContractAddress({ from: host, nonce: 1n });
const cards = Array.from({ length: 5 }, newKey);

const { number: blockNumber, timestamp } = await client.getBlock();
const gasPrice = await client.getGasPrice();
const send = (to, abi, functionName, args = [], value = 0n) => ({
  account: host,
  to,
  data: encodeFunctionData({ abi, functionName, args }),
  value,
  gas: 3_000_000n,
  gasPrice,
});
const deploy = ({ abi, bytecode }, args = []) => ({
  account: host,
  data: encodeDeployData({ abi, bytecode, args }),
  gas: 6_000_000n,
  gasPrice,
});
const prizes = [
  { amount: parseEther('10'), count: 1 },
  { amount: parseEther('5'), count: 1 },
];
const joins = await Promise.all(
  cards.map(async (card) => {
    const phone = newKey().address;
    const signature = await card.signTypedData({
      domain: { name: 'LuckyShield', version: '1', chainId: 97, verifyingContract: contract },
      types: {
        Join: [
          { name: 'giveaway', type: 'uint256' },
          { name: 'phone', type: 'address' },
        ],
      },
      primaryType: 'Join',
      message: { giveaway: 1n, phone },
    });
    return send(contract, cardsBuild.abi, 'join', [1n, phone, signature]);
  }),
);
const untilOpen = [
  deploy(tokenBuild),
  deploy(cardsBuild, [token, RANDOM_NUMBERS, service, payer, `0x${'09'.repeat(32)}`]),
  send(token, tokenBuild.abi, 'takeSome'),
  send(token, tokenBuild.abi, 'approve', [contract, parseEther('15')]),
  send(contract, cardsBuild.abi, 'create', [
    prizes,
    cards.map(({ address }) => address),
    0,
    Number(timestamp) + 24 * 60 * 60,
  ]),
  ...joins,
  send(contract, cardsBuild.abi, 'open', [1n], SENT),
];

/** Simulates these transactions after the same block, and stops at the first one that fails. */
async function simulate(calls) {
  const stateOverrides = [host, COORDINATOR].map((address) => ({ address, balance: parseEther('1') }));
  const [block] = await client.simulateBlocks({ blockNumber, blocks: [{ calls, stateOverrides }] });
  for (const [index, { status, error }] of block.calls.entries())
    assert.equal(status, 'success', `step ${index + 1}: ${error?.shortMessage ?? error?.message}`);
  return block.calls;
}

const opened = (await simulate(untilOpen)).at(-1);
const [event] = parseEventLogs({ abi: cardsBuild.abi, logs: opened.logs, eventName: 'Opened' });
const reachedChainlink = opened.logs.some(({ address }) => address.toLowerCase() === COORDINATOR.toLowerCase());
assert.ok(event && reachedChainlink, 'Chainlink did not receive the question.');
console.log('Chainlink accepted our question:', String(event.args.request).slice(0, 12) + '…');

// Only Chainlink can make a real number. This plays its last step: its coordinator hands a number over.
const chainlinkAbi = parseAbi([
  'function rawFulfillRandomWords(uint256 requestId, uint256[] randomWords)',
  'function getEthBalance(address) view returns (uint256)',
]);
const answer = {
  ...send(RANDOM_NUMBERS, chainlinkAbi, 'rawFulfillRandomWords', [event.args.request, [123456789n]]),
  account: COORDINATOR,
};
const MULTICALL = '0xcA11bde05977b3631167028862bE2a173976CA11';
const results = await simulate([
  ...untilOpen,
  answer,
  send(contract, cardsBuild.abi, 'winners', [1n]),
  send(MULTICALL, chainlinkAbi, 'getEthBalance', [host]),
  send(MULTICALL, chainlinkAbi, 'getEthBalance', [contract]),
]);
const [arrived, winnersCall, hostMoney, contractMoney] = results.slice(-4);
assert.equal(parseEventLogs({ abi: cardsBuild.abi, logs: arrived.logs, eventName: 'Drawn' }).length, 1);
const winners = decodeFunctionResult({ abi: cardsBuild.abi, functionName: 'winners', data: winnersCall.data });
assert.equal(new Set(winners).size, 2);
console.log(`The number arrived, for ${arrived.gasUsed} gas. Winning cards: ${winners.join(' and ')}`);

assert.equal(BigInt(contractMoney.data), 0n, 'BNB stayed behind in our contract.');
// The question about the balance also cost something: the server takes the most that it could cost first.
const paidGas = [...results.slice(0, untilOpen.length), winnersCall].reduce((sum, { gasUsed }) => sum + gasUsed, 0n);
const fee = parseEther('1') - BigInt(hostMoney.data) - (paidGas + 3_000_000n) * gasPrice;
console.log(`We sent ${formatEther(SENT)} test BNB. About ${formatEther(fee)} was the fee, and the rest came back.`);
assert.ok(fee < parseEther('0.001'), `fee: ${formatEther(fee)}`);
