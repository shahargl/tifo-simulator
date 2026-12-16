/**
 * Deploying under a sub-path (GitHub Pages serves the app at /<repo>/, set with BASE_PATH at build
 * time, see vite.config.ts). Code and data name runtime files by root-absolute paths ('/tifos/…',
 * '/stadiums/…', asset catalogue entries), and links by '/s/…'. This module, loaded before the
 * app, prefixes same-origin root paths with the base for fetch() and <img>, and rewrites root links
 * in the page. withBase()/withoutBase() are for routing (view-link.ts). With base '/' (dev, a root
 * deploy) it does nothing.
 */
export const BASE = import.meta.env?.BASE_URL ?? '/';

/** Same-origin URL whose path isn't under the base yet → under it. Anything else unchanged. */
function rebase(u: string): string {
  if (BASE === '/' || !u) return u;
  let url: URL;
  try {
    url = new URL(u, location.href);
  } catch {
    return u;
  }
  if (url.origin !== location.origin || url.pathname.startsWith(BASE)) return u;
  url.pathname = BASE + url.pathname.slice(1);
  return url.href;
}

/** '/s/…' → '/<base>/s/…' */
export const withBase = (path: string) => (BASE === '/' ? path : BASE + path.replace(/^\//, ''));
/** '/<base>/s/…' → '/s/…' */
export const withoutBase = (path: string) =>
  BASE !== '/' && path.startsWith(BASE) ? '/' + path.slice(BASE.length) : path;

if (BASE !== '/' && typeof window !== 'undefined') {
  try {
    const pending = sessionStorage.getItem('__pr_redirect');
    if (pending && location.pathname === BASE) {
      sessionStorage.removeItem('__pr_redirect');
      history.replaceState(null, '', BASE + pending.replace(/^\//, ''));
    }
  } catch {
    /* ignore storage errors */
  }
  const fetch0 = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    if (typeof input === 'string') return fetch0(rebase(input), init);
    if (input instanceof URL) return fetch0(rebase(input.href), init);
    const href = rebase(input.url);
    return fetch0(href === input.url ? input : new Request(href, input), init);
  };
  const src = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src')!;
  Object.defineProperty(HTMLImageElement.prototype, 'src', {
    ...src,
    set(this: HTMLImageElement, v: string) {
      src.set!.call(this, rebase(String(v)));
    },
  });
  const links = () =>
    document.querySelectorAll<HTMLAnchorElement>('a[href^="/"]').forEach((a) => (a.href = rebase(a.getAttribute('href')!)));
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', links);
  else links();
}
