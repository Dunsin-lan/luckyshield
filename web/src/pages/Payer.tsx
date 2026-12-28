import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';

import { type Wallet, contracts, explain, isLocal, watchWallets } from '../chain';
import {
  PayProblem,
  type Payer,
  type Waiting,
  loadPrizes,
  noteTransaction,
  openAsPayer,
  payPrize,
  preparePayer,
  readyToPay,
  remember,
  reportPayment,
} from '../payer';
import { showUsdt } from '../plan';
import { PAY_TIME, showNumber, showTime } from '../words';
import { showZec } from '../zec';

const EVERY = 10_000;
/** How long "Pay all" waits before it looks again if NoirWallet is ready. */
const PAUSE = isLocal ? 1000 : EVERY;
const sleep = (time: number) => new Promise((done) => setTimeout(done, time));
type Payable = Extract<Waiting, { state: 'pay' }>;
const isPayable = (prize: Waiting): prize is Payable => prize.state === 'pay';
const textOf = (error: unknown, nothing: string) =>
  error instanceof PayProblem ? error.message : explain(error, nothing);

const Problem = ({ children }: { children: string }) =>
  children && (
    <p role="alert" className="problem">
      {children}
    </p>
  );

/** One button for each wallet in this browser. */
function WalletButtons({ text, busy, press }: { text: string; busy: boolean; press: (wallet: Wallet) => void }) {
  const [wallets, setWallets] = useState<Wallet[]>([]);
  useEffect(() => watchWallets(setWallets), []);
  if (wallets.length === 0) return <p>This needs a browser with NoirWallet.</p>;
  return wallets.map((wallet) => (
    <button key={wallet.name} type="button" className="button dark" disabled={busy} onClick={() => press(wallet)}>
      {busy ? 'Look at your wallet…' : `${text} with ${wallet.name}`}
    </button>
  ));
}

const Hero = ({ title, lead, children }: { title: string; lead: string; children?: ReactNode }) => (
  <section className="hero wide small">
    <h1>{title}</h1>
    <p className="lead">{lead}</p>
    {children && <div className="stack payer-open">{children}</div>}
  </section>
);

/** For the one who sends the ZEC. Everyone else can look at the page, but not open the addresses. */
export function PayerPage() {
  const [payer, setPayer] = useState<Payer | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  if (!contracts) return <Prepare />;
  if (payer) return <Prizes payer={payer} />;
  async function open(wallet: Wallet) {
    setBusy(true);
    setProblem('');
    try {
      setPayer(await openAsPayer(wallet));
    } catch (error) {
      setProblem(textOf(error, 'The page stays closed.'));
      setBusy(false);
    }
  }
  return (
    <Hero
      title="Pay the winners"
      lead="Only the ZEC payer can open this page. The wallet asks for a signature. It costs nothing and sends nothing."
    >
      <WalletButtons text="Open" busy={busy} press={(wallet) => void open(wallet)} />
      <Problem>{problem}</Problem>
    </Hero>
  );
}

/** Before the contract exists, the payer makes their public key here. */
function Prepare() {
  const [result, setResult] = useState<{ account: string; publicKey: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  async function prepare(wallet: Wallet) {
    setBusy(true);
    setProblem('');
    try {
      setResult(await preparePayer(wallet));
    } catch (error) {
      setProblem(textOf(error, 'Nothing was made.'));
    }
    setBusy(false);
  }
  return (
    <Hero
      title="Prepare the payer"
      lead="The contract needs two public values from the ZEC payer. The wallet asks for the same signature twice. That is a test."
    >
      {result ? (
        <dl className="values" role="status">
          <dt>Address of the payer</dt>
          <dd>{result.account}</dd>
          <dt>Public key of the payer</dt>
          <dd>{result.publicKey}</dd>
        </dl>
      ) : (
        <WalletButtons text="Prepare" busy={busy} press={(wallet) => void prepare(wallet)} />
      )}
      <Problem>{problem}</Problem>
    </Hero>
  );
}

function Prizes({ payer }: { payer: Payer }) {
  const [prizes, setPrizes] = useState<Awaited<ReturnType<typeof loadPrizes>> | null>(null);
  const [problem, setProblem] = useState('');
  const latest = useRef(0);
  const refresh = useCallback(async () => {
    // Only the answer to the newest question counts.
    const mine = ++latest.current;
    try {
      const found = await loadPrizes(payer);
      if (mine === latest.current) {
        setPrizes(found);
        setProblem('');
      }
      return found;
    } catch (error) {
      if (mine === latest.current)
        setProblem(error instanceof PayProblem ? error.message : 'We can’t reach BNB Chain now. We keep trying.');
      return null;
    }
  }, [payer]);
  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), EVERY);
    return () => {
      clearInterval(timer);
      latest.current++;
    };
  }, [refresh]);

  const waiting = prizes?.waiting ?? [];
  /** The prize that NoirWallet is asked to pay now. There is never more than one. */
  const [asked, setAsked] = useState('');
  const [problems, setProblems] = useState<Record<string, string>>({});
  async function pay(prize: Payable) {
    const name = prize.claim.addressHash;
    const say = (text: string) => setProblems((old) => ({ ...old, [name]: text }));
    setAsked(name);
    say('');
    let isSent = true;
    try {
      await payPrize(prize);
    } catch (error) {
      say(textOf(error, 'Nothing was sent.'));
      isSent = false;
    }
    await refresh();
    setAsked('');
    return isSent;
  }
  const all = usePayAll(refresh, pay);
  const sentCount = waiting.filter(({ state }) => state === 'sent').length;
  // Our service asks Zcash for each payment. With many payments, it gets a little more time.
  const every = EVERY * Math.max(1, Math.ceil(sentCount / 10));
  return (
    <>
      <Hero
        title={!prizes ? 'Loading…' : waiting.length === 1 ? '1 prize waits' : `${waiting.length} prizes wait`}
        lead="You send the ZEC with NoirWallet. When our service sees the payment, the contract sends you the USDT."
      />
      <section className="wide space stack">
        <Problem>{problem}</Problem>
        {prizes && waiting.length === 0 && <p>No winner is waiting for ZEC now. New claims appear here.</p>}
        <PayAll
          all={all}
          prizes={waiting.filter(isPayable)}
          // The one that is open in NoirWallet is not sent yet.
          left={waiting.filter((prize) => isPayable(prize) || prize.claim.addressHash === asked).length}
          locked={asked !== ''}
        />
        <ul className="to-pay">
          {waiting.map((prize) => (
            <Row
              key={prize.claim.addressHash}
              prize={prize}
              refresh={refresh}
              every={every}
              busy={asked === prize.claim.addressHash}
              locked={asked !== '' || all.running}
              problem={problems[prize.claim.addressHash] ?? ''}
              pay={pay}
            />
          ))}
        </ul>
        {prizes && prizes.paid > 0 && <p className="soft">Finished before: {prizes.paid}</p>}
      </section>
    </>
  );
}

type Look = () => Promise<Awaited<ReturnType<typeof loadPrizes>> | null>;

/** Pays every winner who has claimed, one after the other. The payer approves each payment in NoirWallet. */
function usePayAll(look: Look, pay: (prize: Payable) => Promise<boolean>) {
  const [running, setRunning] = useState(false);
  const [sent, setSent] = useState(0);
  const [text, setText] = useState('');
  const [problem, setProblem] = useState('');
  const go = useRef(false);
  useEffect(() => () => void (go.current = false), []);

  async function start() {
    go.current = true;
    setRunning(true);
    setSent(0);
    setProblem('');
    let count = 0;
    try {
      while (go.current) {
        setText('Looking for the next prize…');
        const found = await look();
        const next = found?.waiting.find(isPayable);
        // Someone can claim while this runs, so the list is new each time.
        if (found && !next) break;
        const ready = next && (await readyToPay(next));
        if (!go.current) break;
        if (ready === 'short') {
          setProblem(
            'NoirWallet doesn’t have enough test ZEC for the next prize. Add some, then press the button again.',
          );
          break;
        }
        if (!next || ready === 'wait') {
          setText(
            'Your last payment needs a few minutes, then NoirWallet can send the next one. We continue by ourselves.',
          );
          await sleep(PAUSE);
          continue;
        }
        setText(`Approve card ${showNumber(next.number)} in NoirWallet…`);
        // After any problem it stops. The payer looks first, so nobody is paid twice.
        if (!(await pay(next))) {
          setProblem('We stopped, because the last payment didn’t go through. Look at its message below.');
          break;
        }
        setSent(++count);
      }
    } catch (error) {
      setProblem(textOf(error, 'Nothing more was sent.'));
    }
    go.current = false;
    setRunning(false);
  }
  const stop = () => {
    go.current = false;
    setText('Stopping. A payment that is already open in NoirWallet can still be sent…');
  };
  return { running, sent, text, problem, start, stop };
}

type PayAllProps = { all: ReturnType<typeof usePayAll>; prizes: Payable[]; left: number; locked: boolean };

function PayAll({ all, prizes, left, locked }: PayAllProps) {
  const { running, sent, text, problem, start, stop } = all;
  const total = prizes.reduce((sum, { claim }) => sum + claim.zatoshi, 0n);
  if (!running && prizes.length < 2 && !sent && !problem) return null;
  return (
    <div className="stack pay-all">
      {running ? (
        <>
          <p role="status">
            <strong>
              {sent} of {sent + left} sent.
            </strong>{' '}
            {text}
          </p>
          <p className="note">
            Does NoirWallet say “Insufficient balance”? Then your change isn’t back yet. Wait a few minutes, and press
            Retry there.
          </p>
          <button type="button" className="button line" onClick={stop}>
            Stop
          </button>
        </>
      ) : (
        <>
          {sent > 0 && (
            <p role="status">
              <strong>{sent === 1 ? '1 payment was sent.' : `${sent} payments were sent.`}</strong> Leave this page open
              until our service has seen them.
            </p>
          )}
          {prizes.length > 1 && (
            <>
              <button type="button" className="button red" disabled={locked} onClick={() => void start()}>
                Pay all {prizes.length} winners: {showZec(total)} test ZEC
              </button>
              <p className="note">One after the other. You approve each payment in NoirWallet.</p>
            </>
          )}
        </>
      )}
      <Problem>{problem}</Problem>
    </div>
  );
}

type RowProps = {
  prize: Waiting;
  refresh: Look;
  every: number;
  busy: boolean;
  locked: boolean;
  problem: string;
  pay: (prize: Payable) => Promise<boolean>;
};

function Row({ prize, refresh, every, busy, locked, problem, pay }: RowProps) {
  const { id, number, claim } = prize;
  return (
    <li>
      <div>
        <strong className="win">{showZec(claim.zatoshi)} test ZEC</strong>
        <p>
          Giveaway {id}, card {showNumber(number)}. You get {showUsdt(claim.amount)} test USDT.
        </p>
        <p className="soft">The winner can take the USDT from {showTime(claim.claimedAt + PAY_TIME)}.</p>
      </div>
      <div className="stack">
        {(prize.state === 'pay' || busy) && (
          <button
            type="button"
            className="button red"
            disabled={locked}
            onClick={() => prize.state === 'pay' && void pay(prize)}
          >
            {busy ? 'Approve it in NoirWallet…' : `Pay ${showZec(claim.zatoshi)} test ZEC`}
          </button>
        )}
        {prize.state === 'stop' && !busy && <p className="problem">{prize.why}</p>}
        {prize.state === 'sent' && !busy && <Sent prize={prize} every={every} />}
        {prize.state === 'asked' && !busy && (
          <p>
            <strong>NoirWallet was asked, but we don’t know if it paid.</strong> Look at the activity in the wallet
            before you pay again.
          </p>
        )}
        {(prize.state === 'asked' || prize.state === 'sent') && !busy && <Repair prize={prize} refresh={refresh} />}
        <Problem>{problem}</Problem>
      </div>
    </li>
  );
}

function Sent({ prize, every }: { prize: Extract<Waiting, { state: 'sent' }>; every: number }) {
  const [text, setText] = useState('Sent. Our service looks for the payment…');
  const newest = useRef(prize);
  newest.current = prize;
  const pause = useRef(every);
  pause.current = every;
  useEffect(() => {
    let left = false;
    let timer: ReturnType<typeof setTimeout>;
    const report = async () => {
      const answer = await reportPayment(newest.current);
      if (left) return;
      setText(answer);
      timer = setTimeout(() => void report(), pause.current);
    };
    void report();
    return () => {
      left = true;
      clearTimeout(timer);
    };
  }, [prize.transaction]);
  return <p role="status">{text}</p>;
}

/** For when the page was closed, or the wallet stopped, in the middle of a payment. */
function Repair({ prize, refresh }: { prize: Waiting; refresh: Look }) {
  const [text, setText] = useState('');
  const [problem, setProblem] = useState('');
  return (
    <details open={prize.state === 'asked'}>
      <summary>Something went wrong?</summary>
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          if (noteTransaction(prize.claim, text)) void refresh();
          else setProblem('A transaction ID has 64 characters.');
        }}
      >
        <label>
          It was sent. Transaction ID from NoirWallet
          <input type="text" value={text} spellCheck={false} onChange={(event) => setText(event.target.value)} />
        </label>
        <button type="submit" className="button line">
          Look for this payment
        </button>
        <Problem>{problem}</Problem>
        <button
          type="button"
          className="text"
          onClick={() => {
            remember(prize.claim, { state: 'not' });
            void refresh();
          }}
        >
          I looked in NoirWallet, and it was not sent
        </button>
      </form>
    </details>
  );
}
