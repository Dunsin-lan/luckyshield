// Our service on the internet, at Cloudflare. Our website passes the requests on (see hosting/). The two keys are secrets there: the project owner enters
// them with Cloudflare, and they are never in the code.
import { DurableObject } from 'cloudflare:workers';
import { createPublicClient, createWalletClient, fallback, http } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { bscTestnet, hardhat } from 'viem/chains';

import { fetchPayment } from '../reader/server.mjs';
import { readViewingKey } from '../reader/zcash.mjs';
import { cardsAbi } from '../web/src/abi.ts';
import deployed from '../web/src/deployed.json';
import { createSender, createService } from './service.mjs';

const URLS = ['https://bsc-testnet-dataseed.bnbchain.org', 'https://bsc-testnet-rpc.publicnode.com'];
const LONGEST_REQUEST = 10_000;

const json = (status, body) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** `LOCAL_...` is only set by our test, which has a blockchain and a Zcash network of its own. */
async function start(storage, env) {
  const local = env.LOCAL_RPC !== undefined;
  const cards = local ? env.LOCAL_CARDS : deployed?.cards;
  if (!cards) throw new Error('The contract does not exist yet.');
  if (!env.SERVICE_KEY || !env.VIEWING_KEY) throw new Error('A secret is missing.');
  const { prefix, fvk } = readViewingKey(env.VIEWING_KEY.trim());
  if (prefix !== 'uviewtest') throw new Error('This viewing key is not for the test network.');

  const chain = local ? hardhat : bscTestnet;
  const transport = local ? http(env.LOCAL_RPC) : fallback(URLS.map((url) => http(url)));
  const reader = createPublicClient({ chain, transport });
  const account = privateKeyToAccount(env.SERVICE_KEY.trim());
  const service = await reader.readContract({ address: cards, abi: cardsAbi, functionName: 'SERVICE' });
  if (service !== account.address) throw new Error('This is not the key of the service in the contract.');

  const client = createWalletClient({ chain, transport, account });
  return createService({
    reader,
    cards,
    fvk,
    send: createSender({ client, reader }),
    store: { get: (name) => storage.get(name), put: (name, value) => storage.put(name, value) },
    fetchPayment: (id) => fetchPayment(id, local ? [env.LOCAL_ZCASH] : undefined),
  });
}

/** There is only one of these, so all transactions leave one after the other. It also keeps the locked addresses. */
export class Service extends DurableObject {
  #handle;
  async fetch(request) {
    try {
      this.#handle ??= start(this.ctx.storage, this.env);
      const handle = await this.#handle;
      const [status, body] = await handle(request.method, new URL(request.url).pathname, await request.text());
      return json(status, body);
    } catch (error) {
      // The next request tries again. The reason never holds a key.
      this.#handle = undefined;
      console.error('The service is not ready:', error instanceof Error ? error.message.slice(0, 200) : '');
      return json(503, { error: 'NotReady' });
    }
  }
}

export default {
  fetch(request, env) {
    if (Number(request.headers.get('content-length') ?? 0) > LONGEST_REQUEST) return json(413, {});
    return env.SERVICE.get(env.SERVICE.idFromName('one')).fetch(request);
  },
};
