import { Suspense, lazy } from 'react';

import { CardsPage, MyCardsPage } from './pages/Cards';
import { CreatePage } from './pages/Create';
import { FrontPage } from './pages/Front';
import { GiveawayPage, NewestPage } from './pages/Giveaway';
import { JoinPage, MyCardPage } from './pages/Phone';
import { Link, Top } from './parts';
import { usePath } from './route';

/** Only the payer needs this page, so the phones of the guests don't load it. */
const PayerPage = lazy(() => import('./pages/Payer').then(({ PayerPage }) => ({ default: PayerPage })));

/** The website on the internet does not have this page. */
const SetupPage = import.meta.env.DEV
  ? lazy(() => import('./pages/Setup').then(({ SetupPage }) => ({ default: SetupPage })))
  : null;

function Page() {
  const path = usePath().replace(/(.)\/$/, '$1');
  const cards = /^\/cards\/(\d{1,20})$/.exec(path)?.[1];
  if (cards) return <CardsPage key={cards} id={cards} />;
  const giveaway = /^\/giveaway\/(\d{1,20})$/.exec(path)?.[1];
  if (giveaway) return <GiveawayPage key={giveaway} id={giveaway} />;
  const [, id, number] = /^\/card\/(\d{1,20})\/(\d{1,3})$/.exec(path) ?? [];
  if (id) return <MyCardPage key={path} id={id} number={Number(number)} />;
  if (path === '/card') return <JoinPage />;
  if (SetupPage && path === '/setup') return <SetupPage />;
  if (path === '/payer') return <PayerPage />;
  if (path === '/giveaway') return <NewestPage />;
  if (path === '/') return <FrontPage />;
  if (path === '/create') return <CreatePage />;
  if (path === '/cards') return <MyCardsPage />;
  return (
    <section className="hero wide">
      <h1>This page doesn’t exist</h1>
      <Link to="/" className="button dark">
        Go to the front page
      </Link>
    </section>
  );
}

export function App() {
  return (
    <>
      <Top />
      <main>
        <Suspense>
          <Page />
        </Suspense>
      </main>
    </>
  );
}
