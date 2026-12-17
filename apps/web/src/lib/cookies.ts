import { createIsomorphicFn } from "@tanstack/react-start";
import { getCookie } from "@tanstack/react-start/server";

/*
 * Cookies for what a screen remembers in this browser. Use one rather than local storage when
 * the first render depends on it: the server reads it too, so nothing jumps on load.
 */

const ONE_YEAR_SECONDS = 365 * 24 * 60 * 60;

/** The cookie's value, on the server (from the request) or in the browser. */
export const readCookie = createIsomorphicFn()
  .server((name: string) => getCookie(name))
  .client((name: string) => {
    const prefix = `${name}=`;
    const found = document.cookie.split("; ").find((part) => part.startsWith(prefix));
    return found && decodeURIComponent(found.slice(prefix.length));
  });

/** Keeps `value` for a year. Browser only. */
export const writeCookie = (name: string, value: string): void => {
  // biome-ignore lint/suspicious/noDocumentCookie: the Cookie Store API isn't in every browser staff use.
  document.cookie = `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=${ONE_YEAR_SECONDS}; SameSite=Lax`;
};
