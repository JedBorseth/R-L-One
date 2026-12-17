import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { readCookie, writeCookie } from "@/lib/cookies";

/**
 * Which sidebar groups someone has opened or folded, by section label. A cookie rather than
 * local storage, so the server renders the sidebar as they left it and nothing jumps on load.
 */
const NavFolds = Schema.Record(Schema.String, Schema.Boolean);
type NavFolds = typeof NavFolds.Type;

const NAV_FOLDS_COOKIE = "rl-one-nav-folds";

const decode = Schema.decodeUnknownOption(Schema.fromJsonString(NavFolds));

/** True for a group left open, false for one left folded; a group never touched is absent. */
export const readNavFolds = (): NavFolds =>
  Option.getOrElse(decode(readCookie(NAV_FOLDS_COOKIE)), () => ({}));

export const rememberNavFold = (label: string, open: boolean): void =>
  writeCookie(NAV_FOLDS_COOKIE, JSON.stringify({ ...readNavFolds(), [label]: open }));
