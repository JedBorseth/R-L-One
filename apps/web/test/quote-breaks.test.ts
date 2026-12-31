import type { BaseInputs, CalcColumn } from "@rl-one/domain/quoting";
import { emptyResult } from "@rl-one/domain/quoting";
import { describe, expect, it } from "vitest";
import {
  breakRows,
  hiddenQuantitiesOf,
  unsentKeys,
  withBreakGp,
  withBreakValue,
  withoutBreak,
} from "@/components/quotes/editor/breaks";

const inputs = (values: ReadonlyArray<number>, gpByCol?: Record<string, number>): BaseInputs => ({
  columns: { mode: "qty", values },
  ...(gpByCol === undefined ? {} : { gpByCol }),
});
const column = (key: string, qty: number): CalcColumn => ({
  key,
  label: key,
  qty,
  sqft: null,
  msf: null,
  costPerPc: 1,
  pricePerPc: 2,
  total: 2 * qty,
  marginPct: 50,
  gpPct: 50,
  labourHrs: 0,
  values: {},
  orderSheets: [],
});

describe("quote breaks", () => {
  it("a row per quantity typed, the second of two alike without a price", () => {
    const i = inputs([1000, 500, 1000], { q500: 35 });
    const result = { ...emptyResult(), columns: [column("q500", 500), column("q1000", 1000)] };
    const rows = breakRows(i.columns, i.gpByCol, result, { "500": 3 });
    expect(rows.map((r) => [r.value, r.priced?.unitPrice ?? null, r.ownGp ?? null])).toEqual([
      [1000, 2, null],
      [500, 3, 35],
      [1000, null, null],
    ]);
    expect(rows[2]?.duplicate).toBe(true);
  });

  it("a quantity keeps its margin and Send tick while it is typed over", () => {
    // 500 → 1 → 10 → 1000 (already a row) → 10000, as the keys are pressed.
    const start = {
      inputs: inputs([500, 1000], { q500: 35, q1000: 20 }),
      unsent: ["q500"],
      overrides: {},
    };
    const own = { gpPct: 35, sent: false };
    let b = start;
    for (const v of [1, 10, 100]) {
      b = { ...withBreakValue(b, b.inputs.columns, 0, v, own) } as typeof start;
      expect(b.inputs.gpByCol).toEqual({ [`q${v}`]: 35, q1000: 20 });
      expect(b.unsent).toEqual([`q${v}`]);
    }
    // Passing through another row's quantity leaves that row's own choices alone.
    b = withBreakValue(b, b.inputs.columns, 0, 1000, own) as typeof start;
    expect(b.inputs.gpByCol).toEqual({ q1000: 20 });
    expect(b.unsent).toEqual([]);
    b = withBreakValue(b, b.inputs.columns, 0, 10000, own) as typeof start;
    expect(b.inputs.columns.values).toEqual([10000, 1000]);
    expect(b.inputs.gpByCol).toEqual({ q10000: 35, q1000: 20 });
    expect(b.unsent).toEqual(["q10000"]);
  });

  it("a typed price goes with its quantity as it is typed over, and leaves another row's alone", () => {
    const start = { inputs: inputs([500, 1000]), unsent: [], overrides: { "500": 3, "1000": 2 } };
    const own = {
      gpPct: undefined,
      sent: true,
      price: { quantity: 500, marks: { "500": 3 } },
    };
    let b = withBreakValue(start, start.inputs.columns, 0, 100, own);
    expect(b.overrides).toEqual({ "100": 3, "for:100": 500, "1000": 2 });
    b = withBreakValue(b, b.inputs.columns, 0, 1000, own);
    expect(b.overrides).toEqual({ "1000": 2 });
    b = withBreakValue(b, b.inputs.columns, 0, 10000, own);
    expect(b.overrides).toEqual({ "10000": 3, "for:10000": 500, "1000": 2 });
    b = withBreakValue(b, b.inputs.columns, 0, 500, own);
    expect(b.overrides).toEqual(start.overrides);
  });

  it("a quantity with no margin of its own adds none to the inputs", () => {
    const b = withBreakValue(
      { inputs: inputs([500]), unsent: [], overrides: {} },
      inputs([500]).columns,
      0,
      600,
      {
        gpPct: undefined,
        sent: true,
      },
    );
    expect(b.inputs).toEqual(inputs([600]));
  });

  it("a removed break's margin and tick go with it", () => {
    const i = inputs([500, 1000], { q500: 35, q1000: 20 });
    const b = withoutBreak(
      { inputs: i, unsent: ["q500"], overrides: { "500": 3, "1000": 2 } },
      i.columns,
      0,
    );
    expect(b).toEqual({
      inputs: inputs([1000], { q1000: 20 }),
      unsent: [],
      overrides: { "1000": 2 },
    });
    expect(withBreakGp(b.inputs, b.inputs.columns, "q1000", 40).gpByCol).toEqual({ q1000: 40 });
  });

  it("a sq ft bracket not sent stays so when its quantity comes out different", () => {
    const saved = unsentKeys([1234], [250, 1234], [column("s5000", 260), column("s20000", 1300)]);
    expect(saved).toEqual(["s20000"]);
    expect(hiddenQuantitiesOf([column("s5000", 260), column("s20000", 1300)], saved)).toEqual([
      1300,
    ]);
    // No size typed yet: nothing to leave off, and the tick isn't forgotten.
    expect(hiddenQuantitiesOf([column("s20000", 0)], saved)).toEqual([]);
  });
});
