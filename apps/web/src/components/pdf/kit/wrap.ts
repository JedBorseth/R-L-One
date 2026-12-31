import type { Text } from "@react-pdf/renderer";
import type { ComponentProps } from "react";
import { measureText, type PdfFont } from "./measure";

/**
 * CSS's `wrap-anywhere` for react-pdf, which never breaks inside a word by itself: a run of
 * characters with no space in it (a pasted reference, "ZZPOZZPOZZPO…") would run off the page.
 * Spread `WRAP_ANYWHERE` on a `Text` that may hold one: a word longer than `LONG_WORD`
 * characters may then break every `PIECE` characters, with no hyphen added. Shorter words still
 * break only at spaces, as everywhere else (fonts.ts).
 */

/** Words longer than this may break inside. */
export const LONG_WORD = 24;
/** The pieces a long word breaks into. */
const PIECE = 12;

const pieces = (word: string) => word.match(new RegExp(`.{1,${PIECE}}`, "gu")) ?? [word];

/** What a `Text`'s `hyphenationCallback` is (the package doesn't export the type by name). */
type HyphenationCallback = NonNullable<ComponentProps<typeof Text>["hyphenationCallback"]>;

const wrapAnywhere: HyphenationCallback = (word) =>
  word.length > LONG_WORD ? pieces(word).map((string) => ({ string, hyphen: null })) : [word];

/** Props for a `Text` whose long words may break anywhere. */
export const WRAP_ANYWHERE = { hyphenationCallback: wrapAnywhere } as const;

/** The pieces a `WRAP_ANYWHERE` text may be broken into: its words, long ones in parts. */
export const breakable = (text: string): ReadonlyArray<string> =>
  text.split(/\s+/).flatMap((word) => (word.length > LONG_WORD ? pieces(word) : [word]));

/**
 * The narrowest a `WRAP_ANYWHERE` text can wrap to, in points: its widest word, or its widest
 * piece of a long word (CSS min-content). Use it to size a table column before rendering.
 */
export const anywhereMinWidth = (text: string, font: PdfFont): number =>
  breakable(text).reduce((w, piece) => Math.max(w, measureText(piece, font)), 0);
