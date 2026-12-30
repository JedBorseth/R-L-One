import { ceilInt, clone, columnLabel, intText, normalizeColumns, num } from "./common.ts";
import { quoteBoards } from "./quote-boards.ts";
import { boxesRatesOf } from "./types/boxes.ts";
import type { BaseInputs, CalcColumn, ColumnsInput, QuoteEngine, QuotingContext } from "./types.ts";

/**
 * Breaks by MSF (docs/quoting.md, "Breaks by MSF"): the bands board is bought in. The box types,
 * partitions and roll stock sheets price them in their engines; `withMsfBands` gives them to the
 * types made of several boards, by the one the job takes most of. A band's quantity is rounded
 * up, so the order reaches the band its price is for.
 */

/** A new quote's bands, from Setup: the small-run column and each band, in sq ft. */
export const msfBandColumns = (ctx: QuotingContext): ColumnsInput => ({
  mode: "sqft",
  values: [...ctx.settings.msfBands].sort((a, b) => a - b).map((msf) => Math.round(msf * 1000)),
  small: { show: true, qty: SMALL_RUN_QTY },
});

/** The quantity the small-run column starts at. */
export const SMALL_RUN_QTY = 20;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Enough units that whole sheets round to almost nothing. */
const PROBE_QTY = 100_000;

/** MSF of the board a column takes most of; 0 when it takes none. */
const mostMsf = <I extends BaseInputs>(
  engine: QuoteEngine<I>,
  inputs: I,
  col: CalcColumn,
): number => {
  const priced = quoteBoards(engine.id, inputs).map((b) => num(b.columnOf(col).msf));
  const bought = col.orderSheets.map((s) => s.msf);
  return Math.max(0, ...priced, ...bought);
};

export interface MsfBandOptions<I> {
  /** Sq ft of board in one unit, on a type that buys none itself (a kit). */
  readonly sqftPerUnit?: (inputs: I) => number;
  /** What to enter when no board says how many units a band takes. */
  readonly missing: string;
}

/** `engine`, which prices quantities, with breaks by MSF as well. */
export const withMsfBands = <I extends BaseInputs>(
  engine: QuoteEngine<I>,
  opts: MsfBandOptions<I>,
): QuoteEngine<I> => ({
  ...engine,
  columnModes: [...engine.columnModes, "sqft"],
  normalize: (raw, ctx) => {
    const inputs = engine.normalize(raw, ctx);
    const columns = isRecord(raw) ? raw.columns : undefined;
    return isRecord(columns) && columns.mode === "sqft"
      ? { ...inputs, columns: normalizeColumns(columns, msfBandColumns(ctx)) }
      : inputs;
  },
  calc: (inputs, ctx) => {
    if (inputs.columns.mode !== "sqft") return engine.calc(inputs, ctx);
    const price = (values: ReadonlyArray<number>, gpByCol: BaseInputs["gpByCol"]) =>
      engine.calc({ ...inputs, gpByCol: gpByCol ?? {}, columns: { mode: "qty", values } }, ctx);
    const msfAt = (qty: number): number => {
      if (opts.sqftPerUnit) return (qty * opts.sqftPerUnit(inputs)) / 1000;
      const col = price([qty], undefined).columns[0];
      return col ? mostMsf(engine, inputs, col) : 0;
    };
    const perUnit = (msfAt(PROBE_QTY) * 1000) / PROBE_QTY;
    const { small, values } = inputs.columns;
    const smallCol = {
      key: "small",
      label: `<${intText(num(boxesRatesOf(ctx).smallSqft))} sq ft`,
      band: null as number | null,
      qty: Math.max(1, Math.round(num(small?.qty) || SMALL_RUN_QTY)),
    };
    const bands = [...new Set(values.map(num).filter((v) => v > 0))]
      .sort((a, b) => a - b)
      .flatMap((sqft) => {
        if (!(perUnit > 0)) return [];
        let qty = Math.max(1, ceilInt(sqft / perUnit));
        // Set-up spoilage and whole sheets make a short run take more board a unit.
        for (let i = 0; i < 4; i++) {
          const next = Math.max(1, ceilInt((qty * sqft) / (msfAt(qty) * 1000)));
          if (next === qty) break;
          qty = next;
        }
        const reaches = (q: number) => msfAt(q) * 1000 >= sqft - 1e-6;
        for (let i = 0; i < 5 && !reaches(qty); i++) qty += 1;
        for (let i = 0; i < 5 && qty > 1 && reaches(qty - 1); i++) qty -= 1;
        return [{ key: `s${sqft}`, label: columnLabel("sqft", sqft), band: sqft, qty }];
      });
    const plan = [...(small && small.show !== false ? [smallCol] : []), ...bands];
    const gpByCol: Record<string, number> = {};
    for (const p of plan) {
      const gp = inputs.gpByCol?.[p.key];
      if (gp !== undefined) gpByCol[`q${p.qty}`] ??= gp;
    }
    const result = price(
      plan.map((p) => p.qty),
      gpByCol,
    );
    return {
      ...result,
      columns: plan.flatMap((p) => {
        const col = result.columns.find((c) => c.qty === p.qty);
        if (!col) return [];
        const sqft = p.band ?? p.qty * perUnit;
        return [
          {
            ...col,
            key: p.key,
            label: p.label,
            sqft,
            msf: sqft / 1000,
            values: { ...col.values, bandQty: p.qty },
          },
        ];
      }),
      rows: [
        {
          key: "bandQty",
          label: `${(engine.unit[0] ?? "").toUpperCase()}${engine.unit.slice(1)} required`,
          fmt: "int",
          section: "Quantity",
        },
        // The engine's own first section would head a second "Quantity".
        ...result.rows.map((r) => {
          if (r.section !== "Quantity") return r;
          const { section: _, ...row } = r;
          return row;
        }),
      ],
      nearBreaks: [],
      warnings: perUnit > 0 ? result.warnings : [...result.warnings, opts.missing],
    };
  },
});

/** The columns a type starts at in a mode, for the editor's switch between them. */
export const startingColumns = (
  mode: ColumnsInput["mode"],
  qtyValues: ReadonlyArray<number>,
  ctx: QuotingContext,
): ColumnsInput => (mode === "sqft" ? msfBandColumns(ctx) : { mode, values: clone(qtyValues) });
