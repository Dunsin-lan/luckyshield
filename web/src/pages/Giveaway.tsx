import { type CSSProperties, memo, useEffect, useState } from 'react';

import {
  type Giveaway,
  type Wallet,
  NO_PAYMENT,
  chain,
  claimsOf,
  connect,
  contracts,
  explain,
  finish,
  lastGiveaway,
  openDraw,
  watchWallets,
} from '../chain';
import { repeatDraw } from '../draw';
import { Link } from '../parts';
import { showUsdt } from '../plan';
import { go } from '../route';
import { useGiveaway } from '../useGiveaway';
import { ASK_AGAIN_AFTER, CLAIM_TIME, DRAW_TIME, showLeft, showTime } from '../words';

const nowInSeconds = () => Date.now() / 1000;
const cardsText = (count: number) => (count === 1 ? '1 card' : `${count} cards`);

const Message = ({ title, children }: { title: string; children?: string }) => (
  <section className="hero wide">
    <h1>{title}</h1>
    {children && <p className="lead">{children}</p>}
  </section>
);

/** Opens the newest giveaway, for people who only want to see one. */
export function NewestPage() {
  const [text, setText] = useState(contracts ? 'Loading…' : 'There are no giveaways yet');
  useEffect(() => {
    if (!contracts) return;
    lastGiveaway().then(
      (last) => (last === 0n ? setText('There are no giveaways yet') : go(`/giveaway/${last}`, true)),
      () => setText('We can’t reach BNB Chain now'),
    );
  }, []);
  return <Message title={text} />;
}

/** Where the giveaway is now, in one word. */
function phaseOf({ joinFrom, joinUntil, openedAt, winners, finished, joined }: Giveaway) {
  const now = nowInSeconds();
  if (winners) return 'drawn';
  if (finished) return 'returned';
  if (openedAt !== 0) return 'opened';
  if (now < joinFrom) return 'early';
  if (now < joinUntil) return 'joining';
  return joined.length === 0 ? 'nobody' : 'closed';
}
type Phase = ReturnType<typeof phaseOf>;

function statusOf(g: Giveaway, phase: Phase) {
  const claimUntil = g.drawnAt + CLAIM_TIME;
  switch (phase) {
    case 'early':
      return `Joining starts on ${showTime(g.joinFrom)}.`;
    case 'joining':
      return `Joining is open until ${showTime(g.joinUntil)}. The host can open the draw earlier.`;
    case 'closed':
      return 'Joining is over. Now anyone can open the draw.';
    case 'opened':
      return 'Joining is over. Chainlink is making the random number that decides who wins.';
    case 'nobody':
      return 'Joining is over and nobody joined. The prizes go back to the host.';
    case 'returned':
      return 'There was no draw. The prizes went back to the host.';
    case 'drawn':
      return nowInSeconds() < claimUntil
        ? `The draw is over. Winners can claim until ${showTime(claimUntil)}.`
        : 'The draw and the time to claim are over.';
  }
}

/** Counts down by itself, so the whole page doesn't have to. */
function Countdown({ text, to }: { text: string; to: number }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <p className="countdown">
      {text} <strong>{showLeft(to - nowInSeconds())}</strong>
    </p>
  );
}

type Action = { text: string; busy: string; note: string; nothing: string; run: typeof openDraw; hostOnly: boolean };

/** What somebody with a wallet can do now. */
function actionOf(g: Giveaway, phase: Phase): Action | null {
  const now = nowInSeconds();
  const open = { text: 'Open the draw', busy: 'Confirm the draw in your wallet…', run: openDraw };
  const back = {
    text: 'Send the rest to the host',
    busy: 'Confirm it in your wallet…',
    note: 'Anyone can press this. The money only goes to the host.',
    nothing: 'Nothing was sent.',
    run: finish,
    hostOnly: false,
  };
  const nothing = 'The draw is not open.';
  if (phase === 'joining' || phase === 'early') {
    if (g.joined.length === 0) return null;
    const note = 'Only the host can press this now. It ends joining for everybody. After joining ends, anyone can.';
    return { ...open, note, nothing, hostOnly: true };
  }
  if (g.finished) return null;
  if (phase === 'nobody') return back;
  if (phase === 'drawn') return now >= g.drawnAt + CLAIM_TIME ? back : null;
  // If there is no draw for a long time, the prizes can go back.
  if (now >= g.joinUntil + DRAW_TIME) return back;
  const again = 'The number didn’t come. Ask Chainlink again.';
  if (phase === 'closed') return { ...open, note: 'Anyone with a wallet can press this.', nothing, hostOnly: false };
  return now >= g.openedAt + ASK_AGAIN_AFTER
    ? { ...open, text: 'Ask again', note: again, nothing: 'We didn’t ask again.', hostOnly: false }
    : null;
}

function ActionButton({ giveaway, action, refresh }: { giveaway: Giveaway; action: Action; refresh: () => void }) {
  const [wallets, setWallets] = useState<Wallet[]>([]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  useEffect(() => watchWallets(setWallets), []);

  async function press(wallet: Wallet) {
    setBusy(true);
    setProblem('');
    try {
      const account = await connect(wallet);
      if (action.hostOnly && account.toLowerCase() !== giveaway.host.toLowerCase())
        throw new Error('This is not the wallet of the host. Choose the account that locked the prizes.');
      await action.run(wallet, account, giveaway.id);
    } catch (error) {
      setProblem(explain(error, action.nothing));
    }
    refresh();
    setBusy(false);
  }

  return (
    <div className="stack action">
      {busy ? (
        <button type="button" className="button red" disabled>
          {action.busy}
        </button>
      ) : (
        wallets.map((wallet) => (
          <button key={wallet.name} type="button" className="button red" onClick={() => void press(wallet)}>
            {wallets.length === 1 ? action.text : `${action.text} with ${wallet.name}`}
          </button>
        ))
      )}
      <p className="note">
        {wallets.length === 0 && <strong>{action.text}: this needs a browser with a wallet. </strong>}
        {action.note}
      </p>
      {problem && (
        <p role="alert" className="problem">
          {problem}
        </p>
      )}
    </div>
  );
}

type Claims = Awaited<ReturnType<typeof claimsOf>>;

/** Who claimed and who was paid. It looks again every few seconds, until every winner has the prize. */
function useClaims({ id, winners }: Giveaway) {
  const [claims, setClaims] = useState<Claims | null>(null);
  const list = winners?.join() ?? '';
  useEffect(() => {
    if (list === '') return;
    let left = false;
    let timer: ReturnType<typeof setTimeout>;
    const numbers = list.split(',').map(Number);
    const load = async () => {
      const found = document.hidden ? null : await claimsOf({ id, winners: numbers }).catch(() => null);
      if (left) return;
      if (found) setClaims(found);
      const done = found?.length === numbers.length && found.every(({ claim }) => claim.settled);
      if (!done) timer = setTimeout(() => void load(), 10_000);
    };
    void load();
    return () => {
      left = true;
      clearTimeout(timer);
    };
  }, [id, list]);
  return claims;
}

function Prizes({ giveaway }: { giveaway: Giveaway }) {
  const { prizes, winners, wins } = giveaway;
  const claims = useClaims(giveaway);
  const [settled, given] = [
    (claims ?? []).filter(({ claim }) => claim.settled),
    (amount: bigint) => [...wins.values()].filter((prize) => prize === amount).length,
  ];
  const waiting = (claims ?? []).length - settled.length;
  const inZec = settled.filter(({ claim }) => claim.zecTransaction !== NO_PAYMENT);
  return (
    <>
      <table>
        <thead>
          <tr>
            <th>Each prize</th>
            <th>How many</th>
            {winners && <th>Paid</th>}
          </tr>
        </thead>
        <tbody>
          {prizes.map(({ amount, count }) => (
            <tr key={String(amount)}>
              <td>{showUsdt(amount)} USDT</td>
              <td>{count}</td>
              {winners && (
                <td>
                  {claims
                    ? `${settled.filter(({ claim }) => claim.amount === amount).length} of ${given(amount)}`
                    : '…'}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="soft">Paid in private ZEC. Winners have 30 days to claim.</p>
      {waiting > 0 && (
        <div className="stack">
          <p>
            <strong>{waiting === 1 ? '1 winner waits' : `${waiting} winners wait`} for the ZEC.</strong>
          </p>
          <Link to="/payer" className="button dark">
            Pay the winners
          </Link>
          <p className="note">Only the ZEC payer can do this.</p>
        </div>
      )}
      {settled.length > inZec.length && (
        <p className="soft">Taken as USDT, because the ZEC payer was late: {settled.length - inZec.length}.</p>
      )}
      {inZec.length > 0 && (
        <details>
          <summary>The numbers of the ZEC payments</summary>
          <p>Anyone can see that these payments exist. Who got them, and how much is inside, stays private.</p>
          <ul className="payments">
            {inZec.map(({ number, claim }) => (
              <li key={number}>{claim.zecTransaction.slice(2)}</li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}

/** The colours: the largest prize is red, the second yellow, all others pale. */
const lookOf = (group: number) => ['first', 'second'][group] ?? 'third';

type GridProps = { cards: number; joined: readonly number[]; winners: readonly number[] | null; counts: string };

/** All cards of the giveaway. After the draw, the winners light up from the smallest prize to the largest. */
const Grid = memo(function Grid({ cards, joined, winners, counts }: GridProps) {
  const groups = counts.split(',').flatMap((count, group) => Array<number>(Number(count)).fill(group));
  const places = new Map((winners ?? []).map((number, place) => [number, place]));
  const here = new Set(joined);
  return (
    <ol className="grid" aria-label="Cards">
      {Array.from({ length: cards }, (_, i) => {
        const place = places.get(i + 1);
        const won = place === undefined ? '' : ` ${lookOf(groups[place]!)}`;
        const look = !here.has(i + 1) ? 'none' : winners ? `out${won}` : 'joined';
        const wait = place === undefined ? 0 : ((places.size - 1 - place) / places.size) * 2.5;
        return (
          <li key={i} className={look} style={{ '--wait': `${wait.toFixed(2)}s` } as CSSProperties}>
            {i + 1}
          </li>
        );
      })}
    </ol>
  );
});

function CheckIt({ giveaway }: { giveaway: Giveaway }) {
  const { winners, joined, random, prizes } = giveaway;
  const [result, setResult] = useState('');
  const count = prizes.reduce((sum, prize) => sum + prize.count, 0);
  const repeat = () => {
    const mine = repeatDraw(joined, random, count);
    const same = mine.length === winners!.length && mine.every((number, place) => number === winners![place]);
    setResult(
      same
        ? `Same result: ${mine.length === 1 ? 'the winner matches' : `all ${mine.length} winners match`}.`
        : 'The result is different. Don’t trust this draw, and tell the host.',
    );
  };
  const explorer = chain.blockExplorers?.default.url;
  return (
    <div className="stack">
      <h2>Check it yourself</h2>
      {winners ? (
        <>
          <p>This random number came from Chainlink, not from the host or from us:</p>
          <p className="random">{String(random)}</p>
          <p>Your browser can repeat the draw with it and compare the winners.</p>
          <button type="button" className="button dark" onClick={repeat}>
            Repeat the draw
          </button>
          {result && (
            <p role="status">
              <strong>{result}</strong>
            </p>
          )}
        </>
      ) : (
        <>
          <p>
            The prize money is in a contract on BNB Chain. The host can’t take it back while people are joining, and
            can’t add cards.
          </p>
          <p>
            Compare the number of joined cards with the people around you. We can’t stop a host from joining with cards
            that they kept.
          </p>
          <p>After the draw, the random number appears here. With it you can repeat the draw on your own device.</p>
        </>
      )}
      {explorer && <a href={`${explorer}/address/${contracts!.cards}`}>See the contract on BscScan</a>}
    </div>
  );
}

export function GiveawayPage({ id }: { id: string }) {
  const { giveaway, problem, refresh } = useGiveaway(id);
  if (!contracts || problem === 'missing')
    return <Message title="This giveaway doesn’t exist">Look at the number in the link again.</Message>;
  if (!giveaway) return <Message title={problem ? 'We can’t reach BNB Chain. We keep trying.' : 'Loading…'} />;

  const { prizes, joined, winners, cards, locked } = giveaway;
  const phase = phaseOf(giveaway);
  const action = actionOf(giveaway, phase);
  const looks: [string, string][] = winners
    ? [
        ...prizes.map(({ amount }, group): [string, string] => [`out ${lookOf(group)}`, `${showUsdt(amount)} USDT`]),
        ['out', 'No prize'],
        ['none', 'Not joined'],
      ]
    : [
        ['joined', 'Joined'],
        ['none', 'Not joined'],
      ];

  return (
    <>
      <section className="hero wide small giveaway-top">
        <div>
          <p>
            <strong>Giveaway {id}</strong>
          </p>
          <h1>{showUsdt(locked)} test USDT locked</h1>
          <p className="lead" role="status">
            {statusOf(giveaway, phase)}
          </p>
          {phase === 'early' && <Countdown text="Starts in" to={giveaway.joinFrom} />}
          {phase === 'joining' && <Countdown text="Time left" to={giveaway.joinUntil} />}
          {problem && <p className="problem">We can’t reach BNB Chain now, so this can be old. We keep trying.</p>}
        </div>
        {winners && <p className="big">{cardsText(winners.length)} won</p>}
        {action && <ActionButton giveaway={giveaway} action={action} refresh={refresh} />}
      </section>

      <section className="wide joined-cards">
        <div className="legend">
          <h2 aria-live="polite">
            {joined.length} of {cardsText(cards)} joined
          </h2>
          <ul>
            {looks.map(([look, text]) => (
              <li key={text}>
                <span className={look} aria-hidden="true" />
                {text}
              </li>
            ))}
          </ul>
        </div>
        <Grid cards={cards} joined={joined} winners={winners} counts={prizes.map(({ count }) => count).join(',')} />
      </section>

      <section className="wide space pale two top-line">
        <div>
          <h2>Prizes</h2>
          <Prizes giveaway={giveaway} />
          <Link to="/card">I have a card</Link>
        </div>
        <CheckIt giveaway={giveaway} />
      </section>
    </>
  );
}
