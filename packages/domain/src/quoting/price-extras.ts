import type { QuoteTypeId } from "../Quote.ts";
import { intText, marginOf, num, numOr, priceFromMargin, r2, unitPriceText } from "./common.ts";
import {
  HAND_HOLES_EXTRA,
  rateExtraLines,
  rateExtraWords,
  readRateExtras,
  tickedFloorNotes,
} from "./rate-extras.ts";
import type {
  BaseInputs,
  CalcColumn,
  CalcResult,
  CalcRow,
  PriceExtra,
  QuoteDescription,
  QuotedOutsideWork,
  QuoteEngine,
  QuotingContext,
  SpecDraft,
  SpecPieceDraft,
} from "./types.ts";

/**
 * Outside work and bought-in parts in the unit price (docs/quoting.md, "Outside work and
 * bought-in parts"): a coating a supplier puts on, a handle or foam bought in and resold. Each is
 * a cost per piece or per order, in CAD or US$, with its shipping in, and either marked up (at its
 * own gross profit or the break's) or passed on at cost. The extras with a rate, such as handholes
 * (`rate-extras.ts`), are priced with them on the types whose own calculation has none.
 */

export const MAX_PRICE_EXTRAS = 16;
/** Prices by quantity on one extra. */
export const MAX_EXTRA_COSTS = 12;
export const PRICE_EXTRA_LABEL_MAX = 60;
export const PRICE_EXTRA_SUPPLIER_MAX = 60;

/** What "Add an extra" offers, the same on every quote type: what each starts as. The cost is typed. */
export const PRICE_EXTRA_CHOICES: ReadonlyArray<
  { readonly text: string } & Pick<PriceExtra, "kind" | "label" | "per">
> = [
  { text: "Outside work", kind: "outside", label: "", per: "piece" },
  { text: "Bought-in part", kind: "bought_in", label: "", per: "piece" },
  { text: "Hot-melt glue", kind: "bought_in", label: "Hot-melt glue", per: "piece" },
  { text: "Tape", kind: "bought_in", label: "Tape", per: "piece" },
  { text: "Ink", kind: "bought_in", label: "Ink", per: "order" },
  { text: "Printed label", kind: "bought_in", label: "Printed label", per: "piece" },
];

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** What an extra is called when nobody has named it. */
export const priceExtraLabel = (extra: Pick<PriceExtra, "kind" | "label">): string =>
  extra.label.trim() || (extra.kind === "outside" ? "Outside work" : "Bought-in part");

/** The words that say which of the outside processes RL One starts with a label is. */
const PROCESS_WORDS: ReadonlyArray<readonly [RegExp, string]> = [
  // Carriage and duty are money, not a step.
  [/freight|deliver|shipping|courier|broker|dut(y|ies)\b|customs/i, ""],
  [/lamin|mount/i, "LAMINATE"],
  [/die[ -]?cut/i, "DIECUT"],
  [/print|litho|label/i, "PRINT"],
  [/glu(e|ing)/i, "GLUE"],
  [/assembl|hand work/i, "ASSY"],
];

/** The outside process an extra is a step of: as picked, else as its name reads; "" for none. */
export const outsideProcessOf = (x: Pick<PriceExtra, "kind" | "label" | "process">): string =>
  x.kind !== "outside"
    ? ""
    : (x.process ?? PROCESS_WORDS.find(([words]) => words.test(x.label))?.[1] ?? "OTHER");

/** The step an outside extra is, with what it was quoted at. */
const stepOf = (x: PriceExtra): QuotedOutsideWork | undefined => {
  const process = outsideProcessOf(x);
  return process === ""
    ? undefined
    : {
        process,
        label: priceExtraLabel(x),
        supplier: x.supplier?.trim() ?? "",
        currency: x.currency ?? "CAD",
        per: x.per,
        cost: x.cost,
        ...(x.costs ? { costs: x.costs } : {}),
        shipping: num(x.shipping),
      };
};

/** With who it comes from: "Foam insert, from ZZ Foam". */
const labelFrom = (x: PriceExtra): string =>
  `${priceExtraLabel(x)}${x.supplier?.trim() ? `, from ${x.supplier.trim()}` : ""}`;

/** The prices by quantity of a stored extra, smallest first; nothing to spread when none. */
const readCosts = (raw: unknown): Pick<PriceExtra, "costs"> => {
  const costs = (Array.isArray(raw) ? raw.filter(isRecord) : [])
    .map((c) => ({ quantity: num(c.quantity), cost: Math.max(0, numOr(c.cost, 0)) }))
    .filter((c) => c.quantity > 0)
    .sort((a, b) => a.quantity - b.quantity)
    .slice(0, MAX_EXTRA_COSTS);
  return costs.length > 0 ? { costs } : {};
};

/** Tolerant read of a stored list; what is not said is left out, as it was saved. */
const readExtras = (raw: unknown): ReadonlyArray<PriceExtra> =>
  Array.isArray(raw)
    ? raw
        .filter(isRecord)
        .slice(0, MAX_PRICE_EXTRAS)
        .map((x) => ({
          kind: x.kind === "bought_in" ? "bought_in" : "outside",
          label: typeof x.label === "string" ? x.label.slice(0, PRICE_EXTRA_LABEL_MAX) : "",
          cost: Math.max(0, numOr(x.cost, 0)),
          ...readCosts(x.costs),
          per: x.per === "order" ? "order" : "piece",
          markup: x.markup !== false,
          ...(typeof x.supplier === "string" && x.supplier.trim()
            ? { supplier: x.supplier.slice(0, PRICE_EXTRA_SUPPLIER_MAX) }
            : {}),
          ...(x.currency === "USD" ? { currency: "USD" as const } : {}),
          ...(numOr(x.gpPct, -1) >= 0 ? { gpPct: Math.min(95, numOr(x.gpPct, 0)) } : {}),
          ...(num(x.shipping) > 0 ? { shipping: num(x.shipping) } : {}),
          ...(x.printed === true ? { printed: true as const } : {}),
          ...(typeof x.process === "string" ? { process: x.process.slice(0, 20) } : {}),
        }))
    : [];

/** An extra in CAD, US$ converted at the quote's buying rate. */
const inCad = (x: PriceExtra, ctx: QuotingContext): PriceExtra => {
  const fx = x.currency === "USD" ? num(ctx.settings.fxUSDCAD) || 1 : 1;
  return {
    ...x,
    cost: x.cost * fx,
    ...(x.costs ? { costs: x.costs.map((c) => ({ ...c, cost: c.cost * fx })) } : {}),
    shipping: num(x.shipping) * fx,
  };
};

/** An extra's cost for a run of `qty`: the supplier's price at the largest quantity it reaches. */
export const costAt = (x: Pick<PriceExtra, "cost" | "costs">, qty: number): number =>
  (x.costs?.findLast((c) => c.quantity <= qty) ?? x.costs?.[0] ?? x).cost;

/** The breaks a supplier's prices by quantity don't cover, and the price each is given. */
const costWarnings = (
  extras: ReadonlyArray<PriceExtra>,
  columns: ReadonlyArray<CalcColumn>,
): ReadonlyArray<string> =>
  extras.flatMap((x) => {
    const first = x.costs?.[0];
    if (!x.costs || !first) return [];
    const quoted = new Set(x.costs.map((c) => c.quantity));
    const off = columns
      .map((c) => c.qty)
      // A price each holds for more than its quantity; a price for the lot is for that lot only.
      .filter((q) => q > 0 && (q < first.quantity || (x.per === "order" && !quoted.has(q))));
    return off.length === 0
      ? []
      : [
          `${labelFrom(x)}: the supplier gave no price for ${off.map(intText).join(", ")}, so the nearest quantity's is used. Check it.`,
        ];
  });

/** An extra's CAD cost for one piece of a run of `qty`, its shipping spread over the run. */
const costPerPiece = (x: PriceExtra, qty: number): number =>
  qty > 0
    ? (x.per === "piece" ? costAt(x, qty) : costAt(x, qty) / qty) + num(x.shipping) / qty
    : x.per === "piece"
      ? x.cost
      : 0;

/** What the extras add to a piece's cost and price at a quantity and gross profit. */
const addedAt = (extras: ReadonlyArray<PriceExtra>, qty: number, gpPct: number) => {
  let cost = 0;
  let price = 0;
  for (const x of extras) {
    const each = costPerPiece(x, qty);
    const gp = Math.min(95, Math.max(0, num(x.gpPct ?? gpPct)));
    cost += each;
    price += x.markup ? priceFromMargin(each, gp) : each;
  }
  return { cost, price };
};

const withExtras = (col: CalcColumn, extras: ReadonlyArray<PriceExtra>): CalcColumn => {
  if (!(col.qty > 0)) return col;
  const add = addedAt(extras, col.qty, col.gpPct);
  const cost = col.costPerPc + add.cost;
  const price = col.pricePerPc + add.price;
  return {
    ...col,
    costPerPc: cost,
    pricePerPc: price,
    total: col.total + add.price * col.qty,
    marginPct: marginOf(price, cost),
    values: {
      ...col.values,
      ...Object.fromEntries(extras.map((x, i) => [`px${i}`, costPerPiece(x, col.qty)])),
      pxCost: cost,
      pxPrice: price,
    },
  };
};

/**
 * A near-break note says the price at the next break, then the price now: "... reach it at
 * $0.912/box vs $0.955." Both move by what the extras add.
 */
export const reprice = (note: string, prices: ReadonlyArray<number>): string => {
  let i = 0;
  return note.replace(/\$[\d,]+\.\d{3}/g, (was) => {
    const price = prices[i++];
    return price === undefined ? was : unitPriceText(price);
  });
};

/**
 * The extras and other costs somebody described on a Custom or Kitted quote, for the job notes:
 * those types do not ask whether each is outside work or a bought-in part.
 */
export const outsideWorkPart = (
  extras: ReadonlyArray<{ readonly desc: string }>,
): Pick<SpecDraft, "outsideWork"> => {
  const named = extras.map((x) => x.desc.trim()).filter((label) => label !== "");
  return named.length === 0
    ? {}
    : { outsideWork: named.map((label) => ({ kind: "extra" as const, label })) };
};

const rowLabel = (x: PriceExtra): string => {
  const margin = !x.markup
    ? ", at cost"
    : x.gpPct === undefined
      ? ""
      : `, at ${x.gpPct}% gross profit`;
  return `${labelFrom(x)}${x.per === "order" ? " (per order)" : ""}${margin}`;
};

const noteOf = (x: PriceExtra): string => {
  const sign = x.currency === "USD" ? "US$" : "$";
  const money = (v: number) => (x.per === "piece" ? String(v) : r2(v).toFixed(2));
  const shipping = num(x.shipping) > 0 ? `, ${sign}${r2(num(x.shipping)).toFixed(2)} shipping` : "";
  const cost = x.costs
    ? x.costs.map((c) => `${sign}${money(c.cost)} at ${intText(c.quantity)}`).join(", ")
    : `${sign}${money(x.cost)}`;
  return `${labelFrom(x)}: ${cost} per ${x.per}${shipping}`;
};

/**
 * A Custom quote for a part we only buy in and sell on has no style, size or board to describe:
 * what is sold is the part, not "Custom".
 */
const namedForPart = (d: QuoteDescription, extras: ReadonlyArray<PriceExtra>): QuoteDescription => {
  const part = extras.find((x) => x.kind === "bought_in" && x.label.trim() !== "");
  return part === undefined || d.title !== "Custom" || d.boardLabel !== null
    ? d
    : { ...d, title: part.label.trim(), lines: [part.label.trim(), ...d.lines.slice(1)] };
};

/**
 * The pieces of a kit its hand holes are cut in, which each job sheet says: every layer of a
 * laminated sheet, as they are priced (`rate-extras.ts`), and the box of a custom quote, its first
 * line.
 */
const withHandHoles = (
  type: QuoteTypeId,
  pieces: ReadonlyArray<SpecPieceDraft>,
): ReadonlyArray<SpecPieceDraft> =>
  pieces.map((p, i) =>
    type === "custom_lamination" || i === 0 ? { ...p, handHoles: "full_cut" as const } : p,
  );

/** `engine` with the list of extras every quote type takes. */
export const withPriceExtras = <I extends BaseInputs>(engine: QuoteEngine<I>): QuoteEngine<I> => ({
  ...engine,
  normalize: (raw, ctx) => {
    const inputs = engine.normalize(raw, ctx);
    const list = readExtras(isRecord(raw) ? raw.priceExtras : undefined);
    const ticked = readRateExtras(isRecord(raw) ? raw.rateExtras : undefined, engine.id, inputs);
    return {
      ...inputs,
      ...(ticked.length > 0 ? { rateExtras: ticked } : {}),
      ...(list.length > 0 ? { priceExtras: list } : {}),
    };
  },
  calc: (inputs, ctx): CalcResult => {
    const result = engine.calc(inputs, ctx);
    const priced = (x: PriceExtra) =>
      x.cost > 0 || x.costs?.some((c) => c.cost > 0) || num(x.shipping) > 0;
    // A row nobody has priced yet adds nothing, which is said until it has a cost.
    const free = (inputs.priceExtras ?? []).filter((x) => x.label.trim() !== "" && !priced(x));
    const unpriced =
      free.length === 0
        ? []
        : [
            `${free.map(priceExtraLabel).join(", ")}: no cost is entered, so the price leaves it out. Type what it costs, or take it off.`,
          ];
    const extras = [...rateExtraLines(engine.id, inputs, ctx), ...(inputs.priceExtras ?? [])]
      .filter(priced)
      .map((x) => inCad(x, ctx));
    if (extras.length === 0)
      return unpriced.length === 0
        ? result
        : { ...result, warnings: [...result.warnings, ...unpriced] };
    const columns = result.columns.map((c) => withExtras(c, extras));
    const byKey = new Map(columns.map((c) => [c.key, c]));
    const rows: ReadonlyArray<CalcRow> = [
      ...result.rows,
      ...extras.map(
        (x, i): CalcRow => ({
          key: `px${i}`,
          label: rowLabel(x),
          fmt: "money4",
          ...(i === 0 ? { section: "Extras" } : {}),
        }),
      ),
      { key: "pxCost", label: "Total cost with these", fmt: "money4" },
      { key: "pxPrice", label: "Selling price with these", fmt: "money4", strong: true },
    ];
    return {
      ...result,
      columns,
      rows,
      warnings: [...result.warnings, ...unpriced, ...costWarnings(extras, result.columns)],
      nearBreaks: result.nearBreaks.map((nb) => {
        const col = byKey.get(nb.columnKey);
        const price = nb.pricePerPc + addedAt(extras, nb.qty, col?.gpPct ?? 0).price;
        return {
          ...nb,
          pricePerPc: price,
          note: col ? reprice(nb.note, [price, col.pricePerPc]) : nb.note,
        };
      }),
      alternatives: result.alternatives.map((a) => ({
        ...a,
        pricePerPc: Object.fromEntries(
          Object.entries(a.pricePerPc).map(([key, price]) => {
            const col = byKey.get(key);
            return [key, col ? price + addedAt(extras, col.qty, col.gpPct).price : price];
          }),
        ),
      })),
    };
  },
  describe: (inputs, ctx) => {
    const extras = inputs.priceExtras ?? [];
    const d = namedForPart(engine.describe(inputs, ctx), extras);
    const printed = extras.filter((x) => x.printed && priceExtraLabel(x) !== d.title);
    const words = [
      ...rateExtraWords(inputs, ctx),
      ...(printed.length > 0 ? [`Includes: ${printed.map(priceExtraLabel).join(", ")}`] : []),
    ];
    return words.length === 0 ? d : { ...d, lines: [...d.lines, ...words] };
  },
  toSpec: (inputs, column, ctx): SpecDraft => {
    const draft = engine.toSpec(inputs, column, ctx);
    const ticked = inputs.rateExtras ?? [];
    const extras = inputs.priceExtras ?? [];
    const holes = ticked.includes(HAND_HOLES_EXTRA) || draft.handHoles !== undefined;
    if (extras.length === 0 && ticked.length === 0 && !holes) return draft;
    const floor = tickedFloorNotes(ticked, ctx);
    return {
      ...draft,
      ...(floor.length > 0 ? { floorNotes: [...(draft.floorNotes ?? []), ...floor] } : {}),
      ...(ticked.includes(HAND_HOLES_EXTRA) ? { handHoles: "full_cut" as const } : {}),
      ...(holes && draft.kit
        ? { kit: { ...draft.kit, pieces: withHandHoles(engine.id, draft.kit.pieces) } }
        : {}),
      jobNotes: [
        ...draft.jobNotes,
        ...(extras.length > 0
          ? ["Outside work and bought-in parts priced:", ...extras.map(noteOf)]
          : []),
      ],
      ...(extras.length > 0
        ? {
            outsideWork: [
              ...(draft.outsideWork ?? []),
              ...extras.map((x) => {
                const step = stepOf(x);
                return { kind: x.kind, label: labelFrom(x), ...(step ? { step } : {}) };
              }),
            ],
          }
        : {}),
    };
  },
});
