import type { BaseInputs, QuoteEngine, QuotingContext } from "./types.ts";

/**
 * Figures a quote copies from Setup (docs/quoting.md, "Rates copied onto a quote"). A
 * partition's chipboard prices, a sheeter quote's roll price, the laminator's and kitting's
 * labour are copied onto a new quote, so an estimator can change them for the one job. Every
 * other rate is read from Setup each time a quote is priced.
 *
 * Opening or saving a quote keeps its copies. Quoting the job again (a requote, a copy, an
 * item recosted) takes what Setup says today (`atTodaysRates`), except where somebody typed
 * another figure: a figure is typed when it differs from the Setup figure recorded with it.
 */

/** The Setup figures a quote's inputs were copied from, by the engine's own names for them. */
export type SetupFigures = Readonly<Record<string, number>>;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Stored `setupFigures`, ready to spread; nothing on a quote saved before they were kept. */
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

/** One figure as the quote has it and as Setup has it today. */
export interface CopiedFigure {
  readonly onQuote: number;
  /** Undefined when Setup has no such figure (a stock not on its list): the quote's stays. */
  readonly today: number | undefined;
  /**
   * How this job runs (people, speed, set-up, spoilage) rather than a price. On a quote with no
   * record of what Setup said, it stays as it is: it may well have been typed for the job.
   */
  readonly perJob?: boolean;
}

/** Each figure at today's rates, and the Setup figures to record with them. */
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

/**
 * Stored inputs with the figures they copied from Setup brought up to today's; as they are on a
 * type that copies none, or when the engine cannot read them.
 */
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
