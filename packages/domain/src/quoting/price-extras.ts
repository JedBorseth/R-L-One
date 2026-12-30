import { marginOf, num, numOr, priceFromMargin, r2, unitPriceText } from "./common.ts";
import type {
  BaseInputs,
  CalcColumn,
  CalcResult,
  CalcRow,
  PriceExtra,
  QuoteEngine,
  QuotingContext,
  SpecDraft,
} from "./types.ts";

/**
 * Outside work and bought-in parts in the unit price (docs/quoting.md, "Outside work and
 * bought-in parts"): a coating a supplier puts on, a handle or foam bought in and resold. Each is
 * a cost per piece or per order, in CAD or US$, with its shipping in, and either marked up (at its
 * own gross profit or the break's) or passed on at cost.
 */

export const MAX_PRICE_EXTRAS = 8;
export const PRICE_EXTRA_LABEL_MAX = 60;
export const PRICE_EXTRA_SUPPLIER_MAX = 60;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** What an extra is called when nobody has named it. */
export const priceExtraLabel = (extra: Pick<PriceExtra, "kind" | "label">): string =>
  extra.label.trim() || (extra.kind === "outside" ? "Outside work" : "Bought-in part");

/** With who it comes from: "Foam insert, from ZZ Foam". */
const labelFrom = (x: PriceExtra): string =>
  `${priceExtraLabel(x)}${x.supplier?.trim() ? `, from ${x.supplier.trim()}` : ""}`;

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
          per: x.per === "order" ? "order" : "piece",
          markup: x.markup !== false,
          ...(typeof x.supplier === "string" && x.supplier.trim()
            ? { supplier: x.supplier.slice(0, PRICE_EXTRA_SUPPLIER_MAX) }
            : {}),
          ...(x.currency === "USD" ? { currency: "USD" as const } : {}),
          ...(numOr(x.gpPct, -1) >= 0 ? { gpPct: Math.min(95, numOr(x.gpPct, 0)) } : {}),
          ...(num(x.shipping) > 0 ? { shipping: num(x.shipping) } : {}),
        }))
    : [];

/** An extra in CAD, US$ converted at the quote's buying rate. */
const inCad = (x: PriceExtra, ctx: QuotingContext): PriceExtra => {
  const fx = x.currency === "USD" ? num(ctx.settings.fxUSDCAD) || 1 : 1;
  return { ...x, cost: x.cost * fx, shipping: num(x.shipping) * fx };
};

/** An extra's CAD cost for one piece of a run of `qty`, its shipping spread over the run. */
const costPerPiece = (x: PriceExtra, qty: number): number =>
  qty > 0
    ? (x.per === "piece" ? x.cost : x.cost / qty) + num(x.shipping) / qty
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
const reprice = (note: string, prices: ReadonlyArray<number>): string => {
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
  const cost = x.per === "piece" ? String(x.cost) : r2(x.cost).toFixed(2);
  const shipping = num(x.shipping) > 0 ? `, ${sign}${r2(num(x.shipping)).toFixed(2)} shipping` : "";
  return `${labelFrom(x)}: ${sign}${cost} per ${x.per}${shipping}`;
};

/** `engine` with the list of extras every quote type takes. */
export const withPriceExtras = <I extends BaseInputs>(engine: QuoteEngine<I>): QuoteEngine<I> => ({
  ...engine,
  normalize: (raw, ctx) => {
    const inputs = engine.normalize(raw, ctx);
    const list = readExtras(isRecord(raw) ? raw.priceExtras : undefined);
    return list.length === 0 ? inputs : { ...inputs, priceExtras: list };
  },
  calc: (inputs, ctx): CalcResult => {
    const result = engine.calc(inputs, ctx);
    // A row nobody has priced yet adds nothing.
    const extras = (inputs.priceExtras ?? [])
      .filter((x) => x.cost > 0 || num(x.shipping) > 0)
      .map((x) => inCad(x, ctx));
    if (extras.length === 0) return result;
    const columns = result.columns.map((c) => withExtras(c, extras));
    const byKey = new Map(columns.map((c) => [c.key, c]));
    const rows: ReadonlyArray<CalcRow> = [
      ...result.rows,
      ...extras.map(
        (x, i): CalcRow => ({
          key: `px${i}`,
          label: rowLabel(x),
          fmt: "money4",
          ...(i === 0 ? { section: "Outside work and bought-in parts" } : {}),
        }),
      ),
      { key: "pxCost", label: "Total cost with these", fmt: "money4" },
      { key: "pxPrice", label: "Selling price with these", fmt: "money4", strong: true },
    ];
    return {
      ...result,
      columns,
      rows,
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
  toSpec: (inputs, column, ctx): SpecDraft => {
    const draft = engine.toSpec(inputs, column, ctx);
    const extras = inputs.priceExtras ?? [];
    if (extras.length === 0) return draft;
    return {
      ...draft,
      jobNotes: [
        ...draft.jobNotes,
        "Outside work and bought-in parts priced:",
        ...extras.map(noteOf),
      ],
      outsideWork: [
        ...(draft.outsideWork ?? []),
        ...extras.map((x) => ({ kind: x.kind, label: labelFrom(x) })),
      ],
    };
  },
});
