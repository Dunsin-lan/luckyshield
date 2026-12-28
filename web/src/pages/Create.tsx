import { type ReactNode, useEffect, useRef, useState } from 'react';
import type { Address } from 'viem';

import {
  type Wallet,
  allowPrizes,
  connect,
  contracts,
  explain,
  isSurelyNotLocked,
  lockPrizes,
  takeTestUsdt,
  usdtOf,
  watchWallets,
} from '../chain';
import { newCodes } from '../codes';
import { type Deck, forgetDeck, saveDeck } from '../decks';
import { CheckLine, Link } from '../parts';
import { type Form, MAX_NAME, MAX_PRIZES, newForm, readForm, showUsdt } from '../plan';
import { go } from '../route';

const nowInSeconds = () => Math.floor(Date.now() / 1000);

type Host = { wallet: Wallet; account: Address; usdt: bigint };

export function CreatePage() {
  const [form, setForm] = useState<Form>(() => newForm(nowInSeconds()));
  const [wallets, setWallets] = useState<Wallet[]>([]);
  const [host, setHost] = useState<Host | null>(null);
  const [busy, setBusy] = useState('');
  const [problem, setProblem] = useState('');
  /** The wallet may have sent it, but we don't know the answer. Locking again could then lock twice. */
  const [unsure, setUnsure] = useState(false);
  const nextId = useRef(100);
  useEffect(() => watchWallets(setWallets), []);

  const { checks, plan, total, prizeCount, cards, sums } = readForm(form, nowInSeconds());
  const change = (changes: Partial<Form>) => setForm((old) => ({ ...old, ...changes }));
  const changePrize = (id: number, changes: Partial<Form['prizes'][number]>) =>
    change({ prizes: form.prizes.map((prize) => (prize.id === id ? { ...prize, ...changes } : prize)) });

  async function run(text: string, action: () => Promise<void>) {
    setBusy(text);
    setProblem('');
    try {
      await action();
    } catch (error) {
      setProblem(explain(error));
    }
    setBusy('');
  }

  const start = (wallet: Wallet) =>
    run('Look at your wallet…', async () => {
      const account = await connect(wallet);
      setHost({ wallet, account, usdt: await usdtOf(account) });
    });

  const getUsdt = ({ wallet, account }: Host) =>
    run('Getting test USDT. Confirm it in your wallet…', async () => {
      await takeTestUsdt(wallet, account);
      setHost({ wallet, account, usdt: await usdtOf(account) });
    });

  const lock = ({ wallet, account }: Host) =>
    run('Step 1 of 2: allow the prize money in your wallet…', async () => {
      if (!plan || !contracts) return;
      await allowPrizes(wallet, account, plan.total);
      // The codes are saved before the money is locked. A giveaway without its codes would be worthless.
      const deck: Deck = {
        contract: contracts.cards,
        host: account,
        name: plan.name,
        codes: newCodes(plan.cards),
        best: showUsdt(plan.prizes[0]!.amount),
        until: plan.until,
      };
      try {
        saveDeck(deck);
      } catch {
        throw new Error('This browser can’t save your cards, so we didn’t lock anything. Allow storage and try again.');
      }
      let asked = false;
      try {
        const id = await lockPrizes(wallet, account, plan, deck.codes, () => {
          asked = true;
          setBusy('Step 2 of 2: lock the prizes in your wallet…');
        });
        saveDeck({ ...deck, id });
        go(`/cards/${id}`);
      } catch (error) {
        if (asked && !isSurelyNotLocked(error)) setUnsure(true);
        else forgetDeck(deck);
        throw error;
      }
    });

  const enough = host !== null && host.usdt >= total;
  let next: ReactNode;
  if (!contracts) next = <p className="note">The contract isn’t on BNB testnet yet. You can already try the form.</p>;
  else if (unsure)
    next = (
      <Link to="/cards" className="button red">
        Look at Cards I made
      </Link>
    );
  else if (busy) {
    next = (
      <button type="button" className="button red" disabled>
        {busy}
      </button>
    );
  } else if (!host && wallets.length === 0) {
    next = (
      <p className="note">
        To lock prizes you need a wallet.{' '}
        <a href="https://chromewebstore.google.com/detail/noir-wallet/mfoghjbpfanobmnoemoepenjjcmfpmdn">
          Install NoirWallet
        </a>
        , then open this page again.
      </p>
    );
  } else if (!host) {
    next = wallets.map((wallet) => (
      <button key={wallet.name} type="button" className="button dark" onClick={() => void start(wallet)}>
        Connect {wallet.name}
      </button>
    ));
  } else if (!enough) {
    next = (
      <button type="button" className="button dark" onClick={() => void getUsdt(host)}>
        Get 1,000 free test USDT
      </button>
    );
  } else {
    next = (
      <button type="button" className="button red" disabled={!plan} onClick={() => void lock(host)}>
        Lock {showUsdt(total)} test USDT
      </button>
    );
  }

  return (
    <>
      <section className="hero wide small">
        <h1>Create a giveaway</h1>
        <p className="lead">Lock the prizes first. Then you get the cards to print.</p>
      </section>
      <div className="wide create">
        <fieldset className="stack parts" disabled={busy !== '' || unsure}>
          <section className="stack">
            <h2>The cards</h2>
            <div className="fields">
              <label>
                Name of the giveaway
                <small>Shown on every card</small>
                <input
                  type="text"
                  value={form.name}
                  maxLength={MAX_NAME}
                  onChange={(event) => change({ name: event.target.value })}
                />
              </label>
              <label>
                Number of cards
                <small>500 at most</small>
                <input
                  type="text"
                  inputMode="numeric"
                  value={form.cards}
                  onChange={(event) => change({ cards: event.target.value })}
                />
              </label>
            </div>
          </section>

          <section className="stack">
            <h2>The prizes</h2>
            {form.prizes.map((prize, index) => (
              <div className="prize" key={prize.id}>
                <label>
                  Prize in test USDT
                  <input
                    type="text"
                    inputMode="decimal"
                    value={prize.amount}
                    onChange={(event) => changePrize(prize.id, { amount: event.target.value })}
                  />
                </label>
                <label>
                  How many
                  <input
                    type="text"
                    inputMode="numeric"
                    value={prize.count}
                    onChange={(event) => changePrize(prize.id, { count: event.target.value })}
                  />
                </label>
                <span className="sum">{sums[index] ? `${showUsdt(sums[index])} USDT` : 'Fill in both'}</span>
                <button
                  type="button"
                  className="remove"
                  aria-label={`Remove prize ${index + 1}`}
                  onClick={() => change({ prizes: form.prizes.filter(({ id }) => id !== prize.id) })}
                >
                  <svg viewBox="0 0 20 20" aria-hidden="true">
                    <path d="M4 4L16 16M16 4L4 16" />
                  </svg>
                </button>
              </div>
            ))}
            {form.prizes.length < MAX_PRIZES && (
              <button
                type="button"
                className="button line"
                onClick={() => change({ prizes: [...form.prizes, { id: nextId.current++, amount: '', count: '1' }] })}
              >
                Add a prize
              </button>
            )}
          </section>

          <section className="stack">
            <h2>The dates</h2>
            <div className="fields">
              <label>
                Joining starts
                <small>Tell your guests this time</small>
                <input
                  type="datetime-local"
                  value={form.from}
                  onChange={(event) => change({ from: event.target.value })}
                />
              </label>
              <label>
                Joining ends
                <small>You can open the draw earlier</small>
                <input
                  type="datetime-local"
                  value={form.until}
                  onChange={(event) => change({ until: event.target.value })}
                />
              </label>
            </div>
          </section>
        </fieldset>

        <aside className="summary stack" aria-label="Summary">
          <div>
            <strong>You lock</strong>
            <p className="big">{showUsdt(total)} USDT</p>
            <p className="soft">
              {prizeCount} prizes for {cards} cards
            </p>
          </div>
          <ul className="checks">
            {checks.map(({ ok, text }) => (
              <CheckLine key={text} ok={ok}>
                {text}
              </CheckLine>
            ))}
            {host && (
              <CheckLine ok={enough}>
                Your wallet has {showUsdt(host.usdt)} test USDT{enough ? '' : '. That is not enough'}
              </CheckLine>
            )}
          </ul>
          {next}
          {contracts && !unsure && (
            <p className="note">
              Your wallet also needs a little test BNB for the fees.{' '}
              <a href="https://www.bnbchain.org/en/testnet-faucet">Get some from BNB Chain</a>. It has no real value.
            </p>
          )}
          {problem && (
            <p role="alert" className="problem">
              {problem}
              {unsure && ' Your cards are saved. Cards I made shows if the prizes were locked.'}
            </p>
          )}
          <p className="note">
            After this, nobody can change the prizes or the cards. What nobody wins or claims comes back to you.
          </p>
        </aside>
      </div>
    </>
  );
}
