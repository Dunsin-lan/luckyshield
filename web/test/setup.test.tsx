import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

// A blockchain of its own, so all test files can run at the same time.
vi.hoisted(() => {
  for (const name of ['VITE_LOCAL_RPC', 'VITE_SERVICE'])
    import.meta.env[name] = (import.meta.env[name] as string).replace(/\d+$/, (port) => String(Number(port) + 5));
});

import { cardsAbi, usdtAbi } from '../src/abi';
import { payerKey, reader } from '../src/chain';
import { CHAINLINK, DEPLOYER, FOR_SERVICE, NEEDED } from '../src/setup';
import { heading, local, open, openWallet, press, rpcOf, useWorld, wait } from './world';

useWorld();

describe('the setup page of the project owner', () => {
  it('makes the contracts with a wallet, and gives the service money for fees', async () => {
    // The pretend random numbers move to the address of Chainlink.
    const code = await reader.getCode({ address: local.random });
    await rpcOf(local)('hardhat_setCode', [CHAINLINK, code]);
    // The same code as on BNB testnet.
    const deployer =
      '0x7fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffe03601600081602082378035828234f58015156039578182fd5b8082525050506014600cf3';
    await rpcOf(local)('hardhat_setCode', [DEPLOYER, deployer]);
    const saved: string[] = [];
    const real = globalThis.fetch;
    vi.stubGlobal('fetch', async (to: string, options: RequestInit) => {
      if (to !== '/setup/save') return real(to, options);
      saved.push(String(options.body));
      return new Response('');
    });
    const [payer, service] = [local.accounts[8]!, local.accounts[6]!];
    let transactions = 0;
    openWallet(local, payer, async ({ method }, next) => {
      if (method === 'eth_sendTransaction' && ++transactions === 3)
        throw Object.assign(new Error('Too slow'), { code: 4200 });
      return next();
    });
    open('/setup');
    await press('Choose the payer with Test Wallet');
    await heading(/Put the contracts/);
    fireEvent.change(screen.getByLabelText('Address of the service'), { target: { value: '0x12' } });
    await press('Start with Test Wallet');
    expect((await screen.findByRole('alert', {}, wait)).textContent).toMatch(/not right/);

    const before = await reader.getBalance({ address: service });
    fireEvent.change(screen.getByLabelText('Address of the service'), { target: { value: ` ${service} ` } });
    // A wallet with too little is stopped before it pays for anything.
    const setBalance = (value: bigint) => rpcOf(local)('hardhat_setBalance', [payer, `0x${value.toString(16)}`]);
    const rich = await reader.getBalance({ address: payer });
    const sent = () => reader.getTransactionCount({ address: payer });
    const sentBefore = await sent();
    await setBalance(NEEDED - 1n);
    await press('Start with Test Wallet');
    expect((await screen.findByRole('alert', {}, wait)).textContent).toMatch(/needs at least 0.002.*Nothing was sent/);
    expect(await sent()).toBe(sentBefore);
    await setBalance(rich);
    // The last step fails. The next try does not make the contracts again.
    await press('Start with Test Wallet');
    expect((await screen.findByText(/It didn’t work/, {}, wait)).textContent).toMatch(/\(Too slow\)/);
    expect(await sent()).toBe(sentBefore + 2);
    await press('Start with Test Wallet');
    await screen.findByText(/Finished/, {}, wait);
    const { cards, usdt } = JSON.parse(saved[0]!) as Record<string, `0x${string}`>;
    const ask = (functionName: 'USDT' | 'SERVICE' | 'PAYER' | 'PAYER_KEY' | 'RANDOM_NUMBERS') =>
      reader.readContract({ address: cards!, abi: cardsAbi, functionName }).then((value) => value.toLowerCase());
    expect(await ask('USDT')).toBe(usdt!.toLowerCase());
    expect(await ask('RANDOM_NUMBERS')).toBe(CHAINLINK.toLowerCase());
    expect(await ask('SERVICE')).toBe(service.toLowerCase());
    expect(await ask('PAYER')).toBe(payer.toLowerCase());
    expect(await ask('PAYER_KEY')).toBe(await payerKey());
    expect(await reader.readContract({ address: usdt!, abi: usdtAbi, functionName: 'symbol' })).toMatch(/USDT/);
    expect((await reader.getBalance({ address: service })) - before).toBe(FOR_SERVICE);
    expect(await sent()).toBe(sentBefore + 3);
  });
});
