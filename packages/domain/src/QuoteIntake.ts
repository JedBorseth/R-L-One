import * as Schema from "effect/Schema";
import { sizeAsked } from "./Inches.ts";
import type { BaseInputs } from "./quoting/types.ts";

const Text = (max: number) => Schema.String.pipe(Schema.check(Schema.isMaxLength(max)));
const Pieces = Schema.Int.check(Schema.isGreaterThan(0), Schema.isLessThanOrEqualTo(100_000_000));
const Inches = Schema.Number.pipe(
  Schema.check(Schema.isGreaterThan(0), Schema.isLessThanOrEqualTo(1000)),
);

/**
 * What to ask when somebody wants a price. Every field is optional: the call may only give a
 * size. A quote started from the request takes what fits its form, and the rest goes to its
 * internal notes (`intakeNotes`).
 */
export const QuoteIntake = Schema.Struct({
  /** Inside size, inches. */
  length: Schema.optionalKey(Inches),
  width: Schema.optionalKey(Inches),
  depth: Schema.optionalKey(Inches),
  board: Schema.optionalKey(Text(200)),
  /** Pieces wanted first, and on the orders after it. */
  firstQuantity: Schema.optionalKey(Pieces),
  futureQuantity: Schema.optionalKey(Pieces),
  print: Schema.optionalKey(Text(200)),
  /** What goes in it, and how heavy that is. */
  use: Schema.optionalKey(Text(500)),
  weight: Schema.optionalKey(Text(100)),
  /** What limits delivery: no dock, a small truck, pallet height, hours. */
  deliveryLimits: Schema.optionalKey(Text(500)),
  budget: Schema.optionalKey(Text(100)),
  /** What they pay now. */
  currentPrice: Schema.optionalKey(Text(100)),
  /** One order, or one that repeats. */
  repeat: Schema.optionalKey(Schema.Literals(["one_time", "repeat"])),
});
export type QuoteIntake = typeof QuoteIntake.Type;

export const INTAKE_REPEAT_LABELS = { one_time: "One time", repeat: "Repeat" } as const;

/** "12 × 10 × 8 in": the sides given, or null with none. */
export const intakeSizeText = (intake: QuoteIntake): string | null => {
  const sides = [
    ["L", intake.length],
    ["W", intake.width],
    ["D", intake.depth],
  ] as const;
  const given = sides.filter(([, v]) => v !== undefined);
  if (given.length === 0) return null;
  return given.length === 3 || (given.length === 2 && intake.depth === undefined)
    ? `${given.map(([, v]) => v).join(" × ")} in`
    : `${given.map(([side, v]) => `${side} ${v}`).join(", ")} in`;
};

/** What was answered, as label and text, in the order it is asked. */
export const intakeLines = (
  intake: QuoteIntake,
): ReadonlyArray<{ readonly label: string; readonly text: string }> => {
  const pieces = (n: number | undefined) => (n === undefined ? undefined : n.toLocaleString("en"));
  const all: ReadonlyArray<readonly [string, string | null | undefined]> = [
    ["Size", intakeSizeText(intake)],
    ["Board", intake.board],
    ["First quantity", pieces(intake.firstQuantity)],
    ["Later quantity", pieces(intake.futureQuantity)],
    ["Print", intake.print],
    ["Used for", intake.use],
    ["Weight", intake.weight],
    ["Delivery limits", intake.deliveryLimits],
    ["Budget", intake.budget],
    ["Pays now", intake.currentPrice],
    ["Orders", intake.repeat === undefined ? undefined : INTAKE_REPEAT_LABELS[intake.repeat]],
  ];
  return all.flatMap(([label, text]) =>
    text === undefined || text === null || text.trim() === "" ? [] : [{ label, text }],
  );
};

/** The intake with blank text dropped, as it is kept. */
export const cleanIntake = (intake: QuoteIntake): QuoteIntake =>
  Object.fromEntries(
    Object.entries(intake)
      .map(([k, v]) => [k, typeof v === "string" ? v.trim() : v] as const)
      .filter(([, v]) => v !== "" && v !== undefined),
  ) as QuoteIntake;

/** Words that name a one-piece mailer rather than a tray. */
const MAILER = /\bmailers?\b|tuck[- ]?(?:top|front)|\broll[- ]?end\b.*\btuck\b|\bpizza\b/i;

/**
 * A quote type's starting inputs with the size and quantities asked for. Only fields the type's
 * own form has are filled (`L`, `W` and `D`, which a partition keeps as its height `H`), so a type
 * sized another way keeps its defaults; the size is in the quote's internal notes either way.
 * `asked` is every quantity wanted, for a request that gave more than a first and a later one.
 * Die cut work starts as a flat blank, which has no depth: with one asked for it opens as a tray
 * (a mailer when `words`, the request's title and details, say so) at the three sizes.
 */
export const withIntake = <I extends BaseInputs>(
  inputs: I,
  intake: QuoteIntake,
  asked: ReadonlyArray<number> = [],
  words = "",
): I => {
  const own = inputs as unknown as Readonly<Record<string, unknown>>;
  const out: Record<string, unknown> = {};
  const sides = [
    ["L", intake.length],
    ["W", intake.width],
    ["D", intake.depth],
  ] as const;
  // A box has its size on the quote itself, a custom quote under `dims`.
  const dims = own.dims as Readonly<Record<string, unknown>> | undefined;
  const sized: Record<string, unknown> = {};
  for (const [key, value] of sides) {
    if (value === undefined) continue;
    if (typeof own[key] === "number") out[key] = value;
    else if (key === "D" && typeof own.H === "number") out.H = value;
    else if (typeof dims?.[key] === "number") sized[key] = value;
  }
  if (own.dcShape === "flat" && intake.depth !== undefined) {
    out.dcShape = MAILER.test(words) ? "mailer" : "rotray";
  }
  if (Object.keys(sized).length > 0) out.dims = { ...dims, ...sized };
  const quantities = [
    ...new Set(
      [intake.firstQuantity, intake.futureQuantity, ...asked].filter((q) => q !== undefined),
    ),
  ].sort((a, b) => a - b);
  if (quantities.length > 0 && inputs.columns?.mode === "qty") {
    out.columns = { ...inputs.columns, values: quantities };
  }
  return { ...inputs, ...out };
};

/**
 * What a customer asked for on their status page, as an intake: the size when it reads as one
 * (`sizeAsked`) and the print. Their quantities go beside it.
 */
export const customerIntake = (request: {
  readonly dimensions: string;
  readonly colours: string;
}): QuoteIntake => {
  const size = sizeAsked(request.dimensions);
  return cleanIntake({
    ...(size === null
      ? {}
      : {
          length: size.length,
          width: size.width,
          ...(size.depth === null ? {} : { depth: size.depth }),
        }),
    print: request.colours,
  });
};
