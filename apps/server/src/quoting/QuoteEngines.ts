import type { QuoteTypeId } from "@rl-one/domain";
import {
  applyMinimumPerBreak,
  atTodaysRates,
  type BaseInputs,
  type CalcColumn,
  type CalcResult,
  emptyResult,
  QUOTE_ENGINES,
  type QuoteDescription,
  type QuoteEngine,
  type QuotingContext,
  type SpecDraft,
} from "@rl-one/domain/quoting";
import * as Context from "effect/Context";
import * as Layer from "effect/Layer";

// biome-ignore lint/suspicious/noExplicitAny: each engine has its own inputs type.
export type EngineRegistry = Readonly<Record<QuoteTypeId, QuoteEngine<any>>>;

/** A quote run: normalized inputs, the engine's result and its description. */
export interface EngineRun {
  readonly inputs: BaseInputs;
  readonly result: CalcResult;
  readonly description: QuoteDescription;
}

const fallbackDescription = (engine: QuoteEngine<BaseInputs>): QuoteDescription => ({
  title: engine.title,
  dims: null,
  dimsAre: null,
  lines: [],
  boardLabel: null,
});

/**
 * The quote engines the server prices with. The live layer is the real registry
 * (`QUOTE_ENGINES`); tests provide their own with engines of known prices.
 */
export class QuoteEngines extends Context.Service<
  QuoteEngines,
  {
    readonly engine: (id: QuoteTypeId) => QuoteEngine<BaseInputs>;
    /** Every rates key some engine reads. */
    readonly ratesKeys: () => ReadonlySet<string>;
    /** The rate table `ratesKey` in use: saved values merged over its engine's defaults. */
    readonly ratesOf: (ratesKey: string, ctx: QuotingContext) => unknown;
    /** Normalizes, prices and describes; never throws (as `runQuote`). */
    readonly run: (id: QuoteTypeId, raw: unknown, ctx: QuotingContext) => EngineRun;
    /** Stored inputs with the rates they copied from Setup at today's (`copied-rates.ts`). */
    readonly atTodaysRates: (id: QuoteTypeId, raw: unknown, ctx: QuotingContext) => unknown;
    /** The spec a won quote becomes, for one column; null when the engine fails. */
    readonly toSpec: (
      id: QuoteTypeId,
      inputs: BaseInputs,
      column: CalcColumn,
      ctx: QuotingContext,
    ) => SpecDraft | null;
  }
>()("rl-one/quoting/QuoteEngines") {
  static readonly make = (registry: EngineRegistry) => {
    const engine = (id: QuoteTypeId): QuoteEngine<BaseInputs> => registry[id];
    const run = (id: QuoteTypeId, raw: unknown, ctx: QuotingContext): EngineRun => {
      const e = engine(id);
      let inputs: BaseInputs;
      try {
        inputs = e.normalize(raw, ctx);
      } catch (error) {
        return {
          inputs: e.defaults(ctx),
          result: emptyResult(`Could not read the quote's inputs: ${String(error)}`),
          description: fallbackDescription(e),
        };
      }
      let result: CalcResult;
      try {
        result = applyMinimumPerBreak(e.calc(inputs, ctx), ctx.settings.minBreakValue);
      } catch (error) {
        result = emptyResult(`Could not price this quote: ${String(error)}`);
      }
      let description: QuoteDescription;
      try {
        description = e.describe(inputs, ctx);
      } catch {
        description = fallbackDescription(e);
      }
      return { inputs, result, description };
    };
    const toSpec = (
      id: QuoteTypeId,
      inputs: BaseInputs,
      column: CalcColumn,
      ctx: QuotingContext,
    ): SpecDraft | null => {
      try {
        return engine(id).toSpec(inputs, column, ctx);
      } catch {
        return null;
      }
    };
    const keys = new Set(Object.values(registry).map((e) => e.ratesKey));
    const ratesOf = (ratesKey: string, ctx: QuotingContext) =>
      Object.values(registry)
        .find((e) => e.ratesKey === ratesKey)
        ?.rates(ctx);
    return QuoteEngines.of({
      engine,
      ratesKeys: () => keys,
      ratesOf,
      run,
      atTodaysRates: (id, raw, ctx) => atTodaysRates(engine(id), raw, ctx),
      toSpec,
    });
  };

  static readonly layerFrom = (registry: EngineRegistry) =>
    Layer.succeed(QuoteEngines, QuoteEngines.make(registry));

  static readonly layer = QuoteEngines.layerFrom(QUOTE_ENGINES);
}
