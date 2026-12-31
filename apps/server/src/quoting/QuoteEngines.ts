import type { QuoteTypeId } from "@rl-one/domain";
import {
  atTodaysRates,
  type BaseInputs,
  type CalcColumn,
  QUOTE_ENGINES,
  type QuoteEngine,
  type QuoteRun,
  type QuotingContext,
  runEngine,
  type SpecDraft,
} from "@rl-one/domain/quoting";
import * as Context from "effect/Context";
import * as Layer from "effect/Layer";

// biome-ignore lint/suspicious/noExplicitAny: each engine has its own inputs type.
export type EngineRegistry = Readonly<Record<QuoteTypeId, QuoteEngine<any>>>;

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
    readonly run: (id: QuoteTypeId, raw: unknown, ctx: QuotingContext) => QuoteRun;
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
    const run = (id: QuoteTypeId, raw: unknown, ctx: QuotingContext) =>
      runEngine(engine(id), raw, ctx);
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
