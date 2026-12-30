import {
  coloursText,
  INK_NAME_MAX,
  jobPrintText,
  MAX_PRINT_COLOURS,
  type PrintInk,
} from "./types/boxes/print.ts";
import type { BaseInputs, JobPrint, QuoteEngine } from "./types.ts";

/**
 * Printing on the types that price none (docs/quoting.md, "Printing on a partition or sheet"):
 * partitions, sheeted board and pads off a roll. The colours are recorded, for the customer's copy and the item;
 * what the printing costs is an extra on the quote, as on a Custom quote.
 */

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Tolerant read of a stored list of colours; undefined for a plain job. */
export const readJobPrint = (raw: unknown): JobPrint | undefined => {
  const list = isRecord(raw) && Array.isArray(raw.inks) ? raw.inks : [];
  const inks = list
    .filter(isRecord)
    .slice(0, MAX_PRINT_COLOURS)
    .map(
      (k): PrintInk => ({
        name:
          typeof k.name === "string" || typeof k.name === "number"
            ? String(k.name).slice(0, INK_NAME_MAX)
            : "",
        kind: k.kind === "custom" ? "custom" : "stock",
      }),
    );
  return inks.length > 0 ? { inks } : undefined;
};

/**
 * `engine` with the colours a person says the job is printed in, on the quotes `applies` to: a
 * pad is asked for them only off a roll.
 */
export const withJobPrint = <I extends BaseInputs>(
  engine: QuoteEngine<I>,
  applies: (inputs: I) => boolean = () => true,
): QuoteEngine<I> => ({
  ...engine,
  normalize: (raw, ctx) => {
    const inputs = engine.normalize(raw, ctx);
    const jobPrint = readJobPrint(isRecord(raw) ? raw.jobPrint : undefined);
    return jobPrint && applies(inputs) ? { ...inputs, jobPrint } : inputs;
  },
  describe: (inputs, ctx) => {
    const d = engine.describe(inputs, ctx);
    const inks = inputs.jobPrint?.inks;
    return inks
      ? {
          ...d,
          lines: [...d.lines, `Printed ${coloursText(inks.length, inks)}`],
          colours: inks.length,
          inks,
        }
      : d;
  },
  toSpec: (inputs, column, ctx) => {
    const draft = engine.toSpec(inputs, column, ctx);
    const inks = inputs.jobPrint?.inks;
    return inks
      ? {
          ...draft,
          printed: true,
          colours: inks.length,
          inks,
          printMethod: "flexo",
          jobNotes: [...draft.jobNotes, `Print: ${jobPrintText(inks.length, inks)}`],
        }
      : draft;
  },
});
