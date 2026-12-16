import { createIsomorphicFn } from "@tanstack/react-start";
import { getCookie } from "@tanstack/react-start/server";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/**
 * Which sidebar groups someone has opened or folded, by section label. A cookie rather than
 * local storage, so the server renders the sidebar as they left it and nothing jumps on load.
 */
const NavFolds = Schema.Record(Schema.String, Schema.Boolean);
type NavFolds = typeof NavFolds.Type;

const NAV_FOLDS_COOKIE = "rl-one-nav-folds";
const ONE_YEAR_SECONDS = 365 * 24 * 60 * 60;

const decode = Schema.decodeUnknownOption(Schema.fromJsonString(NavFolds));

const readCookie = createIsomorphicFn()
  .server(() => getCookie(NAV_FOLDS_COOKIE))
  .client(() => {
    const prefix = `${NAV_FOLDS_COOKIE}=`;
    const found = document.cookie.split("; ").find((part) => part.startsWith(prefix));
    return found && decodeURIComponent(found.slice(prefix.length));
  });

/** True for a group left open, false for one left folded; a group never touched is absent. */
export const readNavFolds = (): NavFolds => Option.getOrElse(decode(readCookie()), () => ({}));

export const rememberNavFold = (label: string, open: boolean): void => {
  const value = encodeURIComponent(JSON.stringify({ ...readNavFolds(), [label]: open }));
  // biome-ignore lint/suspicious/noDocumentCookie: the Cookie Store API isn't in every browser staff use.
  document.cookie = `${NAV_FOLDS_COOKIE}=${value}; Path=/; Max-Age=${ONE_YEAR_SECONDS}; SameSite=Lax`;
};
