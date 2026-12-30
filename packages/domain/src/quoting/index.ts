import type { QuoteTypeId } from "../Quote.ts";
import { applyMinimumPerBreak, emptyResult } from "./common.ts";
import { withOneTimeCharges } from "./one-time.ts";
import { withPiecesPerPallet } from "./pallet-quantity.ts";
import {
  diecutEngine,
  padEngine,
  slottedEngine,
  specialtyEngine,
  trayEngine,
  wrapEngine,
} from "./types/boxes.ts";
import { customEngine } from "./types/custom.ts";
import { customLaminationEngine } from "./types/custom-lamination.ts";
import { kittingEngine } from "./types/kitting.ts";
import { laminationEngine } from "./types/lamination.ts";
import { partitionEngine } from "./types/partition.ts";
import { sheeterEngine } from "./types/sheeter.ts";
import type {
  BaseInputs,
  CalcResult,
  QuoteDescription,
  QuoteEngine,
  QuotingContext,
} from "./types.ts";

export * from "./board.ts";
export * from "./board-breaks.ts";
export * from "./board-list.ts";
export * from "./common.ts";
export * from "./join.ts";
export * from "./new-tooling.ts";
export * from "./one-time.ts";
export * from "./pallet.ts";
export * from "./pallet-quantity.ts";
export * from "./pallet-type.ts";
export * from "./spec-costing.ts";
export * from "./stock-sheet-prices.ts";
export * from "./stock-sheets.ts";
export * from "./types/boxes.ts";
export * from "./types/custom.ts";
export * from "./types/custom-lamination.ts";
export * from "./types/kitting.ts";
export * from "./types/lamination.ts";
export * from "./types/partition.ts";
export * from "./types/sheeter.ts";
export type * from "./types.ts";

/**
 * The quoting engine (docs/quoting.md): one `QuoteEngine` per quote type, pure TypeScript,
 * run by the web app for the live price table and by the server on save.
 */
// biome-ignore lint/suspicious/noExplicitAny: each engine has its own inputs type.
export const QUOTE_ENGINES: Readonly<Record<QuoteTypeId, QuoteEngine<any>>> = {
  slotted: withOneTimeCharges(slottedEngine),
  pad: withOneTimeCharges(padEngine),
  tray: withOneTimeCharges(trayEngine),
  wrap: withOneTimeCharges(wrapEngine),
  specialty: withOneTimeCharges(specialtyEngine),
  diecut: withOneTimeCharges(diecutEngine),
  partition: withOneTimeCharges(partitionEngine),
  sheeter: withPiecesPerPallet(withOneTimeCharges(sheeterEngine)),
  lamination: withPiecesPerPallet(withOneTimeCharges(laminationEngine)),
  custom_lamination: withPiecesPerPallet(withOneTimeCharges(customLaminationEngine)),
  kitting: withPiecesPerPallet(withOneTimeCharges(kittingEngine)),
  custom: withPiecesPerPallet(withOneTimeCharges(customEngine)),
};

export const quoteEngine = (id: QuoteTypeId): QuoteEngine<BaseInputs> => QUOTE_ENGINES[id];

/** Every quote type, in picker order. */
export const quoteEngines = (): ReadonlyArray<QuoteEngine<BaseInputs>> =>
  Object.values(QUOTE_ENGINES).sort((a, b) => a.order - b.order);

/** Rate tables by key, each with the types that share it. */
export const ratesKeys = (): ReadonlyArray<{
  key: string;
  types: ReadonlyArray<QuoteEngine<BaseInputs>>;
}> => {
  const out = new Map<string, Array<QuoteEngine<BaseInputs>>>();
  for (const e of quoteEngines()) out.set(e.ratesKey, [...(out.get(e.ratesKey) ?? []), e]);
  return [...out].map(([key, types]) => ({ key, types }));
};

export interface QuoteRun {
  readonly inputs: BaseInputs;
  readonly result: CalcResult;
  readonly description: QuoteDescription;
}

/**
 * Normalizes and prices a quote. Never throws: an engine bug comes back as a warning on an
 * empty result, so a bad quote can still be opened and fixed.
 */
export const runQuote = (id: QuoteTypeId, rawInputs: unknown, ctx: QuotingContext): QuoteRun => {
  const engine = quoteEngine(id);
  let inputs: BaseInputs;
  try {
    inputs = engine.normalize(rawInputs, ctx);
  } catch (e) {
    inputs = engine.defaults(ctx);
    return {
      inputs,
      result: emptyResult(`Could not read the quote's inputs: ${String(e)}`),
      description: { title: engine.title, dims: null, dimsAre: null, lines: [], boardLabel: null },
    };
  }
  let result: CalcResult;
  try {
    result = applyMinimumPerBreak(engine.calc(inputs, ctx), ctx.settings.minBreakValue);
  } catch (e) {
    result = emptyResult(`Could not price this quote: ${String(e)}`);
  }
  let description: QuoteDescription;
  try {
    description = engine.describe(inputs, ctx);
  } catch {
    description = { title: engine.title, dims: null, dimsAre: null, lines: [], boardLabel: null };
  }
  return { inputs, result, description };
};
