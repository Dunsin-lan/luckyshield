import { type ChangeEvent, useEffect, useState } from 'react';
import { flushSync } from 'react-dom';

import { contracts, findGiveaway } from '../chain';
import { cardLink, showCode } from '../codes';
import { type Deck, allDecks, downloadText, forgetDeck, readDeck, saveDeck } from '../decks';
import { Link, Mark, QrCode } from '../parts';
import { go } from '../route';
import { showNumber, showTime } from '../words';

const PER_PAGE = 10;

const isOurs = (deck: Deck) => deck.contract.toLowerCase() === contracts?.cards.toLowerCase();

type CardProps = { deck: Deck; index: number; covered: boolean };

function Card({ deck, index, covered }: CardProps) {
  const code = deck.codes[index]!;
  return (
    <div className="card">
      <div className="inside">
        <div className="words">
          <span className="brand">
            <Mark shield="#fff" leaf="var(--red)" />
            LuckyShield
          </span>
          <span className="win">
            Win up to <b>{deck.best} USDT</b>
          </span>
          <span className="zec">in private ZEC</span>
          <span className="small">
            <span className="name">{deck.name}</span>
            Join before {showTime(deck.until)}
            <br />
            Card {showNumber(index + 1)}
          </span>
        </div>
        <div className={covered ? 'secret foil' : 'secret'}>
          {covered ? (
            'Scratch here'
          ) : (
            <>
              <QrCode text={cardLink(window.location.origin, deck.id!, code)} />
              <span className="code">
                {showCode(code.slice(0, 8))}
                <br />
                {showCode(code.slice(8))}
              </span>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function Sheet({ deck, page, covered }: { deck: Deck; page: number; covered: boolean }) {
  const count = Math.min(PER_PAGE, deck.codes.length - page * PER_PAGE);
  return (
    <div className="sheet">
      {Array.from({ length: count }, (_, i) => (
        <Card key={i} deck={deck} index={page * PER_PAGE + i} covered={covered} />
      ))}
    </div>
  );
}

export function CardsPage({ id }: { id: string }) {
  const [deck] = useState(() => allDecks().find((other) => other.id === id && isOurs(other)));
  const [page, setPage] = useState(0);
  const [covered, setCovered] = useState(true);
  const [printing, setPrinting] = useState(false);

  // All pages are only made for the printer. This also works when the host prints with Ctrl+P.
  useEffect(() => {
    const before = () => flushSync(() => setPrinting(true));
    const after = () => setPrinting(false);
    window.addEventListener('beforeprint', before);
    window.addEventListener('afterprint', after);
    return () => {
      window.removeEventListener('beforeprint', before);
      window.removeEventListener('afterprint', after);
    };
  }, []);

  if (!deck) {
    return (
      <section className="hero wide">
        <h1>These cards aren’t in this browser</h1>
        <p className="lead">The codes are only saved where the giveaway was made. Do you have the backup file?</p>
        <Link to="/cards" className="button dark">
          Open a backup
        </Link>
      </section>
    );
  }

  const pages = Math.ceil(deck.codes.length / PER_PAGE);
  if (printing) {
    return (
      <div className="paper">
        {Array.from({ length: pages }, (_, i) => (
          <Sheet key={i} deck={deck} page={i} covered={false} />
        ))}
      </div>
    );
  }

  const links = () =>
    deck.codes
      .map((code, i) => `Card ${showNumber(i + 1)}: ${cardLink(window.location.origin, id, code)}`)
      .join('\r\n');
  const some = deck.codes.length === 1 ? 'the card' : `the ${deck.codes.length} cards`;

  return (
    <>
      <section className="hero wide small print-top">
        <div>
          <h1>Your prizes are locked</h1>
          <p className="lead">
            Now print {some}. {pages === 1 ? 'They fit on 1 page.' : `They fit on ${pages} pages.`}
          </p>
        </div>
        <button type="button" className="button dark" onClick={() => window.print()}>
          Print {some}
        </button>
      </section>
      <div className="cards-page">
        <div className="wide create">
          <div className="stack help">
            <h2>These codes are secret</h2>
            <p>Anyone who sees a code can join with that card. Don’t post a photo of a card before it is scratched.</p>
            <ol>
              <li>Print the pages and cut out the cards.</li>
              <li>Put a scratch sticker over the QR code and the written code.</li>
              <li>Give one card to each person.</li>
            </ol>
            <p>
              <strong>The codes are only saved in this browser.</strong> We can’t bring them back if they get lost.
            </p>
            <button
              type="button"
              className="button dark"
              onClick={() => downloadText(`luckyshield-${id}-backup.json`, JSON.stringify(deck))}
            >
              Save a backup file
            </button>
            <p>
              <strong>Online giveaway?</strong> You don’t need to print. Send each person one link in a private message.
            </p>
            <button
              type="button"
              className="button line"
              onClick={() => downloadText(`luckyshield-${id}-links.txt`, links())}
            >
              Save the list of links
            </button>
            <Link to={`/giveaway/${id}`} className="button line">
              Open the public page
            </Link>
            <p className="note">Show it on a big screen, and open the draw there.</p>
          </div>
          <div className="preview">
            <div className="pager">
              <span>
                Page {page + 1} of {pages}
              </span>
              <button type="button" className="text" disabled={page === 0} onClick={() => setPage(page - 1)}>
                Back
              </button>
              <button type="button" className="text" disabled={page === pages - 1} onClick={() => setPage(page + 1)}>
                Next
              </button>
              <button type="button" className="text" onClick={() => setCovered(!covered)}>
                {covered ? 'Show the codes' : 'Cover the codes'}
              </button>
            </div>
            <Sheet deck={deck} page={page} covered={covered} />
          </div>
        </div>
      </div>
    </>
  );
}

/** A deck without a number: the page was closed before BNB Chain answered. */
function Waiting({ deck, changed }: { deck: Deck; changed: () => void }) {
  const [state, setState] = useState<'looking' | 'not found' | 'no answer'>('looking');
  const look = async () => {
    setState('looking');
    try {
      const id = await findGiveaway(deck);
      if (id === null) return setState('not found');
      saveDeck({ ...deck, id });
      changed();
    } catch {
      setState('no answer');
    }
  };
  useEffect(() => void look(), []);

  if (state === 'looking') return <span role="status">Checking if the prizes were locked…</span>;
  return (
    <span className="waiting">
      {state === 'not found'
        ? 'The prizes aren’t locked. If you confirmed it just now, wait a minute.'
        : 'BNB Chain doesn’t answer.'}
      <button type="button" className="text" onClick={() => void look()}>
        Check again
      </button>
      {state === 'not found' && (
        <button
          type="button"
          className="text"
          onClick={() => {
            if (!window.confirm('Delete these cards? If the prizes were locked after all, nobody could join.')) return;
            forgetDeck(deck);
            changed();
          }}
        >
          Delete
        </button>
      )}
    </span>
  );
}

export function MyCardsPage() {
  const [decks, setDecks] = useState(() => allDecks().filter(isOurs));
  const [problem, setProblem] = useState('');
  const changed = () => setDecks(allDecks().filter(isOurs));

  const openBackup = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      const deck = readDeck(JSON.parse(await file.text()));
      if (!deck?.id || !isOurs(deck)) throw new Error('Not ours');
      saveDeck(deck);
      go(`/cards/${deck.id}`);
    } catch {
      setProblem('This is not a backup file of this website.');
    }
  };

  return (
    <>
      <section className="hero wide small">
        <h1>Cards I made</h1>
        <p className="lead">The giveaways that you made in this browser.</p>
      </section>
      <div className="wide space stack">
        {decks.length === 0 && <p>There are no cards here yet.</p>}
        <ul className="decks">
          {decks.map((deck) => (
            <li key={deck.codes[0]}>
              <div>
                <strong>{deck.name}</strong>
                <span className="soft">
                  {deck.codes.length} cards, joining ends {showTime(deck.until)}
                </span>
              </div>
              {deck.id ? (
                <Link to={`/cards/${deck.id}`}>Open the cards</Link>
              ) : (
                <Waiting deck={deck} changed={changed} />
              )}
            </li>
          ))}
        </ul>
        <div className="fields">
          <Link to="/create" className="button dark">
            Create a giveaway
          </Link>
          <label className="button line file">
            Open a backup file
            <input type="file" accept=".json" onChange={(event) => void openBackup(event)} />
          </label>
        </div>
        {problem && (
          <p role="alert" className="problem">
            {problem}
          </p>
        )}
      </div>
    </>
  );
}
