import { isRecord } from "./common.ts";
import type { BaseInputs, QuoteEngine, QuotingContext } from "./types.ts";

/**
 * Figures copied from Setup onto a new quote (docs/quoting.md, "Rates copied onto a quote"), so an
 * estimator can change them for the one job. Opening or saving a quote keeps its copies; quoting
 * the job again (a requote, a copy, an item recosted) takes what Setup says today, except where
 * somebody typed a figure: one that differs from the Setup figure recorded with it.
 */

/** By the engine's own names for them. */
export type SetupFigures = Readonly<Record<string, number>>;

/** Nothing to spread on a quote saved before they were kept. */
export const setupFiguresPart = (raw: unknown): { readonly setupFigures?: SetupFigures } => {
  const stored = isRecord(raw) ? raw.setupFigures : undefined;
  if (!isRecord(stored)) return {};
  const figures = Object.fromEntries(
    Object.entries(stored).filter(
      (e): e is [string, number] => typeof e[1] === "number" && Number.isFinite(e[1]),
    ),
  );
  return Object.keys(figures).length > 0 ? { setupFigures: figures } : {};
};

export interface CopiedFigure {
  readonly onQuote: number;
  /** Undefined when Setup has no such figure: the quote's stays. */
  readonly today: number | undefined;
  /**
   * How this job runs (people, speed, set-up, spoilage), not a price. With no record of what Setup
   * said, it stays: it may have been typed for the job.
   */
  readonly perJob?: boolean;
}

export const refreshFigures = <K extends string>(
  figures: Readonly<Record<K, CopiedFigure>>,
  seen: SetupFigures | undefined,
): { readonly values: Readonly<Record<K, number>>; readonly setupFigures: SetupFigures } => {
  const values = {} as Record<K, number>;
  const setupFigures: Record<string, number> = {};
  for (const [key, f] of Object.entries<CopiedFigure>(figures) as Array<[K, CopiedFigure]>) {
    const was = seen?.[key];
    const typed = was === undefined ? f.perJob === true : f.onQuote !== was;
    values[key] = f.today === undefined || typed ? f.onQuote : f.today;
    if (f.today !== undefined) setupFigures[key] = f.today;
  }
  return { values, setupFigures };
};

/** Inputs the engine cannot read, or of a type that copies none, come back as they are. */
export const atTodaysRates = <I extends BaseInputs>(
  engine: QuoteEngine<I>,
  raw: unknown,
  ctx: QuotingContext,
): unknown => {
  if (!engine.atTodaysRates) return raw;
  try {
    return engine.atTodaysRates(engine.normalize(raw, ctx), ctx);
  } catch {
    return raw;
  }
};
