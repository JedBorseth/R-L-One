import type { DocketType } from "@rl-one/domain";
import { docketTypes } from "@rl-one/domain/literals";

/**
 * Search-param parsing for the job sheet print routes. Kept free of components and the RPC
 * client: route search parsers ship in the entry chunk every page loads.
 */

/** At most this many job sheets picked for one print run. */
export const MAX_JOB_SHEETS = 50;
/** An order's are all printed: more than its lines, kits and split jobs come to. */
export const MAX_ORDER_JOB_SHEETS = 500;

/** "30014601,30014602" → [30014601, 30014602]: positive whole numbers, no repeats. */
export const parseWoNos = (raw: unknown, max = MAX_JOB_SHEETS): ReadonlyArray<number> => {
  const parts = Array.isArray(raw) ? raw.map(String) : String(raw ?? "").split(/[\s,]+/);
  const out: Array<number> = [];
  for (const p of parts) {
    const n = Number(p);
    if (Number.isInteger(n) && n > 0 && !out.includes(n)) out.push(n);
  }
  return out.slice(0, max);
};

/** `order=300146`: the sheets are all those of that order, printed from its page. */
export const parseOrderNo = (raw: unknown): number | undefined => {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : undefined;
};

export const isDocketType = (v: unknown): v is DocketType =>
  typeof v === "string" && (docketTypes as ReadonlyArray<string>).includes(v);
