// Runs our service in Cloudflare's own program on this computer, exactly as it runs on the internet.
// Around it there is a local blockchain and a pretend Zcash server that speaks the real language of Zcash servers.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';

import { bytesToHex, parseAbi, parseEther } from 'viem';
import { generatePrivateKey, mnemonicToAccount, privateKeyToAccount } from 'viem/accounts';

import { makeAddress } from '../reader/pretend.mjs';
import { startLocal } from '../scripts/local.mjs';
import { cardsAbi, usdtAbi } from '../web/src/abi.ts';
import { answers, stop, until, wrangler } from './cloudflare.mjs';
import { closeBox, openBox, payerKeys, payerQuestion } from '../web/src/box.ts';
import { memoOf } from '../web/src/zec.ts';

const PORT = 18900;
// The well-known account number 7 of every local blockchain. It is public, and worth nothing.
const serviceKey = bytesToHex(
  mnemonicToAccount('test test test test test test test test test test test junk', { addressIndex: 7 }).getHdKey()
    .privateKey,
);
const folder = mkdtempSync(join(tmpdir(), 'luckyshield-'));
let [local, zcash, worker] = [];

const varint = (value) => {
  const bytes = [];
  for (let n = BigInt(value); ; n >>= 7n) {
    if (n < 128n) return [...bytes, Number(n)];
    bytes.push(Number(n & 127n) | 128);
  }
};
const TIP = 5_000_000;
/** The answers have the same form as those of the servers that NoirWallet uses. */
async function answerZcash(request, response) {
  const parts = [];
  for await (const part of request) parts.push(part);
  const question = Buffer.concat(parts).subarray(5);
  let message;
  if (request.url.endsWith('/GetLatestBlock')) message = [0x08, ...varint(TIP)];
  else {
    const found = await local.zcash.fetchPayment(Buffer.from(question.subarray(2)).reverse().toString('hex'));
    if (found) {
      // A waiting payment gets a number that no block can have.
      const block = found.blocks ? BigInt(TIP - found.blocks + 1) : 2n ** 64n - 1n;
      message = [0x0a, ...varint(found.bytes.length), ...found.bytes, 0x10, ...varint(block)];
    }
  }
  response.writeHead(200, { 'content-type': 'application/grpc-web+proto', ...(message ? {} : { 'grpc-status': '5' }) });
  if (!message) return response.end();
  const start = Buffer.alloc(5);
  start.writeUInt32BE(message.length, 1);
  response.end(Buffer.concat([start, Buffer.from(message)]));
}

const service = `http://127.0.0.1:${PORT + 2}`;
async function startWorker(secrets) {
  const values = { LOCAL_RPC: local.url, LOCAL_CARDS: local.cards, LOCAL_ZCASH: `http://127.0.0.1:${PORT + 1}` };
  const args = ['dev', '--port', String(PORT + 2), '--persist-to', folder];
  for (const [name, value] of Object.entries({ ...values, ...secrets })) args.push('--var', `${name}:${value}`);
  worker = wrangler(import.meta.dirname, args);
  await until(() => answers(service));
}
async function stopWorker() {
  stop(worker);
  worker = undefined;
  await until(async () => !(await answers(service)));
}
const ask = async (path, body, method = 'POST') => {
  const response = await fetch(`${service}/api/${path}`, { method, ...(body ? { body: JSON.stringify(body) } : {}) });
  return [response.status, await response.json()];
};
const secrets = () => ({
  SERVICE_KEY: serviceKey,
  VIEWING_KEY: makeAddress('uviewtest', [[3, local.payerWallet.fvk]]),
});

before(async () => {
  local = await startLocal(PORT);
  zcash = createServer((request, response) => void answerZcash(request, response)).listen(PORT + 1, '127.0.0.1');
});
after(async () => {
  if (worker) await stopWorker();
  zcash?.close();
  zcash?.closeAllConnections();
  local?.stop();
  rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

test('without the right secrets, the service does nothing', async () => {
  const good = secrets();
  for (const wrong of [
    { SERVICE_KEY: good.SERVICE_KEY },
    { ...good, SERVICE_KEY: generatePrivateKey() },
    { ...good, VIEWING_KEY: makeAddress('uview', [[3, local.payerWallet.fvk]]) },
  ]) {
    await startWorker(wrong);
    assert.deepEqual(await ask('boxes', { hashes: [] }), [503, { error: 'NotReady' }]);
    await stopWorker();
  }
});

test('a whole giveaway goes through the service, also after it starts again', async () => {
  await startWorker(secrets());
  const { reader, wallet, accounts } = local;
  const cards = { address: local.cards, abi: cardsAbi };
  const usdt = { address: local.usdt, abi: usdtAbi };
  const [host] = accounts;
  const codes = Array.from({ length: 12 }, () => privateKeyToAccount(generatePrivateKey()));
  const phones = codes.map(() => privateKeyToAccount(generatePrivateKey()));
  const write = async (call) => {
    const hash = await wallet.writeContract({ account: host, ...call });
    assert.equal((await reader.waitForTransactionReceipt({ hash })).status, 'success');
  };
  await write({ ...usdt, functionName: 'takeSome' });
  await write({ ...usdt, functionName: 'approve', args: [local.cards, parseEther('10')] });
  const prizes = [{ amount: parseEther('10'), count: 1 }];
  const until = Math.floor(Date.now() / 1000) + 7200;
  await write({ ...cards, functionName: 'create', args: [prizes, codes.map(({ address }) => address), 0, until] });

  const domain = { name: 'LuckyShield', version: '1', chainId: 31337, verifyingContract: local.cards };
  const joins = await Promise.all(
    codes.map(async (code, i) => {
      const phone = phones[i].address;
      const types = {
        Join: [
          { name: 'giveaway', type: 'uint256' },
          { name: 'phone', type: 'address' },
        ],
      };
      const signature = await code.signTypedData({
        domain,
        types,
        primaryType: 'Join',
        message: { giveaway: 1n, phone },
      });
      return ask('join', { id: '1', phone, signature });
    }),
  );
  assert.deepEqual(new Set(joins.map(([status]) => status)), new Set([200]));
  assert.equal((await reader.readContract({ ...cards, functionName: 'joinedCards', args: [1n] })).length, 12);

  await write({ ...cards, functionName: 'open', args: [1n], value: 10n ** 15n });
  const pretend = {
    address: local.random,
    abi: parseAbi(['function lastRequest() view returns (uint256)', 'function answer(uint256, uint256)']),
  };
  const request = await reader.readContract({ ...pretend, functionName: 'lastRequest' });
  await write({ ...pretend, functionName: 'answer', args: [request, 7n] });
  const [number] = await reader.readContract({ ...cards, functionName: 'winners', args: [1n] });

  const to = local.otherWallets[0];
  const place = { cards: local.cards, id: '1', number };
  const key = await reader.readContract({ ...cards, functionName: 'PAYER_KEY' });
  const { box, seal, addressHash } = closeBox(key, to, place);
  const zatoshi = 2_500_000n;
  const types = {
    Claim: [
      { name: 'giveaway', type: 'uint256' },
      { name: 'card', type: 'uint32' },
      { name: 'zatoshi', type: 'uint64' },
      { name: 'addressHash', type: 'bytes32' },
    ],
  };
  const message = { giveaway: 1n, card: number, zatoshi, addressHash };
  const signature = await phones[number - 1].signTypedData({ domain, types, primaryType: 'Claim', message });
  assert.equal((await ask('claim', { id: '1', number, seal, box, signature }))[0], 200);

  // The payer reads the locked address after the service was started again.
  await stopWorker();
  await startWorker(secrets());
  const [, { boxes }] = await ask('boxes', { hashes: [addressHash] });
  assert.deepEqual(boxes[addressHash], { box, seal, sent: null });
  const signed = await wallet.signTypedData({ ...payerQuestion(31337), account: accounts[8] });
  const opened = openBox(payerKeys(signed).secretKey, box, place);
  assert.equal(opened.address, to.address);
  const own = bytesToHex(local.payerWallet.receiver);
  assert.deepEqual(await ask('payer', { receiver: own }), [200, { known: true }]);
  assert.deepEqual(await ask('payer', { receiver: bytesToHex(to.receiver) }), [200, { known: false }]);

  const payment = local.zcash.pay({ receiver: to.receiver, zatoshi, memo: memoOf(local.cards, '1', number) });
  const receiver = bytesToHex(opened.receiver);
  const report = { id: '1', number, seal, box, salt: bytesToHex(opened.salt), receiver, transaction: payment };
  assert.deepEqual(await ask('paid', { ...report, transaction: 'ab'.repeat(32) }), [202, { blocks: null }]);
  assert.deepEqual(await ask('paid', report), [202, { blocks: 0 }]);
  local.zcash.nextBlock();
  assert.deepEqual(await ask('paid', report), [202, { blocks: 1 }]);
  local.zcash.nextBlock();
  const [status, { transaction }] = await ask('paid', report);
  assert.equal(status, 200);
  assert.equal((await reader.waitForTransactionReceipt({ hash: transaction })).status, 'success');
  const claim = await reader.readContract({ ...cards, functionName: 'claimOf', args: [1n, number] });
  assert.equal(claim.zecTransaction, `0x${payment}`);
  assert.equal(
    await reader.readContract({ ...usdt, functionName: 'balanceOf', args: [accounts[8]] }),
    parseEther('10'),
  );
});

test('refuses strange requests', async () => {
  assert.equal((await ask('join', { id: 'x' }))[0], 400);
  assert.equal((await ask('nothing', {}))[0], 404);
  assert.equal((await ask('join', undefined, 'GET'))[0], 404);
  assert.equal((await ask('join', { id: 'x'.repeat(20_000) }))[0], 413);
});
