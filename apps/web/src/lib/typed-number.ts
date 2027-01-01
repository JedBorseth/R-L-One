/**
 * What somebody typed in a number box, read once for every screen (`Input`). A box either
 * understands all of it or says why not: nothing drops the characters it doesn't know and
 * carries on, so "1 1/2" never becomes 112 and "1,25" never becomes 125.
 *
 * No imports: `Input` is on every page, the sign-in page included.
 */

/**
 * What a box takes. `number`: a quantity, a price, a weight. `whole`: the same without parts.
 * `quantity`: whole pieces to order, where "2.5k" is 2500.
 * `percent`: a number that may end in "%". `size`: inches, where a fraction ("12 1/2", "9-1/2", `9.5"`) is as good as a decimal.
 */
export type NumberKind = "number" | "whole" | "quantity" | "percent" | "size";

/** The number, and it written plainly ("1250"); or what to tell whoever typed it. */
export type TypedNumber =
  | { readonly value: number; readonly text: string; readonly problem: null }
  | { readonly value: null; readonly text: string; readonly problem: string };

/** The fractions a phone keyboard has a key for. */
const VULGAR: Readonly<Record<string, string>> = {
  "¼": "1/4",
  "½": "1/2",
  "¾": "3/4",
  "⅛": "1/8",
  "⅜": "3/8",
  "⅝": "5/8",
  "⅞": "7/8",
};

const PLAIN = /^([+-]?)\s*\$?\s*(\d+|\d{1,3}(?:,\d{3})+|\d{1,3}(?: \d{3})+)?(?:\.(\d*))?$/;
const FRACTION = /^(?:(\d+)(?:\s+|\s*-\s*))?(\d+)\s*\/\s*(\d+)$/;

/** Up to 6 places, no trailing zeros and no floating-point tail. */
const plain = (n: number) => String(Math.round(n * 1e6) / 1e6);

const readPlain = (t: string): { value: number; text: string } | null => {
  const m = PLAIN.exec(t);
  if (!m) return null;
  const whole = m[2]?.replace(/[, ]/g, "");
  const parts = m[3] ?? "";
  if (whole === undefined && parts === "") return null;
  const text = `${m[1] === "-" ? "-" : ""}${whole ?? "0"}${parts === "" ? "" : `.${parts}`}`;
  return { value: Number(text), text };
};

/** The most pieces of one thing the server takes on an order or a request. */
const MAX_QUANTITY = 10_000_000;

const inThousands = (n: ReturnType<typeof readPlain>) => {
  if (n === null) return null;
  // To within rounding: 2.3 × 1000 is 2299.9999….
  const text = plain(n.value * 1000);
  return { value: Number(text), text };
};

const readFraction = (t: string): number | null => {
  const m = FRACTION.exec(t);
  if (!m) return null;
  const [top, bottom] = [Number(m[2]), Number(m[3])];
  // "1 12/2" is a slip, not seven inches.
  if (bottom === 0 || top >= bottom) return null;
  return Number(m[1] ?? 0) + top / bottom;
};

/** Reads `typed`; null when the box is empty. */
export const readTyped = (text: string, kind: NumberKind): TypedNumber | null => {
  const typed = asTyped(text);
  const t = typed
    .replace(/[¼½¾⅛⅜⅝⅞]/g, (c) => ` ${VULGAR[c]}`)
    .replace(/\s+/g, " ")
    .trim();
  if (t === "") return null;
  const refuse = (problem: string): TypedNumber => ({ value: null, text: typed, problem });
  const bare =
    kind === "size"
      ? t.replace(/\s*(?:["”″]|''|in\.?|inch|inches)$/i, "")
      : kind === "percent"
        ? t.replace(/\s*%$/, "")
        : t;
  const thousands = kind === "quantity" ? /^(.*[\d.])\s*k$/i.exec(bare)?.[1] : undefined;
  const number = thousands === undefined ? readPlain(bare) : inThousands(readPlain(thousands));
  const whole = kind === "whole" || kind === "quantity";
  if (number) {
    if (kind === "quantity" && number.value > MAX_QUANTITY) {
      return refuse(`${t} is too big. The most is ${MAX_QUANTITY.toLocaleString("en-CA")}.`);
    }
    if (whole && !Number.isInteger(number.value)) {
      return refuse("Enter a whole number, without parts.");
    }
    return { ...number, problem: null };
  }
  const fraction = readFraction(bare);
  if (fraction !== null) {
    if (kind === "size") return { value: fraction, text: plain(fraction), problem: null };
    return refuse(
      whole
        ? "Enter a whole number, without a fraction."
        : `Fractions aren't read here. For ${t}, type ${plain(fraction)}.`,
    );
  }
  if (/\d,\d/.test(t) && /^[$\d,. ]+$/.test(t)) {
    return refuse(`"${t}" could be two numbers. Type it without the comma.`);
  }
  return refuse(
    kind === "size"
      ? `"${t}" isn't a size. Type inches, like 12.5 or 12 1/2.`
      : `"${t}" isn't a number. Type one like ${whole ? "1250" : "1250 or 12.5"}.`,
  );
};

const NOT_READ = " (not read)";

/**
 * What a screen is given for a text its box refused: never something the screen would take for a
 * number, even one that drops the commas and spaces, so no sum and no save goes ahead on it. The
 * mark also tells it from words the screen shows in the box itself ("no cost"), which nobody
 * typed: see `wasRefused`.
 */
export const refusedText = (typed: string) => (wasRefused(typed) ? typed : `${typed}${NOT_READ}`);

/** Whether a text a screen gives a box is one the box refused before. */
export const wasRefused = (text: string) => text.endsWith(NOT_READ);

/** The text as it was typed, without the mark. */
export const asTyped = (text: string) =>
  wasRefused(text) ? text.slice(0, -NOT_READ.length) : text;

/** What the browser's own number box refuses in a form: outside `min` and `max`, or off `step`. */
export const limitProblem = (
  value: number,
  limits: {
    readonly min?: string | number | undefined;
    readonly max?: string | number | undefined;
    readonly step?: string | number | undefined;
  },
): string | null => {
  const at = (v: string | number | undefined) =>
    v === undefined || v === "" || Number.isNaN(Number(v)) ? null : Number(v);
  const [min, max] = [at(limits.min), at(limits.max)];
  if (min !== null && value < min) return `Enter ${plain(min)} or more.`;
  if (max !== null && value > max) return `Enter ${plain(max)} or less.`;
  if (limits.step === "any") return null;
  const step = at(limits.step) ?? 1;
  const steps = (value - (min ?? 0)) / step;
  if (step > 0 && Math.abs(steps - Math.round(steps)) > 1e-6) {
    return step === 1 ? "Enter a whole number." : `Enter it in steps of ${plain(step)}.`;
  }
  return null;
};
