import type { DespatchDetail } from "@rl-one/domain";

/**
 * Matching scanned BOLs to the shipments they belong to by the BOL number in the file's name
 * ("BOL 41234 signed.pdf", "41234_2026-12-30.jpg").
 */

/** Dates in a file name, whose digits are never a BOL number. */
const DATES = [
  /(?<!\d)(?:19|20)\d{2}[-_. ]?(?:0[1-9]|1[0-2])[-_. ]?(?:0[1-9]|[12]\d|3[01])(?!\d)/g,
  /(?<!\d)\d{1,2}[-_.]\d{1,2}[-_.](?:\d{4}|\d{2})(?!\d)/g,
];

/**
 * The numbers in a file's name that may be its BOL, in order. One written after "BOL" is the
 * only candidate; otherwise every run of 3 to 9 digits that is not part of a date.
 */
export const bolNumbersIn = (fileName: string): ReadonlyArray<number> => {
  const name = fileName.replace(/\.[^.]+$/, "");
  const named = /bol[\s_#:.-]*(?:no|number)?[\s_#:.-]*0*(\d{1,9})(?!\d)/i.exec(name);
  if (named && Number(named[1]) > 0) return [Number(named[1])];
  const plain = DATES.reduce((rest, date) => rest.replace(date, " "), name);
  const numbers = [...plain.matchAll(/(?<!\d)0*(\d{3,9})(?!\d)/g)].map((m) => Number(m[1]));
  return [...new Set(numbers)].filter((n) => n > 0);
};

/** What is known of a number: its BOL, that there is none, or nothing yet. */
export type LookedUp = ReadonlyMap<number, DespatchDetail | null>;

export type Match =
  | { readonly kind: "looking" }
  | { readonly kind: "ready"; readonly bol: DespatchDetail }
  | { readonly kind: "problem"; readonly message: string };

/** Why a file can't be saved to `bol`, or null. A proof already there is never replaced here. */
const refusal = (bol: DespatchDetail): string | null =>
  bol.status !== "confirmed"
    ? `BOL ${bol.despatchNo} is cancelled.`
    : bol.proofOfDelivery !== null
      ? `BOL ${bol.despatchNo} has a proof of delivery already. Replace it on the BOL's page.`
      : null;

/**
 * The BOL a file goes to: the number typed for it, else the one number in its name that is a BOL
 * with no proof yet. Two such numbers are for a person to choose between.
 */
export const matchOf = (
  file: { readonly name: string; readonly typed: string | null },
  known: LookedUp,
): Match => {
  if (file.typed !== null) {
    const text = file.typed.trim();
    if (!/^\d{1,9}$/.test(text)) return { kind: "problem", message: "Enter its BOL number." };
    const bol = known.get(Number(text));
    if (bol === undefined) return { kind: "looking" };
    if (bol === null) return { kind: "problem", message: `There is no BOL ${text}.` };
    const why = refusal(bol);
    return why === null ? { kind: "ready", bol } : { kind: "problem", message: why };
  }
  const numbers = bolNumbersIn(file.name);
  if (numbers.length === 0)
    return { kind: "problem", message: "No BOL number in its name. Enter it." };
  if (numbers.some((n) => !known.has(n))) return { kind: "looking" };
  const bols = numbers.flatMap((n) => known.get(n) ?? []);
  const open = bols.filter((bol) => refusal(bol) === null);
  if (open.length === 1) return { kind: "ready", bol: open[0]! };
  if (open.length > 1)
    return {
      kind: "problem",
      message: `It could be BOL ${open.map((b) => b.despatchNo).join(" or ")}. Enter the right one.`,
    };
  const only = bols[0];
  return {
    kind: "problem",
    message:
      only === undefined
        ? `There is no BOL ${numbers.join(" or ")}. Enter its number.`
        : (refusal(only) ?? "Enter its BOL number."),
  };
};
