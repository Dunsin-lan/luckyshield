import type { ReactNode } from 'react';

import card from '../card.svg?raw';
import { Link, Mark } from '../parts';

const Step = ({ title, picture, children }: { title: string; picture: ReactNode; children: string }) => (
  <li>
    <svg viewBox="0 0 48 44" aria-hidden="true">
      {picture}
    </svg>
    <h3>{title}</h3>
    <p>{children}</p>
  </li>
);

/** Everything that a visitor can do, so nobody has to search the menu or wait for a link. */
const CHOICES = [
  { to: '/card', name: 'I have a card', what: 'Join, and see if you won' },
  { to: '/create', name: 'Create a giveaway', what: 'Lock prizes, get cards' },
  { to: '/giveaway', name: 'See a giveaway', what: 'Watch and check the draw' },
  { to: '/payer', name: 'Pay the winners', what: 'For the payer, on a computer' },
];

export function FrontPage() {
  return (
    <>
      <section className="hero wide two">
        <div className="stack">
          <h1>Scratch cards with prizes you can check</h1>
          <p className="lead">
            The prize money is locked before anyone joins. Winners are drawn in front of everybody and paid in private
            ZEC.
          </p>
          <nav className="choices" aria-label="What do you want to do?">
            {CHOICES.map(({ to, name, what }) => (
              <Link key={to} to={to}>
                <strong>{name}</strong>
                <span>{what}</span>
              </Link>
            ))}
          </nav>
          <p>
            <strong>Joining is free, without a wallet or an account.</strong> Made a giveaway before?{' '}
            <Link to="/cards">Open your cards</Link>
          </p>
        </div>
        <div
          className="card-picture"
          role="img"
          aria-label="A red scratch card. The silver layer is half scratched off and shows a QR code."
          dangerouslySetInnerHTML={{ __html: card }}
        />
      </section>

      <section className="wide space">
        <h2>How a giveaway works</h2>
        <ol className="steps">
          <Step
            title="Get a card"
            picture={
              <>
                <rect x="4" y="9" width="40" height="28" rx="4" />
                <path d="M25 16h12v14H25zM10 18h8M10 25h6" />
              </>
            }
          >
            The host gives one to each person, at an event or in a private message.
          </Step>
          <Step
            title="Scratch and scan"
            picture={
              <>
                <rect x="14" y="3" width="20" height="38" rx="4" />
                <path d="M20 15h8v8h-8zM21 35h6" />
                <path d="M4 12V6h5M44 12V6h-5" fill="none" />
              </>
            }
          >
            The card now belongs to your phone. Even the host can’t use it any more.
          </Step>
          <Step
            title="Watch the draw"
            picture={
              <>
                <rect x="5" y="7" width="38" height="25" rx="3" />
                <path d="M24 32v8M15 40h18M24 12l2.4 5 5.4.6-4 3.7 1.1 5.4-4.9-2.8-4.9 2.8 1.1-5.4-4-3.7 5.4-.6z" />
              </>
            }
          >
            The host presses Open. A random number from outside picks the winners.
          </Step>
          <Step
            title="Claim in private"
            picture={
              <>
                <path d="M24 4l16 5v13c0 10-7 17-16 20C15 39 8 32 8 22V9z" />
                <path d="M18 16h12L18 29h12M24 12v4M24 29v4" />
              </>
            }
          >
            Winners have 30 days to give a ZEC address. Only the person who pays can read it.
          </Step>
        </ol>
        <Link to="/giveaway/1" className="button dark after">
          See our first finished giveaway
        </Link>
      </section>

      <section className="wide space night">
        <h2>The giveaway is public. The winner isn’t.</h2>
        <div className="two top-line">
          <div>
            <h3>Everybody can see</h3>
            <ul className="lines">
              <li>How much prize money is locked</li>
              <li>How many cards joined, and which numbers won</li>
              <li>The random number, so anyone can repeat the draw</li>
              <li>Which prizes were paid, and how much ZEC</li>
            </ul>
          </div>
          <div>
            <h3>The public never sees</h3>
            <ul className="lines">
              <li>The names of the winners</li>
              <li>Their ZEC addresses</li>
              <li>What else is in their wallets</li>
              <li>Where the money goes afterwards</li>
            </ul>
          </div>
        </div>
      </section>

      <section className="wide space pale two top-line">
        <h2>What we can’t promise</h2>
        <div className="stack">
          <p>
            <strong>A host can keep some cards and join with them.</strong> Compare the number of joined cards with the
            people in the room.
          </p>
          <p>
            <strong>BNB Chain can’t see private ZEC payments.</strong> Our service checks them, so in this first version
            you have to trust us with that step.
          </p>
          <p>
            <strong>The price of ZEC goes up and down.</strong> You see the exact amount before you agree to it.
          </p>
        </div>
      </section>

      <footer className="wide foot">
        <span className="brand">
          <Mark />
          LuckyShield
        </span>
        <span>We never ask for the secret words of your wallet.</span>
      </footer>
    </>
  );
}
