import type { Address, PublicClient, WalletClient } from 'viem';
import type { hardhat } from 'viem/chains';

export type PretendWallet = { fvk: Uint8Array; receiver: Uint8Array; address: string };

export function startLocal(
  port: number,
  blockTime?: number,
): Promise<{
  url: string;
  usdt: Address;
  random: Address;
  cards: Address;
  accounts: Address[];
  reader: PublicClient;
  wallet: WalletClient<import('viem').HttpTransport, typeof hardhat>;
  stop(): void;
  /** What our service keeps. */
  boxes: Map<string, unknown>;
  zcash: {
    pay(payment: { from?: PretendWallet; receiver: Uint8Array; zatoshi: bigint; memo?: string; says?: bigint }): string;
    nextBlock(): void;
    fetchPayment(id: string): Promise<{ bytes: Uint8Array; blocks: number } | null>;
  };
  payerWallet: PretendWallet;
  otherWallets: PretendWallet[];
}>;
