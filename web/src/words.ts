export const showTime = (seconds: number) => {
  const date = new Date(seconds * 1000);
  const day = date.toLocaleDateString('en-GB', { day: 'numeric', month: 'long' });
  return `${day}, ${date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
};

/** The number as it is printed on the card. */
export const showNumber = (number: number) => String(number).padStart(3, '0');

/** For example 2 days, 3 h 05 min, or 4:09. */
export function showLeft(seconds: number) {
  const left = Math.max(0, Math.floor(seconds));
  const two = (n: number) => String(n).padStart(2, '0');
  if (left >= 48 * 3600) return `${Math.floor(left / 86400)} days`;
  if (left >= 3600) return `${Math.floor(left / 3600)} h ${two(Math.floor((left % 3600) / 60))} min`;
  return `${Math.floor(left / 60)}:${two(left % 60)}`;
}

// These times are fixed in the contract, in seconds.
const DAY = 24 * 3600;
export const ASK_AGAIN_AFTER = DAY;
export const CLAIM_TIME = 30 * DAY;
export const DRAW_TIME = 30 * DAY;
export const PAY_TIME = 7 * DAY;
