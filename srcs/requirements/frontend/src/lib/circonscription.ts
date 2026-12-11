/**
 * Every page of the site lives under /circo<number>/ (/circo7/administration, /circo4/login…): the number is the
 * constituency of the French abroad the page belongs to. It is read once, when the app starts; switching to
 * another constituency loads the app again under its own URL.
 *
 * - The API gets it with each call (`X-Circonscription`): organizations created there belong to it, the login
 *   page lists its organizations, the admin lists only show it.
 * - An address without /circo<number>/ (an old link, an email…) goes to /circo7/ + that address; the former
 *   share link /c/<number> goes to /circo<number>/login.
 */

export const DEFAULT_CIRCONSCRIPTION = 7;

const PREFIX = /^\/circo(\d{1,2})(?=\/|$)/;

function current(): number {
  const { pathname, search, hash } = window.location;
  const match = PREFIX.exec(pathname);
  if (match) return Number(match[1]);
  const share = /^\/c\/(\d{1,2})\/?$/.exec(pathname);
  const number = share ? Number(share[1]) : DEFAULT_CIRCONSCRIPTION;
  const rest = share ? "/login" : pathname === "/" ? "" : pathname;
  window.history.replaceState(window.history.state, "", `/circo${number}${rest}${search}${hash}`);
  return number;
}

/** Constituency of the page (from its URL). */
export const CIRCONSCRIPTION = current();

/** Base of the router: the app's paths ("/administration") are under it. */
export const ROUTER_BASENAME = `/circo${CIRCONSCRIPTION}`;

/** "7e circonscription", "1re circonscription". */
export const circonscriptionLabel = (number: number) => `${number}${number === 1 ? "re" : "e"} circonscription`;

/** Address of `path` (in the app, e.g. "/administration/general") in another constituency. */
export const circonscriptionUrl = (number: number, path = "") => `/circo${number}${path}`;

/** Open the same page in another constituency (reloads the app there). */
export function switchCirconscription(number: number) {
  const { pathname, search } = window.location;
  window.location.assign(`${circonscriptionUrl(number, pathname.replace(PREFIX, ""))}${search}`);
}
