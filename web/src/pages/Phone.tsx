import { useEffect, useState } from 'react';

import { type Giveaway, contracts } from '../chain';
import { readCardLink, readCode, showCode } from '../codes';
import { JoinProblem, findJoined, joinWith, openBackup } from '../join';
import { Link, Mark, Screen } from '../parts';
import { type PhoneCard, backupLink, findPhoneCard, phoneCards, readBackup } from '../phone';
import { showUsdt } from '../plan';
import { go, useHash } from '../route';
import { useGiveaway } from '../useGiveaway';
import { CLAIM_TIME, showNumber } from '../words';
import { Prize } from './Prize';

const pageOf = ({ id, number }: PhoneCard) => `/card/${id}/${number}`;

const NotReady = () => (
  <Screen>
    <h1>Not open yet</h1>
    <p>LuckyShield isn’t on BNB testnet yet, so cards can’t join.</p>
  </Screen>
);

/** The page behind the QR code of a card. Without a code it asks for one, and lists the cards of this phone. */
export function JoinPage() {
  const hash = useHash();
  if (!contracts) return <NotReady />;
  const backup = readBackup(hash, contracts.cards);
  return backup ? <OpenBackup key={hash} card={backup} /> : <Join key={hash} hash={hash} />;
}

/** The page makes this once for each link. */
function OpenBackup({ card }: { card: PhoneCard }) {
  const [problem, setProblem] = useState('');
  useEffect(() => {
    // The link holds the key of the card, so it also leaves the address bar.
    openBackup(card).then(
      () => go(pageOf(card), true),
      (error) => setProblem(error instanceof JoinProblem ? error.message : 'We can’t open your card now. Try again.'),
    );
  }, [card]);
  return (
    <Screen>
      <h1>Your card</h1>
      {problem ? (
        <p role="alert" className="problem">
          {problem}
        </p>
      ) : (
        <p role="status">Opening your card…</p>
      )}
    </Screen>
  );
}

function Join({ hash }: { hash: string }) {
  const link = readCardLink(hash);
  const [text, setText] = useState(link ? showCode(link.code) : '');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(hash !== '' && !link ? 'This link is not complete. Scan the card again.' : '');
  const code = readCode(text);
  // A code that was changed by hand can belong to another giveaway.
  const known = link && link.code === code ? link.id : undefined;
  const { giveaway } = useGiveaway(link?.id);
  const mine = phoneCards(contracts!.cards);

  useEffect(() => {
    // Someone who scans the same card again only wants to see it.
    if (!link) return;
    findJoined(link.id, link.code).then(
      (card) => card && go(pageOf(card), true),
      () => {},
    );
  }, []);

  async function join() {
    if (!code) {
      setProblem('A code has 16 letters and numbers.');
      return;
    }
    setBusy(true);
    setProblem('');
    try {
      go(pageOf(await joinWith(code, known)), true);
    } catch (error) {
      setProblem(error instanceof JoinProblem ? error.message : 'We can’t reach BNB Chain now. Try again.');
      setBusy(false);
    }
  }

  return (
    <Screen>
      <h1>Join with your card</h1>
      {known && giveaway && (
        <p>
          Giveaway {known}. {showUsdt(giveaway.locked)} test USDT is locked for the winners.
        </p>
      )}
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          void join();
        }}
      >
        <label>
          Code on the card
          <input
            type="text"
            value={text}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            disabled={busy}
            onChange={(event) => setText(event.target.value)}
          />
          {known && <small>Scanned from your card.</small>}
        </label>
        <button type="submit" className="button dark" disabled={busy}>
          {busy ? 'Joining. This takes a few seconds…' : 'Join'}
        </button>
        {problem && (
          <p role="alert" className="problem">
            {problem}
          </p>
        )}
      </form>
      <p>
        <strong>You don’t need a wallet, a name or an email.</strong>
      </p>
      <p className="note">Stay in this browser. Your card will belong to this phone.</p>
      {!link && (
        <>
          <h2>No card yet?</h2>
          <p>
            Cards come from the host of a giveaway. You can <Link to="/giveaway">watch the newest giveaway</Link>, or{' '}
            <Link to="/create">create your own</Link> on a computer and scan its cards with your phone.
          </p>
        </>
      )}
      {!link && mine.length > 0 && (
        <>
          <h2>Cards on this phone</h2>
          <ul className="mine">
            {mine.map((card) => (
              <li key={pageOf(card)}>
                <Link to={pageOf(card)}>
                  Giveaway {card.id}, card {showNumber(card.number)}
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </Screen>
  );
}

function Backup({ card }: { card: PhoneCard }) {
  const [state, setState] = useState<'' | 'copied' | 'sent' | 'show'>('');
  const link = backupLink(window.location.origin, card);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setState('copied');
    } catch {
      setState('show');
    }
  };
  // Opens the list of apps of the phone, for example to send the link to your own chat or email.
  const send = () =>
    navigator.share({ title: 'My LuckyShield card', url: link }).then(
      () => setState('sent'),
      () => {},
    );
  return (
    <div className="backup">
      <h2>Save your backup link</h2>
      <p>
        If you lose this phone or clear your browser, only this link brings your card back. Without it, you can lose
        your prize. Some phones clear a website after a week.
      </p>
      {'share' in navigator && (
        <button type="button" className="button line" onClick={() => void send()}>
          Send it to myself
        </button>
      )}
      <button type="button" className="button line" onClick={() => void copy()}>
        Copy a backup link
      </button>
      <p className="note" role="status">
        {state === 'copied' && <strong>Copied. Now paste it somewhere safe. </strong>}
        {state === 'sent' && <strong>Check that the link arrived. </strong>}
        Keep it secret: whoever has it can take your prize.
      </p>
      {state === 'show' && (
        <label>
          Copy this link
          <input type="text" readOnly value={link} onFocus={(event) => event.target.select()} />
        </label>
      )}
    </div>
  );
}

/** A card that joined: waiting, won, or no prize. */
export function MyCardPage({ id, number }: { id: string; number: number }) {
  const [card] = useState(() => contracts && findPhoneCard(contracts.cards, id, number));
  const { giveaway, problem } = useGiveaway(card ? id : undefined);
  if (!contracts) return <NotReady />;
  if (!card || (giveaway && !giveaway.joined.includes(number))) {
    return (
      <Screen>
        <h1>This card isn’t on this phone</h1>
        <p>Scan the card with the phone that you want to use, or open your backup link.</p>
        <Link to="/card" className="button dark">
          Enter a code
        </Link>
      </Screen>
    );
  }
  if (!giveaway) {
    return (
      <Screen>
        <h1>Your card</h1>
        <p role="status">{problem ? 'We can’t reach BNB Chain. We keep trying.' : 'Loading…'}</p>
      </Screen>
    );
  }
  return <Result card={card} giveaway={giveaway} />;
}

function Result({ card, giveaway }: { card: PhoneCard; giveaway: Giveaway }) {
  const { id, winners, wins, joined, drawnAt, openedAt, finished } = giveaway;
  const publicPage = (text: string) => (
    <Link to={`/giveaway/${id}`} className="button dark">
      {text}
    </Link>
  );

  if (!winners) {
    if (finished) {
      return (
        <Screen>
          <h1>There was no draw</h1>
          <p>The random number never came, so the prizes went back to the host. Nobody won.</p>
          {publicPage('See the giveaway')}
        </Screen>
      );
    }
    return (
      <Screen>
        <h1>You’re in</h1>
        <p>This card belongs to your phone now. Nobody else can use its code.</p>
        <div className="panel foil" role="status">
          <Mark shield="var(--plum)" leaf="var(--silver)" />
          <h2>{openedAt === 0 ? 'Waiting for the draw' : 'The draw is open…'}</h2>
          <strong>{joined.length === 1 ? '1 card joined' : `${joined.length} cards joined`}</strong>
        </div>
        <Backup card={card} />
        <p className="note">Your result appears here. You can close this page and come back.</p>
        {publicPage('See the giveaway')}
      </Screen>
    );
  }

  const prize = wins.get(card.number);
  if (prize === undefined) {
    return (
      <Screen>
        <h1>No prize this time</h1>
        <p>
          {joined.length} cards joined and {winners.length} won. Card {showNumber(card.number)} wasn’t one of them.
        </p>
        <div className="panel">
          <Mark shield="var(--silver)" leaf="#fff" />
          <h2>Thanks for playing</h2>
          <span>Nobody chose the winners by hand, and you can check that.</span>
        </div>
        {publicPage('Check the draw')}
      </Screen>
    );
  }

  return (
    <Prize card={card} prize={prize} until={drawnAt + CLAIM_TIME} backup={<Backup card={card} />}>
      {publicPage('See the giveaway')}
    </Prize>
  );
}
