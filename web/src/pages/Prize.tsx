import { type ReactNode, useEffect, useRef, useState } from 'react';

import { type Claim, NO_PAYMENT, claimOf } from '../chain';
import { ClaimProblem, claimPrize, isGoodBnbAddress, sendBoxAgain, sentFor, takeUsdt } from '../claim';
import { CheckLine, Screen } from '../parts';
import type { PhoneCard } from '../phone';
import { showUsdt } from '../plan';
import { PAY_TIME, showNumber, showTime } from '../words';
import { readZecAddress, showZec, zatoshiFor } from '../zec';

const EVERY = 3000;
const nowInSeconds = () => Date.now() / 1000;

/** The claim of a prize as BNB Chain knows it. It looks again every few seconds until the prize is paid. */
function useClaim({ id, number }: PhoneCard) {
  const [claim, setClaim] = useState<Claim | null>(null);
  useEffect(() => {
    let left = false;
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      const found = document.hidden ? null : await claimOf(BigInt(id), number).catch(() => null);
      if (left) return;
      if (found) setClaim(found);
      if (!found?.settled) timer = setTimeout(() => void load(), EVERY);
    };
    void load();
    return () => {
      left = true;
      clearTimeout(timer);
    };
  }, [id, number]);
  return [claim, setClaim] as const;
}

const RAYS = Array.from({ length: 14 }, (_, i) => {
  const at = (turn: number) => `${171 + 400 * Math.cos(turn)} ${130 + 400 * Math.sin(turn)}`;
  return `M171 130L${at((i * Math.PI) / 7)}L${at(((i + 0.5) * Math.PI) / 7)}Z`;
}).join('');

/** `backup` is only shown while the winner still needs the card. */
type Props = { card: PhoneCard; prize: bigint; until: number; backup: ReactNode; children: ReactNode };

/** What a winner sees: the prize, the question where to send it, and what happens until it is paid. */
export function Prize({ card, prize, until, backup, children }: Props) {
  const [claim, setClaim] = useClaim(card);
  const [asking, setAsking] = useState(false);
  if (claim && claim.claimedAt !== 0) {
    return claim.settled ? (
      <Paid claim={claim} card={card}>
        {children}
      </Paid>
    ) : (
      <Waiting claim={claim} card={card} changed={setClaim}>
        {backup}
        {children}
      </Waiting>
    );
  }
  if (asking) return <AskAddress card={card} prize={prize} claimed={setClaim} back={() => setAsking(false)} />;
  return (
    <Screen look="won">
      <h1>You won!</h1>
      <div className="panel" role="status">
        <svg className="rays" viewBox="0 0 342 260" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
          <path d={RAYS} />
        </svg>
        <span className="amount">{showUsdt(prize)}</span>
        <h2>test USDT</h2>
        <strong>You get it as {showZec(zatoshiFor(prize))} test ZEC</strong>
      </div>
      {nowInSeconds() < until ? (
        <>
          <button type="button" className="button dark" disabled={!claim} onClick={() => setAsking(true)}>
            Claim my prize
          </button>
          <p>Your prize is locked, and waits for you until {showTime(until)}.</p>
          {backup}
        </>
      ) : (
        <p>The time to claim ended on {showTime(until)}.</p>
      )}
      {children}
    </Screen>
  );
}

type AskProps = { card: PhoneCard; prize: bigint; claimed: (claim: Claim) => void; back: () => void };

function AskAddress({ card, prize, claimed, back }: AskProps) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const read = readZecAddress(text);
  const good = !('problem' in read);

  async function send() {
    if (!good) return setProblem(read.problem);
    setBusy(true);
    setProblem('');
    try {
      claimed(await claimPrize(card, prize, read));
    } catch (error) {
      setProblem(error instanceof ClaimProblem ? error.message : 'We can’t reach BNB Chain now. Try again.');
      setBusy(false);
    }
  }

  return (
    <Screen look="paper">
      <h1>Where should we send it?</h1>
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
      >
        <label>
          Your private ZEC address
          <textarea
            rows={4}
            value={text}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            disabled={busy}
            onChange={(event) => {
              setText(event.target.value);
              setProblem('');
            }}
          />
        </label>
        {text.trim() !== '' && (
          <ul className="checks">
            <CheckLine ok={good}>{good ? 'Private test address' : read.problem}</CheckLine>
          </ul>
        )}
        <details>
          <summary>I don’t have a ZEC wallet yet</summary>
          <p>
            Install <a href="https://www.zknoir.com/">NoirWallet</a> in Chrome on a computer. Switch on Testnet Mode in
            its Developer Settings, and copy the private address. Your prize waits for you.
          </p>
        </details>
        <div className="receive">
          <strong>You receive</strong>
          <span className="win">{showZec(zatoshiFor(prize))} test ZEC</span>
          <p className="note">
            For {showUsdt(prize)} test USDT, at the fixed test rate. The price of ZEC goes up and down.
          </p>
        </div>
        <button type="submit" className="button red" disabled={busy}>
          {busy ? 'Sending. This takes a few seconds…' : 'Send it here'}
        </button>
        {problem && (good || text.trim() === '') && (
          <p role="alert" className="problem">
            {problem}
          </p>
        )}
      </form>
      <button type="button" className="text" disabled={busy} onClick={back}>
        Back
      </button>
      <p className="note">
        You can’t change the address afterwards. Only the payer can read it. We never ask for the secret words of your
        wallet.
      </p>
    </Screen>
  );
}

const Step = ({ done, children }: { done: boolean; children: ReactNode }) => (
  <li className={done ? 'done' : ''}>
    <svg viewBox="0 0 24 24" role="img" aria-label={done ? 'Done' : 'Not yet'}>
      <circle cx="12" cy="12" r="10.5" />
      {done && <path d="M7 12.5L10.6 16L17 8.5" />}
    </svg>
    <span>{children}</span>
  </li>
);

const Address = ({ claim }: { claim: Claim }) => {
  const sent = sentFor(claim);
  return sent ? (
    <p className="note">
      To your address <span className="address">{sent.address.slice(0, 14)}</span>…
      <span className="address">{sent.address.slice(-8)}</span>
    </p>
  ) : null;
};

type ClaimProps = { claim: Claim; card: PhoneCard; children: ReactNode };

function Waiting({ claim, card, changed, children }: ClaimProps & { changed: (claim: Claim) => void }) {
  const again = useRef(false);
  useEffect(() => {
    // Once for each visit. Our service keeps the locked address, and without it the payer can't pay.
    const sent = again.current ? undefined : sentFor(claim);
    again.current = true;
    if (sent) sendBoxAgain(sent);
  }, [claim]);
  const payUntil = claim.claimedAt + PAY_TIME;
  const late = nowInSeconds() >= payUntil;
  return (
    <Screen look="paid">
      <h1>{late ? 'The payer didn’t pay' : 'Your ZEC is on its way'}</h1>
      <ol className="progress" role="status">
        <Step done>
          <strong>You claimed {showZec(claim.zatoshi)} test ZEC</strong>
          <small>{showTime(claim.claimedAt)}</small>
        </Step>
        <Step done={false}>
          <strong>The payer sends it</strong>
          <small>{late ? 'This didn’t happen in time.' : 'A person does this, so it can take a while.'}</small>
        </Step>
      </ol>
      <Address claim={claim} />
      {late ? (
        <TakeUsdt claim={claim} card={card} changed={changed} />
      ) : (
        <p>
          If the payer hasn’t paid by {showTime(payUntil)}, a button appears here. With it you can take the{' '}
          {showUsdt(claim.amount)} test USDT on BNB Chain instead.
        </p>
      )}
      {children}
    </Screen>
  );
}

function TakeUsdt({ claim, card, changed }: { claim: Claim; card: PhoneCard; changed: (claim: Claim) => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  async function take() {
    const to = text.trim();
    if (!isGoodBnbAddress(to))
      return setProblem('This isn’t a BNB Chain address. It starts with 0x and has 42 characters.');
    setBusy(true);
    setProblem('');
    try {
      changed(await takeUsdt(card, to));
    } catch (error) {
      setProblem(error instanceof ClaimProblem ? error.message : 'We can’t reach BNB Chain now. Try again.');
      setBusy(false);
    }
  }
  return (
    <form
      className="stack"
      onSubmit={(event) => {
        event.preventDefault();
        void take();
      }}
    >
      <p>
        You can take {showUsdt(claim.amount)} test USDT on BNB Chain now. This payment is public: everyone can see the
        address and the amount.
      </p>
      <label>
        Your BNB Chain address
        <input
          type="text"
          value={text}
          autoComplete="off"
          spellCheck={false}
          disabled={busy}
          onChange={(event) => setText(event.target.value)}
        />
      </label>
      <button type="submit" className="button red" disabled={busy}>
        {busy ? 'Sending. This takes a few seconds…' : `Take ${showUsdt(claim.amount)} test USDT`}
      </button>
      {problem && (
        <p role="alert" className="problem">
          {problem}
        </p>
      )}
    </form>
  );
}

function Paid({ claim, card, children }: ClaimProps) {
  if (claim.zecTransaction === NO_PAYMENT) {
    return (
      <Screen look="paid">
        <h1>You took the USDT</h1>
        <p role="status">{showUsdt(claim.amount)} test USDT is at the BNB Chain address that you chose.</p>
        {children}
      </Screen>
    );
  }
  return (
    <Screen look="paid">
      <h1>Your prize is paid</h1>
      <p role="status">
        {showZec(claim.zatoshi)} test ZEC is in your wallet. The public page shows card {showNumber(card.number)} and
        the amount, but not your address.
      </p>
      <ol className="progress">
        <Step done>
          <strong>You claimed</strong>
          <small>{showTime(claim.claimedAt)}</small>
        </Step>
        <Step done>
          <strong>The payer sent the ZEC</strong>
        </Step>
        <Step done>
          <strong>We saw the payment</strong>
        </Step>
      </ol>
      <Address claim={claim} />
      {children}
    </Screen>
  );
}
