import { useEffect, useState } from 'react';
import { BaseError, formatEther } from 'viem';

import cardsBuild from '../../../artifacts/contracts/LuckyShield.sol/LuckyShield.json';
import usdtBuild from '../../../artifacts/contracts/TestUSDT.sol/TestUSDT.json';
import { type Wallet, explain, watchWallets } from '../chain';
import { preparePayer } from '../payer';
import { type Build, CHAINLINK, NEEDED, deployAll } from '../setup';

const builds = { usdt: usdtBuild as Build, cards: cardsBuild as Build };

/** Only on the computer of the project owner. The website on the internet does not have this page. */
export function SetupPage() {
  const [wallets, setWallets] = useState<Wallet[]>([]);
  const [payer, setPayer] = useState<Awaited<ReturnType<typeof preparePayer>> | null>(null);
  const [service, setService] = useState('');
  const [busy, setBusy] = useState('');
  const [problem, setProblem] = useState('');
  const [done, setDone] = useState<{ cards: string; usdt: string } | null>(null);
  useEffect(() => watchWallets(setWallets), []);

  async function run(first: string, work: () => Promise<void>) {
    setBusy(first);
    setProblem('');
    try {
      await work();
    } catch (error) {
      // The owner of the project also wants to know what the wallet itself said.
      const details = error instanceof BaseError && error.details ? ` (${error.details})` : '';
      setProblem(explain(error, 'Start this step again.') + details);
    }
    setBusy('');
  }
  const prepare = (wallet: Wallet) =>
    run('Sign the same text twice in your wallet…', async () => setPayer(await preparePayer(wallet)));
  const deploy = (wallet: Wallet) =>
    run('Look at your wallet…', async () => {
      const parts = {
        randomNumbers: CHAINLINK,
        service: service.trim() as `0x${string}`,
        payer: payer!.account,
        payerKey: payer!.publicKey,
      };
      const made = await deployAll(wallet, builds, parts, setBusy);
      setDone(made);
      const saved = await fetch('/setup/save', { method: 'POST', body: JSON.stringify(made) });
      if (!saved.ok) throw new Error('It worked, but the addresses were not saved. Copy them from this page.');
    });

  const buttons = (text: string, press: (wallet: Wallet) => void) =>
    !wallets.length ? (
      <p>No wallet found. Open this page in the browser that has your wallet.</p>
    ) : (
      wallets.map((wallet) => (
        <button key={wallet.name} type="button" className="button dark" onClick={() => press(wallet)}>
          {text} with {wallet.name}
        </button>
      ))
    );

  return (
    <section className="wide space stack">
      <h1>Set up LuckyShield</h1>
      {done ? (
        <dl className="values" role="status">
          <dt>Finished. The contract</dt>
          <dd>{done.cards}</dd>
          <dt>Test USDT</dt>
          <dd>{done.usdt}</dd>
        </dl>
      ) : busy ? (
        <p role="status">{busy}</p>
      ) : !payer ? (
        <>
          <h2>1. Who pays the ZEC?</h2>
          <p>Use NoirWallet in Testnet Mode, with the account that will send the ZEC and get the USDT.</p>
          {buttons('Choose the payer', (wallet) => void prepare(wallet))}
        </>
      ) : (
        <>
          <h2>2. Put the contracts on BNB testnet</h2>
          <p>The payer is {payer.account}.</p>
          <label>
            Address of the service
            <input type="text" value={service} onChange={(event) => setService(event.target.value)} />
          </label>
          <p>Use a wallet with at least {formatEther(NEEDED)} test BNB. It asks you three times.</p>
          {buttons('Start', (wallet) => void deploy(wallet))}
        </>
      )}
      {problem && (
        <p role="alert" className="problem">
          {problem}
        </p>
      )}
    </section>
  );
}
