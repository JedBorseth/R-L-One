import type { JobSheet } from "@rl-one/domain";

/**
 * What a run of production tags is, without React or react-pdf: how many pallets, how many on
 * each, and where the work goes next. The tags themselves are pdf/production-tag-pdf.tsx.
 */

export interface TagRun {
  /** How many pallets, one tag each. */
  readonly pallets: number;
  /** The quantity on each pallet; null to write it in. */
  readonly each: number | null;
  /** The quantity on the last pallet, when it differs. */
  readonly last: number | null;
  /** The job's step the work comes off (`seq`); the next step is where it goes. */
  readonly seq: number | null;
}

/** Where the work goes next: the step after `seq`, or the first one not done. */
export const nextPlace = (sheet: JobSheet, seq: number | null) => {
  // A job with no steps has made nothing yet: never send it to stock. A kit with its parts listed
  // may have none, since it is assembled into stock.
  if (sheet.operations.length === 0 && (sheet.kitComponents?.length ?? 0) === 0) {
    return { code: "No steps", description: "None on file: check with the office" };
  }
  const next =
    seq === null
      ? sheet.operations.find((o) => o.completedAt === null)
      : sheet.operations.find((o) => o.seq > seq);
  if (!next) return { code: "Stock", description: "Book to stock" };
  if (next.outsideProcess !== null) return { code: "Outwork", description: next.outsideProcess };
  return { code: next.machineCode, description: next.machineDescription };
};

/** The machine the work comes off, when the tag names one. */
export const fromPlace = (sheet: JobSheet, seq: number | null) =>
  seq === null ? null : (sheet.operations.find((o) => o.seq === seq)?.machineCode ?? null);

/** The tags' quantities: `each` on every pallet, `last` on the last when given. */
export const tagQuantities = (run: TagRun): ReadonlyArray<number | null> =>
  Array.from({ length: run.pallets }, (_, i) =>
    i === run.pallets - 1 && run.last !== null ? run.last : run.each,
  );
