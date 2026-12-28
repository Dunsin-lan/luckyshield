// Only for the project owner, on their own computer: puts the contracts on BNB testnet with a normal wallet. So no
// private key has to be typed or saved anywhere.
import {
  type Abi,
  type Address,
  type Hex,
  concat,
  encodeDeployData,
  formatEther,
  getContractAddress,
  isAddress,
  parseEther,
  zeroHash,
} from 'viem';

import { type Wallet, confirmed, connect, reader, walletOf } from './chain';

export type Build = { abi: Abi; bytecode: Hex };
export type Parts = { randomNumbers: Address; service: Address; payer: Address; payerKey: Hex };

/** Chainlink's own contract for random numbers on BNB testnet. */
export const CHAINLINK: Address = '0x471506e6ADED0b9811D05B8cAc8Db25eE839Ac94';
/**
 * The usual contract for making other contracts, at the same address on almost every network. NoirWallet refuses
 * transactions without a receiver, so it cannot make a contract by itself. https://github.com/Arachnid/deterministic-deployment-proxy
 */
export const DEPLOYER: Address = '0x4e59b44847b379578588920cA78FbF26c0B4956C';
/** Enough for about 40 joins at the usual fee. Anyone can send more later. */
export const FOR_SERVICE = parseEther('0.001');
/** All three steps, with room for a higher fee. */
export const NEEDED = parseEther('0.002');

export async function deployAll(
  wallet: Wallet,
  builds: { usdt: Build; cards: Build },
  { randomNumbers, service, payer, payerKey }: Parts,
  say: (step: string) => void,
) {
  if (!isAddress(service)) throw new Error('The address of the service is not right.');
  const account = await connect(wallet);
  // Without this, a poor wallet pays for the contracts and then fails at the last step.
  const balance = await reader.getBalance({ address: account });
  if (balance < NEEDED) {
    throw new Error(
      `This wallet has ${formatEther(balance)} test BNB. It needs at least ${formatEther(NEEDED)}. Nothing was sent.`,
    );
  }
  const client = walletOf(wallet, account);
  const make = async (build: Build, args: unknown[]) => {
    const code = encodeDeployData({ ...build, args });
    // The address follows from the code and the values in it. So a second try finds what the first one made.
    const address = getContractAddress({ opcode: 'CREATE2', from: DEPLOYER, salt: zeroHash, bytecode: code });
    if (await reader.getCode({ address })) return address;
    await confirmed(await client.sendTransaction({ to: DEPLOYER, data: concat([zeroHash, code]), account } as never));
    if (!(await reader.getCode({ address }))) throw new Error('BNB Chain did not make the contract.');
    return address;
  };
  say('1 of 3: confirm the test USDT in your wallet…');
  const usdt = await make(builds.usdt, []);
  say('2 of 3: confirm LuckyShield in your wallet…');
  const cards = await make(builds.cards, [usdt, randomNumbers, service, payer, payerKey]);
  say(`3 of 3: confirm ${formatEther(FOR_SERVICE)} test BNB for the fees of the service…`);
  await confirmed(await client.sendTransaction({ to: service, value: FOR_SERVICE, account } as never));
  return { cards, usdt };
}
