// Asks public servers of the Zcash TEST network for a payment. It uses normal web requests (gRPC-web), so it also works
// where our service runs. The first server is the one that NoirWallet itself uses.
const SERVERS = ['https://zcash-wallet-grpc-testnet.deltarpc.com', 'https://zcash-testnet.chainsafe.dev'];

const NOT_FOUND = Symbol('not found');

/** Reads the numbered fields of an answer. Here they are only numbers and bytes. */
function fields(bytes) {
  const found = {};
  let at = 0;
  const number = () => {
    let value = 0n;
    for (let shift = 0n; ; shift += 7n) {
      if (at >= bytes.length || shift > 63n) throw new Error('Broken answer.');
      const b = bytes[at++];
      value |= BigInt(b & 127) << shift;
      if (b < 128) return value;
    }
  };
  while (at < bytes.length) {
    const tag = Number(number());
    if ((tag & 7) === 0) found[tag >> 3] = number();
    else if ((tag & 7) === 2) {
      const size = Number(number());
      if (at + size > bytes.length) throw new Error('Broken answer.');
      found[tag >> 3] = bytes.slice(at, (at += size));
    } else throw new Error('Broken answer.');
  }
  return found;
}

async function ask(server, method, message) {
  const body = new Uint8Array(5 + message.length);
  body[4] = message.length;
  body.set(message, 5);
  const response = await fetch(`${server}/cash.z.wallet.sdk.rpc.CompactTxStreamer/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/grpc-web+proto', 'x-grpc-web': '1' },
    body,
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`The Zcash test server answered ${response.status}.`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  // First the answer, and then a part that says if it went well.
  const size = bytes.length < 5 ? 0 : new DataView(bytes.buffer).getUint32(1);
  if (bytes.length >= 5 && bytes[0] === 0 && bytes.length >= 5 + size) return fields(bytes.slice(5, 5 + size));
  if (!(Number(response.headers.get('grpc-status')) > 0) && bytes[0] !== 128) throw new Error('Broken answer.');
  return NOT_FOUND;
}

/**
 * @returns The payment and the number of blocks since it was recorded (1 is the newest block, 0 is not recorded yet), or
 * null when no server knows it. Throws when no server answers.
 */
export async function fetchPayment(id, servers = SERVERS) {
  if (!/^[0-9a-f]{64}$/.test(id)) throw new Error('This is not a transaction ID.');
  const question = Uint8Array.from([
    0x1a,
    32,
    ...id
      .match(/../g)
      .map((b) => parseInt(b, 16))
      .reverse(),
  ]);
  let answered = false;
  for (const server of servers) {
    try {
      const [payment, tip] = await Promise.all([
        ask(server, 'GetTransaction', question),
        ask(server, 'GetLatestBlock', new Uint8Array()),
      ]);
      answered = true;
      if (payment === NOT_FOUND || !payment[1]) continue;
      // A payment that waits has no block, or a number that no block can have.
      const [block, last] = [payment[2] ?? 0n, tip[1] ?? 0n];
      return { bytes: payment[1], blocks: block > 0n && block <= last ? Number(last - block) + 1 : 0 };
    } catch {
      // Another server may work.
    }
  }
  if (!answered) throw new Error('Could not reach the Zcash test network.');
  return null;
}
