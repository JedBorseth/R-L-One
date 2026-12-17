import type { PrintInk } from "@rl-one/domain/quoting";

/**
 * The colour of an ink's swatch on screen: the one a person picked, else a plain everyday
 * colour word in its name. It is a guide, never the ink: RL One holds no Pantone values (they
 * are Pantone's, and a screen can't match them), so a number on its own has no swatch until
 * someone picks one, and the swatch always says where its colour came from.
 */

const COLOUR_WORDS: Readonly<Record<string, string>> = {
  black: "#1b1b1b",
  white: "#ffffff",
  grey: "#808080",
  gray: "#808080",
  red: "#c8202f",
  maroon: "#7b1e2b",
  burgundy: "#6d1f34",
  orange: "#e8731a",
  yellow: "#f5d000",
  green: "#1f8a3b",
  teal: "#0f7f80",
  cyan: "#00a0dc",
  blue: "#1f57b8",
  navy: "#1a2a5c",
  purple: "#6b2d8f",
  violet: "#6b2d8f",
  magenta: "#d0187f",
  pink: "#ee82a5",
  brown: "#6f4427",
};

/** Words that make the plain colour the wrong one: no swatch rather than a wrong one. */
const SHADE_WORDS = /\b(light|lt|pale|dark|dk|deep|bright|off|fluorescent|metallic)\b/i;

export interface InkSwatch {
  /** "#rrggbb", or null when the name says no plain colour and none was picked. */
  readonly colour: string | null;
  /** Where it came from, in words. */
  readonly note: string;
}

export const inkSwatch = (ink: PrintInk): InkSwatch => {
  if (ink.swatch) return { colour: ink.swatch, note: "picked on this quote" };
  const words = ink.name.toLowerCase().match(/[a-z]+/g) ?? [];
  const found = [...new Set(words.filter((w) => Object.hasOwn(COLOUR_WORDS, w)))];
  const word = found[0];
  // "Blue green" is neither.
  if (word === undefined || found.length > 1 || SHADE_WORDS.test(ink.name)) {
    return { colour: null, note: "no colour picked" };
  }
  return { colour: COLOUR_WORDS[word] ?? null, note: `${word}, from the name` };
};
