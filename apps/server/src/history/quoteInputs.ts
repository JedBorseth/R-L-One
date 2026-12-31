import { inchesText } from "@rl-one/domain";

/**
 * A quote's inputs in History: only what a save changed, in words. They are kept as one JSON
 * value, so a changed depth would otherwise read as two pages of code.
 */

const LABELS: Partial<Record<string, string>> = {
  L: "Length",
  W: "Width",
  D: "Depth",
  H: "Height",
  gpPct: "Gross profit %",
  od: "Outside dimensions",
  dieRef: "Die number",
  columns: "Quantities",
  values: "",
};

/** The same size in millimetres, kept beside the inches: it says nothing more. */
const isRepeat = (key: string) => /^mm[A-Z]?/.test(key);

const word = (key: string) =>
  LABELS[key] ??
  key
    .replace(/Pct$/, " %")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replaceAll("_", " ")
    .toLowerCase();

const scalar = (value: unknown): string =>
  value === null || value === undefined || value === ""
    ? "none"
    : typeof value === "boolean"
      ? value
        ? "yes"
        : "no"
      : typeof value === "number"
        ? Number.isInteger(value * 16)
          ? inchesText(value)
          : String(value)
        : String(value);

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Every value in `value`, under where it is: "Board grade", "Lines 2 quantity". */
const leaves = (
  value: unknown,
  path: ReadonlyArray<string> = [],
  out: Map<string, string> = new Map(),
): Map<string, string> => {
  if (Array.isArray(value) && value.some((v) => typeof v === "object" && v !== null)) {
    value.forEach((v, i) => {
      leaves(v, [...path, String(i + 1)], out);
    });
  } else if (isObject(value)) {
    for (const [key, v] of Object.entries(value)) {
      if (!isRepeat(key)) leaves(v, [...path, word(key)], out);
    }
  } else {
    const name = path.filter(Boolean).join(" ");
    out.set(
      name.charAt(0).toUpperCase() + name.slice(1),
      Array.isArray(value) ? value.map(scalar).join(", ") || "none" : scalar(value),
    );
  }
  return out;
};

/** At most this many are written out. */
const SHOWN = 12;

const written = (names: ReadonlyArray<string>, of: ReadonlyMap<string, string>) => {
  const texts = names.flatMap((name) => {
    const text = of.get(name);
    return text === undefined || text === "" ? [] : [`${name} ${text}`];
  });
  if (texts.length === 0) return null;
  const more = texts.length - SHOWN;
  return `${texts.slice(0, SHOWN).join("; ")}${more > 0 ? `; and ${more} more` : ""}`;
};

/** What differs between two saves of a quote's inputs, or all of them when it was just made. */
export const quoteInputsChange = (
  before: unknown,
  after: unknown,
): { readonly before: string | null; readonly after: string | null } => {
  const was = isObject(before) ? leaves(before) : new Map<string, string>();
  const now = isObject(after) ? leaves(after) : new Map<string, string>();
  const names = [...new Set([...was.keys(), ...now.keys()])].filter(
    (name) => was.get(name) !== now.get(name),
  );
  return { before: written(names, was), after: written(names, now) };
};
