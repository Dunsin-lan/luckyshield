// Starts a test blockchain on this computer with our contracts on it. Stop it with Ctrl+C: then everything is gone.
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname } from 'node:path';

import { createPublicClient, createWalletClient, http } from 'viem';
import { hardhat } from 'viem/chains';

import { makePayment, wallets } from '../reader/pretend.mjs';
import { readAddress } from '../reader/zcash.mjs';
import { createSender, createService } from '../service/service.mjs';
import { payerKeys, payerQuestion } from '../web/src/box.ts';

const root = dirname(import.meta.dirname);
const read = (path) => JSON.parse(readFileSync(`${root}/artifacts/contracts/${path}.json`, 'utf8'));

/**
 * A pretend Zcash network. Its payments look like real ones, but only here. `pay` is what NoirWallet does for the payer.
 * @param speed So many milliseconds until the next block. Zero means that a test makes the blocks itself.
 */
function startZcash(speed) {
  const payments = new Map();
  let block = 1;
  if (speed) setInterval(() => block++, speed).unref();
  const pay = ({ from = payerWallet, ...payment }) => {
    const bytes = makePayment({ from, ...payment });
    const id = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('hex');
    payments.set(id, { bytes, block: block + 1 });
    return id;
  };
  return {
    pay,
    nextBlock: () => block++,
    async fetchPayment(id) {
      const found = payments.get(id);
      return found ? { bytes: found.bytes, blocks: Math.max(0, block - found.block + 1) } : null;
    },
  };
}
const [payerWallet, ...otherWallets] = wallets;

function startServer(port, handle, zcash) {
  const server = createServer(async (request, response) => {
    const answer = (status, body) =>
      response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    let text = '';
    for await (const part of request) if ((text += part).length > 10_000) return answer(413, {});
    if (request.url === '/api/pretend-zcash') {
      const { to, zatoshi, memo } = JSON.parse(text);
      return answer(200, { transaction: zcash.pay({ ...readAddress(to), zatoshi: BigInt(zatoshi), memo }) });
    }
    answer(...(await handle(request.method, request.url, text)));
  });
  return new Promise((ready, failed) => {
    server.once('error', failed);
    server.listen(port, '127.0.0.1', () => ready(server));
  });
}

/** The blockchain gets this port, and our service gets the one that is 100 higher. */
export async function startLocal(port, blockTime = 0) {
  const url = `http://127.0.0.1:${port}`;
  const isUp = () =>
    createPublicClient({ transport: http(url, { retryCount: 0 }) })
      .getChainId()
      .then(
        () => true,
        () => false,
      );
  if (await isUp()) throw new Error(`Something else already uses port ${port}. Stop it first.`);

  const program = `${root}/node_modules/hardhat/dist/src/cli.js`;
  const node = spawn(process.execPath, [program, 'node', '--port', String(port)], { cwd: root, stdio: 'ignore' });
  let service;
  const stop = () => {
    node.kill();
    service?.close();
    service?.closeAllConnections();
  };
  for (let i = 0; !(await isUp()); i++) {
    if (i === 100 || node.exitCode !== null) {
      stop();
      throw new Error('The local blockchain did not start.');
    }
    await new Promise((done) => setTimeout(done, 200));
  }

  const reader = createPublicClient({ chain: hardhat, transport: http(url) });
  const wallet = createWalletClient({ chain: hardhat, transport: http(url) });
  const accounts = await wallet.getAddresses();
  const deploy = async (path, args = []) => {
    const { abi, bytecode } = read(path);
    const hash = await wallet.deployContract({ abi, bytecode, args, account: accounts[9] });
    return (await reader.waitForTransactionReceipt({ hash })).contractAddress;
  };
  // The addresses are the same every time. The website knows them.
  const usdt = await deploy('TestUSDT.sol/TestUSDT');
  const random = await deploy('pretend/PretendRandomNumbers.sol/PretendRandomNumbers');
  const payerKey = payerKeys(await wallet.signTypedData({ ...payerQuestion(hardhat.id), account: accounts[8] }));
  const people = [accounts[7], accounts[8], payerKey.publicKey];
  const cards = await deploy('LuckyShield.sol/LuckyShield', [usdt, random, ...people]);
  const client = createWalletClient({ chain: hardhat, transport: http(url), account: accounts[7] });
  const boxes = new Map();
  const store = { get: async (name) => boxes.get(name), put: async (name, value) => void boxes.set(name, value) };
  const zcash = startZcash(blockTime);
  const tools = { reader, cards, send: createSender({ client, reader }), store, fvk: payerWallet.fvk };
  const handle = createService({ ...tools, fetchPayment: (id) => zcash.fetchPayment(id) });
  service = await startServer(port + 100, handle, zcash);
  return { url, usdt, random, cards, accounts, reader, wallet, stop, boxes, zcash, payerWallet, otherWallets };
}

if (process.argv[1] === import.meta.filename) {
  const { url, usdt, cards } = await startLocal(18545, 5000);
  console.log(`Local test blockchain: ${url}\nTest USDT: ${usdt}\nLuckyShield: ${cards}\nPress Ctrl+C to stop.`);
}
