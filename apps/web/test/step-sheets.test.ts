import type { JobOperation, WorksOrder } from "@rl-one/domain";
import { describe, expect, it } from "vitest";
import { stepSheets } from "../src/components/outwork/step-sheets.ts";

const machines = [
  { code: "ZZLAM", description: "ZZ laminator", capabilities: [] },
  { code: "ZZDIE", description: "ZZ die cutter", capabilities: ["die_cutter"] },
  { code: "ZZGLU", description: "ZZ gluer", capabilities: ["gluer"] },
  { code: "ZZGUL", description: "ZZ Guillotine", capabilities: [] },
] as const;

const op = (id: number, seq: number, machineCode: string, remainingQty = 500) =>
  ({ id, seq, machineCode, remainingQty, plannedQty: 500 }) as JobOperation;

/** 500 boxes, 2 up. */
const job = (operations: ReadonlyArray<JobOperation>, blanks = 500) =>
  ({
    operations,
    quantity: 500,
    numberUp: 2,
    boardLayout: { blanks },
  }) as unknown as WorksOrder;

describe("the sheets a supplier's step works on", () => {
  it("counts sheets before the job is cut, and pieces after", () => {
    const route = [op(1, 10, "ZZLAM"), op(2, 20, "ZZDIE"), op(3, 30, "ZZGLU")];
    expect(stepSheets(job(route), 1, machines)).toEqual({ sheets: 250, makes: 500, numberUp: 2 });
    expect(stepSheets(job(route), 3, machines)).toBeNull();
    // Two blanks to a box take twice the sheets.
    expect(stepSheets(job(route, 1000), 1, machines)).toMatchObject({ sheets: 500, makes: 500 });
    // Part of it done: only the sheets still to do, rounded up to a whole one.
    const rest = [op(1, 10, "ZZLAM", 101), op(2, 20, "ZZDIE")];
    expect(stepSheets(job(rest), 1, machines)).toMatchObject({ sheets: 51, makes: 101 });
  });

  it("counts a guillotine as cutting, unless a die cutter still follows", () => {
    const pads = [op(1, 10, "ZZLAM"), op(2, 20, "ZZGUL")];
    expect(stepSheets(job(pads), 1, machines)).toMatchObject({ sheets: 250, makes: 500 });
    const cut = [op(1, 10, "ZZGUL"), op(2, 20, "ZZLAM"), op(3, 30, "ZZGLU")];
    expect(stepSheets(job(cut), 2, machines)).toBeNull();
    const squared = [op(1, 10, "ZZGUL"), op(2, 20, "ZZLAM"), op(3, 30, "ZZDIE")];
    expect(stepSheets(job(squared), 2, machines)).toMatchObject({ sheets: 250 });
  });

  it("does not guess when no step of ours cuts the sheet", () => {
    expect(stepSheets(job([op(1, 10, "ZZLAM"), op(3, 30, "ZZGLU")]), 1, machines)).toBeNull();
  });
});
