import type { TripCollection } from "@rl-one/domain";

/** What a call is told apart by: the supplier and where its goods are collected. */
type CallLine = Pick<TripCollection, "supplierCode" | "collectFrom">;

const sameAddress = (a: CallLine, b: CallLine) =>
  JSON.stringify(a.collectFrom) === JSON.stringify(b.collectFrom);

/**
 * The trip's collections as calls: one per run of lines collected from the same supplier at
 * the same address. A supplier's second address is another call, with its own address.
 */
export const supplierCalls = <Line extends CallLine>(collections: ReadonlyArray<Line>) => {
  const calls: Array<{ supplierCode: string; lines: Array<Line> }> = [];
  for (const c of collections) {
    const last = calls[calls.length - 1];
    const before = last?.lines[0];
    if (last && before && last.supplierCode === c.supplierCode && sameAddress(before, c)) {
      last.lines.push(c);
    } else calls.push({ supplierCode: c.supplierCode, lines: [c] });
  }
  return calls;
};
