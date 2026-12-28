import { useSyncExternalStore } from 'react';

const watch = (changed: () => void) => {
  window.addEventListener('popstate', changed);
  return () => window.removeEventListener('popstate', changed);
};

/** The part behind the #. Browsers never send it to a website, so the secrets of a card are there. */
export const useHash = () => useSyncExternalStore(watch, () => window.location.hash.slice(1));

export const usePath = () => useSyncExternalStore(watch, () => window.location.pathname);

/** Opens another page without loading the website again. With `replace`, the old address is forgotten. */
export function go(path: string, replace = false) {
  window.history[replace ? 'replaceState' : 'pushState'](null, '', path);
  window.dispatchEvent(new PopStateEvent('popstate'));
  window.scrollTo(0, 0);
}
