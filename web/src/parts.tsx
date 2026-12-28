import QRCode from 'qrcode';
import type { ReactNode } from 'react';

import { go, usePath } from './route';
import { showNumber } from './words';

const LEAF = 'M0 0C-10 -5 -10.5 -14 -5 -14.5C-2.5 -14.7 -.6 -13 0 -11.3C.6 -13 2.5 -14.7 5 -14.5C10.5 -14 10 -5 0 0Z';

/** The logo: a shield with a four-leaf clover. */
export function Mark({ shield = 'var(--plum)', leaf = 'var(--yellow)' }: { shield?: string; leaf?: string }) {
  return (
    <svg className="mark" viewBox="0 0 48 56" aria-hidden="true">
      <path d="M24 1.5L45.5 8.5V27C45.5 41 36.5 50 24 54.5C11.5 50 2.5 41 2.5 27V8.5Z" fill={shield} />
      <g fill={leaf}>
        {[45, 135, 225, 315].map((turn) => (
          <path key={turn} transform={`translate(24 25) rotate(${turn}) translate(0 -1.6) scale(.95 .98)`} d={LEAF} />
        ))}
      </g>
      <path d="M24 26C25 34 27 38 31 41" stroke={leaf} strokeWidth="3" strokeLinecap="round" fill="none" />
    </svg>
  );
}

export function QrCode({ text }: { text: string }) {
  const { size, data } = QRCode.create(text, { errorCorrectionLevel: 'M' }).modules;
  let path = '';
  for (let i = 0; i < data.length; i++) if (data[i]) path += `M${i % size} ${Math.floor(i / size)}h1v1h-1z`;
  return (
    <svg className="qr" viewBox={`0 0 ${size} ${size}`} role="img" aria-label="QR code" shapeRendering="crispEdges">
      <path d={path} />
    </svg>
  );
}

type LinkProps = { to: string; className?: string; children: ReactNode };

/** A normal link, but it does not load the whole website again. */
export function Link({ to, className, children }: LinkProps) {
  return (
    <a
      href={to}
      className={className}
      onClick={(event) => {
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.button !== 0) return;
        event.preventDefault();
        go(to);
      }}
    >
      {children}
    </a>
  );
}

export function Top() {
  const path = usePath();
  // The pages of a guest stay simple. They only show which card it is.
  const guest = /^\/card(?:\/\d+\/(\d+))?\/?$/.exec(path);
  const item = (to: string, text: string) => (
    <Link to={to} className={path === to ? 'here' : ''}>
      {text}
    </Link>
  );
  return (
    <>
      <p className="test-money">Test money only. Nothing here has real value.</p>
      <header className="top wide">
        <Link to="/" className="brand">
          <Mark />
          LuckyShield
        </Link>
        {guest ? (
          guest[1] && <strong>Card {showNumber(Number(guest[1]))}</strong>
        ) : (
          <nav aria-label="Main" className={path === '/' ? 'front' : ''}>
            {item('/giveaway', 'See a giveaway')}
            {item('/create', 'Create a giveaway')}
            {item('/cards', 'Cards I made')}
            {item('/card', 'I have a card')}
            {item('/payer', 'Pay the winners')}
          </nav>
        )}
      </header>
    </>
  );
}

/** Good or not good yet, with a sentence. The picture also differs in shape, not only in colour. */
export function CheckLine({ ok, children }: { ok: boolean; children: ReactNode }) {
  return (
    <li className={ok ? 'good' : 'bad'}>
      <svg viewBox="0 0 24 24" role="img" aria-label={ok ? 'Done' : 'Missing'}>
        <circle cx="12" cy="12" r="11" />
        <path d={ok ? 'M7 12.5L10.6 16L17 8.5' : 'M12 6.5V13M12 17v.1'} />
      </svg>
      <span>{children}</span>
    </li>
  );
}

/** One screen of the phone pages. */
export const Screen = ({ look, children }: { look?: 'won' | 'paid' | 'paper'; children: ReactNode }) => (
  <section className={look ? `phone ${look}` : 'phone'}>
    <div className="stack">{children}</div>
  </section>
);
