import type { QuoteTypeId } from "@rl-one/domain";
import {
  atTodaysRates,
  type BaseInputs,
  type CalcColumn,
  QUOTE_ENGINES,
  type QuoteEngine,
  type QuotingContext,
  runEngine,
} from "@rl-one/domain/quoting";
import * as Context from "effect/Context";
import * as Layer from "effect/Layer";

// biome-ignore lint/suspicious/noExplicitAny: each engine has its own inputs type.
export type EngineRegistry = Readonly<Record<QuoteTypeId, QuoteEngine<any>>>;

const enginesOf = (registry: EngineRegistry) => {
  const engine = (id: QuoteTypeId): QuoteEngine<BaseInputs> => registry[id];
  const engines = Object.values(registry);
  const keys: ReadonlySet<string> = new Set(engines.map((e) => e.ratesKey));
  return {
    engine,
    /** Every rates key some engine reads. */
    ratesKeys: () => keys,
    /** The rate table `ratesKey` in use: saved values merged over its engine's defaults. */
    ratesOf: (ratesKey: string, ctx: QuotingContext): unknown =>
      engines.find((e) => e.ratesKey === ratesKey)?.rates(ctx),
    /** Normalizes, prices and describes; never throws (as `runQuote`). */
    run: (id: QuoteTypeId, raw: unknown, ctx: QuotingContext) => runEngine(engine(id), raw, ctx),
    /** Stored inputs with the rates they copied from Setup at today's (`copied-rates.ts`). */
    atTodaysRates: (id: QuoteTypeId, raw: unknown, ctx: QuotingContext) =>
      atTodaysRates(engine(id), raw, ctx),
    /** The spec a won quote becomes, for one column; null when the engine fails. */
    toSpec: (id: QuoteTypeId, inputs: BaseInputs, column: CalcColumn, ctx: QuotingContext) => {
      try {
        return engine(id).toSpec(inputs, column, ctx);
      } catch {
        return null;
      }
    },
  };
};

/**
 * The quote engines the server prices with. The live layer is the real registry
 * (`QUOTE_ENGINES`); tests provide their own with engines of known prices.
 */
export class QuoteEngines extends Context.Service<QuoteEngines, ReturnType<typeof enginesOf>>()(
  "rl-one/quoting/QuoteEngines",
) {
  static readonly layerFrom = (registry: EngineRegistry) =>
    Layer.succeed(QuoteEngines, enginesOf(registry));

  static readonly layer = QuoteEngines.layerFrom(QUOTE_ENGINES);
}
