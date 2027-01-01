import type { QuoteTypeId } from "../Quote.ts";
import { num, unitPriceText } from "./common.ts";
import { COUNT_AND_BAND, extraFloorNotes } from "./route-notes.ts";
import { machineCalc } from "./types/boxes/rates.ts";
import { boxesRatesOf } from "./types/boxes.ts";
import type { BaseInputs, PriceExtra, QuotingContext } from "./types.ts";

/**
 * The extras every quote type offers at the Boxes rates' prices (docs/quoting.md, "Extras"):
 * handholes, and count & band. Some types price one in their own calculation and keep it in a
 * field of their own (`ownField`), so an older quote reads and prices as it was saved; every
 * other type keeps its ticks in `BaseInputs.rateExtras`, priced by `withPriceExtras`.
 */

export const BAND_EXTRA = "band";
export const HAND_HOLES_EXTRA = "handholes";

type Fields = Readonly<Record<string, unknown>>;

const flagsOf = (inputs: Fields): Fields =>
  typeof inputs.extras === "object" && inputs.extras !== null && !Array.isArray(inputs.extras)
    ? (inputs.extras as Fields)
    : {};

/** The field a type's own calculation prices an extra from; null when it has none. */
const ownField = (
  type: QuoteTypeId,
  key: string,
  inputs: Fields,
): "extras" | "band" | "handHoles" | null => {
  switch (type) {
    case "slotted":
    case "tray":
    case "wrap":
    case "specialty":
      return key === BAND_EXTRA ? null : "extras";
    case "pad":
      return key === BAND_EXTRA ? "band" : null;
    case "lamination":
      return key === HAND_HOLES_EXTRA && inputs.sizeBy !== "blank" ? "handHoles" : null;
    default:
      return null;
  }
};

/** Pieces of one product a hand hole goes through: both of a laminated box, each layer. */
const piecesCut = (type: QuoteTypeId, inputs: Fields): number =>
  type === "lamination"
    ? 2
    : type === "custom_lamination" && Array.isArray(inputs.layers)
      ? Math.max(1, inputs.layers.length)
      : 1;

/** Tolerant read of the ticks, less any the type's own calculation prices. */
export const readRateExtras = (
  raw: unknown,
  type: QuoteTypeId,
  inputs: BaseInputs,
): ReadonlyArray<string> =>
  Array.isArray(raw)
    ? [...new Set(raw.filter((k): k is string => typeof k === "string"))].filter(
        (k) => ownField(type, k, inputs as unknown as Fields) === null,
      )
    : [];

/** $ of set-up for an extra, at the Jumbo's wage as a box quote charges it. */
const setupOf = (setupMin: number, ctx: QuotingContext): number => {
  const jumbo = boxesRatesOf(ctx).machines.find((m) => m.key === "jumbo");
  return jumbo ? (num(setupMin) / 60) * machineCalc(jumbo, ctx.settings).totalWages : 0;
};

/**
 * The ticked extras as lines of the unit price: the rate a piece and its set-up once an order, at
 * the break's gross profit. Count & band goes in the price as it is, as it does on a pad.
 */
export const rateExtraLines = (
  type: QuoteTypeId,
  inputs: BaseInputs,
  ctx: QuotingContext,
): ReadonlyArray<PriceExtra> => {
  const ticked = inputs.rateExtras ?? [];
  if (ticked.length === 0) return [];
  const R = boxesRatesOf(ctx);
  const pieces = piecesCut(type, inputs as unknown as Fields);
  return ticked.flatMap((key): ReadonlyArray<PriceExtra> => {
    if (key === BAND_EXTRA) {
      return [
        {
          kind: "outside",
          label: "Count & band",
          cost: num(R.bandPerPc),
          per: "piece",
          markup: false,
        },
      ];
    }
    const x = R.extras[key];
    if (!x) return [];
    return [
      {
        kind: "outside",
        label: pieces > 1 ? `${x.label}, ${pieces} pieces` : x.label,
        cost: num(x.perPc) * pieces,
        per: "piece",
        markup: true,
        shipping: setupOf(x.setupMin, ctx) * pieces,
      },
    ];
  });
};

/** How the ticked extras read on the customer's copy. */
export const rateExtraWords = (inputs: BaseInputs, ctx: QuotingContext): ReadonlyArray<string> => {
  const ticked = inputs.rateExtras ?? [];
  const R = boxesRatesOf(ctx);
  const named = ticked.flatMap((k) => (R.extras[k] ? [R.extras[k].label.toLowerCase()] : []));
  return [
    ...(named.length > 0 ? [`With ${named.join(", ")}`] : []),
    ...(ticked.includes(BAND_EXTRA) ? ["Counted and banded"] : []),
  ];
};

/**
 * What the ticks (`BaseInputs.rateExtras`) tell the floor. Hand holes are left out: the item has a
 * field for them. Any other extra on the rates has none, so a note is all that says it.
 */
export const tickedFloorNotes = (
  ticked: ReadonlyArray<string>,
  ctx: QuotingContext,
): ReadonlyArray<string> => [
  ...extraFloorNotes((key) => ticked.includes(key), boxesRatesOf(ctx).extras),
  ...(ticked.includes(BAND_EXTRA) ? [COUNT_AND_BAND] : []),
];

/** One of the extras as the quote's form shows it. */
export interface ExtraTick {
  readonly key: string;
  readonly label: string;
  readonly on: boolean;
  /** What it adds: "$0.050/pc + 10 min set-up". */
  readonly rate: string;
  /** What has to be ticked before it can be. */
  readonly needs?: string;
  /** On the quote, but not in its price: a Custom quote saved when hand holes were only noted. */
  readonly unpriced?: true;
}

/** Every extra with a rate, the same list on every quote type. */
export const extraTicks = (
  type: QuoteTypeId,
  inputs: BaseInputs,
  ctx: QuotingContext,
): ReadonlyArray<ExtraTick> => {
  const R = boxesRatesOf(ctx);
  const fields = inputs as unknown as Fields;
  const machines = (fields.machines ?? {}) as Fields;
  const onJumbo = machines.jumbo === true || machines.jumboprint === true;
  const ticked = inputs.rateExtras ?? [];
  const isOn = (key: string) => {
    const own = ownField(type, key, fields);
    if (own === null) return ticked.includes(key);
    return own === "extras" ? flagsOf(fields)[key] === true : fields[own] === true;
  };
  return [
    ...Object.entries(R.extras).map(([key, x]): ExtraTick => {
      const noted = type === "custom" && key === HAND_HOLES_EXTRA && fields.handHoles === true;
      const priced = isOn(key);
      return {
        key,
        label: x.label,
        on: priced || noted,
        rate: `${unitPriceText(x.perPc)}/pc + ${x.setupMin} min set-up`,
        ...(x.jumboOnly && ownField(type, key, fields) === "extras" && !onJumbo
          ? { needs: "tick Jumbo plain or Jumbo printing" }
          : {}),
        ...(noted && !priced ? { unpriced: true as const } : {}),
      };
    }),
    {
      key: BAND_EXTRA,
      label: "Count & band",
      on: isOn(BAND_EXTRA),
      rate: `${unitPriceText(R.bandPerPc)}/pc`,
    },
  ];
};

/** The inputs with an extra ticked or not, wherever their type keeps it. */
export const withExtraTick = <I extends BaseInputs>(
  type: QuoteTypeId,
  inputs: I,
  key: string,
  on: boolean,
): I => {
  const { rateExtras, ...kept } = inputs;
  const others = (rateExtras ?? []).filter((k) => k !== key);
  const rest: Record<string, unknown> = { ...kept };
  if (key === HAND_HOLES_EXTRA) delete rest.handHoles;
  const own = ownField(type, key, rest);
  if (own === "extras") rest.extras = { ...flagsOf(rest), [key]: on };
  else if (own === "band") rest.band = on;
  else if (own === "handHoles") {
    if (on) rest.handHoles = true;
  } else if (on) others.push(key);
  return { ...rest, ...(others.length > 0 ? { rateExtras: others } : {}) } as unknown as I;
};
