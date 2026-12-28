// Our service. Guests have no wallet, so it sends their messages to BNB Chain and pays the fee. It cannot change any of
// them: a key of the guest signed each one, and the contract checks that. It also looks for the private ZEC payments.
import { BaseError, ContractFunctionRevertedError, bytesToHex, hexToBytes, isAddress } from 'viem';

import { incomingKeys, isOwnAddress, openSent, outgoingKeys, readPayment } from '../reader/zcash.mjs';
import { cardsAbi } from '../web/src/abi.ts';
import { BOX_SIZE, fingerprintOf, sealOf } from '../web/src/box.ts';
import { memoOf, zatoshiFor } from '../web/src/zec.ts';

/**
 * The most that a join may cost. We don't estimate it for each join: every eighth one needs more, so with many guests at
 * the same moment an estimate is sometimes too low, and that join would fail. What is not used is not paid.
 */
export const JOIN_GAS = 220_000n;
/** So many blocks must hold a ZEC payment before it counts. A new block comes about every 75 seconds. */
export const ZEC_BLOCKS = 2;
const LONGEST_REQUEST = 6000;

// --- What a request must look like ---

const matches = (rule) => (value) => typeof value === 'string' && rule.test(value);
const hex = (size) => matches(new RegExp(`^0x[0-9a-f]{${size * 2}}$`, 'i'));
const isId = matches(/^[1-9]\d{0,17}$/);
const isNumber = (value) => Number.isInteger(value) && value >= 1 && value <= 500;
const isBnbAddress = (value) => typeof value === 'string' && isAddress(value);
const isSignature = hex(65);

const FORMS = {
  '/api/join': { id: isId, phone: isBnbAddress, signature: isSignature },
  '/api/claim': { id: isId, number: isNumber, seal: hex(32), box: hex(BOX_SIZE), signature: isSignature },
  '/api/take': { id: isId, number: isNumber, to: isBnbAddress, signature: isSignature },
  '/api/boxes': { hashes: (list) => Array.isArray(list) && list.length <= 50 && list.every(hex(32)) },
  '/api/payer': { receiver: hex(43) },
  '/api/paid': {
    id: isId,
    number: isNumber,
    seal: hex(32),
    box: hex(BOX_SIZE),
    salt: hex(32),
    receiver: hex(43),
    transaction: matches(/^[0-9a-f]{64}$/),
  },
};

function read(path, text) {
  try {
    const body = JSON.parse(text);
    const good = Object.entries(FORMS[path]).every(([name, isGood]) => isGood(body[name]));
    return good ? body : null;
  } catch {
    return null;
  }
}

const refused = (error) => [409, { error }];
const NO_ANSWER = [503, { error: 'NoAnswer' }];

/**
 * @param tools `reader` reads BNB Chain and `cards` is the contract. `send` signs and sends a call. `store` keeps the
 * locked boxes. `fetchPayment` asks the Zcash network, and `fvk` is the viewing key of the payer's test wallet.
 * @returns A function that takes a request, and gives the HTTP status and the answer.
 */
export function createService({ reader, cards, send, store, fetchPayment, fvk }) {
  const at = { address: cards, abi: cardsAbi };
  const claimOf = (id, number) => reader.readContract({ ...at, functionName: 'claimOf', args: [BigInt(id), number] });
  const known = {};
  /** Made when they are needed, because the second one takes a moment. */
  const sentKey = () => (known.sent ??= outgoingKeys(fvk)[0]);
  const ownKey = () => (known.own ??= incomingKeys(fvk)[0]);

  /** Tries a call without sending it first, so a wrong request never costs a fee. */
  async function relay(call, gas, prepare = async () => {}) {
    try {
      await reader.simulateContract(call);
      // Some room, because a prize that somebody else claims in the same moment can make it a little more expensive.
      gas ??= ((await reader.estimateContractGas(call)) * 3n) / 2n;
    } catch (error) {
      const reason = error instanceof BaseError && error.walk((e) => e instanceof ContractFunctionRevertedError);
      return reason ? refused(reason.data?.errorName ?? 'Refused') : NO_ANSWER;
    }
    await prepare();
    return [200, { transaction: await send({ ...call, gas }) }];
  }

  const actions = {
    '/api/join': ({ id, phone, signature }) =>
      relay({ ...at, functionName: 'join', args: [BigInt(id), phone, signature] }, JOIN_GAS),

    async '/api/claim'({ id, number, seal, box, signature }) {
      const addressHash = fingerprintOf(seal, box);
      // Kept by its fingerprint, so another box can never take its place.
      const keep = () => store.put(`box:${addressHash}`, { box, seal });
      const claim = await claimOf(id, number);
      if (claim.claimedAt !== 0) {
        // The same claim again: the phone is not sure that we have the box.
        if (claim.addressHash !== addressHash) return refused('AlreadyClaimed');
        await keep();
        return [200, {}];
      }
      const amount = await reader.readContract({ ...at, functionName: 'prizeOf', args: [BigInt(id), number] });
      if (amount === 0n) return refused('NoPrize');
      const args = [BigInt(id), number, zatoshiFor(amount), addressHash, signature];
      return relay({ ...at, functionName: 'claim', args }, undefined, keep);
    },

    '/api/take': ({ id, number, to, signature }) =>
      relay({ ...at, functionName: 'takeUsdt', args: [BigInt(id), number, to, signature] }),

    /** The boxes are locked, so everyone may see them. */
    async '/api/boxes'({ hashes }) {
      const boxes = hashes.map(async (hash) => {
        const [found, sent] = await Promise.all([store.get(`box:${hash}`), store.get(`sent:${hash}`)]);
        return found ? [[hash, { ...found, sent: sent ?? null }]] : [];
      });
      return [200, { boxes: Object.fromEntries((await Promise.all(boxes)).flat()) }];
    },

    /** The payer asks this before the first payment. We could not see a payment from another account. */
    '/api/payer': ({ receiver }) => [200, { known: isOwnAddress(ownKey(), hexToBytes(receiver)) }],

    async '/api/paid'({ id, number, seal, box, salt, receiver, transaction }) {
      const claim = await claimOf(id, number);
      const payment = `0x${transaction}`;
      if (claim.claimedAt === 0) return refused('NotClaimed');
      // Only the payer and the winner know the address and the secret number.
      if (sealOf(hexToBytes(salt), hexToBytes(receiver)) !== seal) return refused('WrongAddress');
      if (fingerprintOf(seal, box) !== claim.addressHash) return refused('WrongAddress');
      if (claim.settled) return claim.zecTransaction === payment ? [200, {}] : refused('AlreadySettled');
      if (await reader.readContract({ ...at, functionName: 'isUsed', args: [payment] }))
        return refused('PaymentAlreadyUsed');

      const found = await fetchPayment(transaction);
      const remember = () => store.put(`sent:${claim.addressHash}`, transaction);
      if (!found || found.blocks < ZEC_BLOCKS) {
        await remember();
        return [202, { blocks: found ? found.blocks : null }];
      }
      const memo = memoOf(cards, id, number);
      const isIt = (sent) =>
        sent !== null &&
        bytesToHex(sent.receiver) === receiver.toLowerCase() &&
        sent.zatoshi === claim.zatoshi &&
        sent.memo === memo;
      if (!readPayment(found.bytes).actions.some((action) => isIt(openSent(sentKey(), action))))
        return refused('WrongPayment');
      await remember();
      const account = await reader.readContract({ ...at, functionName: 'SERVICE' });
      return relay({ ...at, functionName: 'confirmPaid', args: [BigInt(id), number, payment], account });
    },
  };

  /** The same request can come twice at the same moment. Then both get the one answer. */
  const running = new Map();
  return async function handle(method, path, text) {
    if (method !== 'POST' || !Object.hasOwn(actions, path)) return [404, {}];
    if (text.length > LONGEST_REQUEST) return [413, {}];
    const body = read(path, text);
    if (!body) return [400, { error: 'WrongRequest' }];
    const name = `${path} ${text}`;
    if (!running.has(name))
      running.set(
        name,
        Promise.resolve()
          .then(() => actions[path](body))
          .catch((error) => {
            const reason = error instanceof BaseError && error.walk((e) => e instanceof ContractFunctionRevertedError);
            return reason ? refused(reason.data?.errorName ?? 'Refused') : NO_ANSWER;
          })
          .finally(() => running.delete(name)),
      );
    return running.get(name);
  };
}

/**
 * Sends one transaction after the other from one account, so two never get the same number.
 * @param client A viem wallet client with the account of the service.
 */
export function createSender({ client, reader }) {
  const address = client.account.address;
  let last = Promise.resolve();
  let next = 0;
  let lastAt = 0;
  async function sendNow(call) {
    const waiting = await reader.getTransactionCount({ address, blockTag: 'pending' });
    // Just after sending, a server can still give the old number. After a minute, we believe it again.
    const nonce = Date.now() - lastAt < 60_000 ? Math.max(waiting, next) : waiting;
    const hash = await client.writeContract({ ...call, account: client.account, nonce });
    [next, lastAt] = [nonce + 1, Date.now()];
    return hash;
  }
  const tryTwice = (call) =>
    sendNow(call).catch(async () => {
      // Perhaps our own count was wrong, so the second time only the number of the server counts.
      next = 0;
      await new Promise((done) => setTimeout(done, 500));
      return sendNow(call);
    });
  return (call) => {
    const mine = last.then(() => tryTwice(call));
    last = mine.catch(() => {});
    return mine;
  };
}
