import type { SpecDetail } from "@rl-one/domain";
import { describe, expect, it } from "vitest";
import { wrapRule } from "../src/components/data-table/fit.ts";
import { type Row, routeToSave } from "../src/components/estimating/route-ops-editor.tsx";
import { specReadiness } from "../src/components/specs/spec-readiness.tsx";

const step = (over: Partial<Row>): Row => ({
  key: 1,
  seq: 10,
  machineCode: "ZZGLU",
  operationCode: "_none",
  outsideProcessCode: "_none",
  setupMinutes: undefined,
  runSpeed: undefined,
  operators: undefined,
  ...over,
});

describe("a route to save", () => {
  const speedOf = (code: string) => (code === "ZZGLU" ? 3000 : 0);
  const refusal = (over: Partial<Row>) => {
    const checked = routeToSave([step(over)], speedOf);
    return checked.ok ? null : checked.message;
  };

  it("refuses figures the machine could not run at, and never rounds one", () => {
    expect(refusal({ operators: 2.5 })).toContain("Step 1: operators is a whole number");
    expect(refusal({ setupMinutes: -5 })).toContain("Step 1: the set-up is whole minutes");
    expect(refusal({ runSpeed: 0 })).toContain("Step 1: the run speed is above 0");
    expect(refusal({ runSpeed: -1 })).toContain("run speed");
    expect(refusal({ setupMinutes: 0, operators: 0, runSpeed: 900.5 })).toBeNull();
    expect(refusal({})).toBeNull();
  });

  it("takes the 0 a machine with no speed of its own gave the step", () => {
    expect(refusal({ machineCode: "ZZHAND", runSpeed: 0 })).toBeNull();
  });

  it("keeps an inner sleeve's step the sleeve's when it moves", () => {
    const checked = routeToSave(
      [
        step({ seq: 10, machineCode: "ZZSLIT", extra: { piece: "inner" } }),
        step({ key: 2, seq: 20, extra: { piece: "outer" } }),
      ],
      speedOf,
    );
    expect(checked.ok && checked.route.map((op) => [op.machineCode, op.piece])).toEqual([
      ["ZZSLIT", "inner"],
      ["ZZGLU", "outer"],
    ]);
  });
});

describe("before approval", () => {
  const item = (over: Partial<SpecDetail>) =>
    specReadiness(
      {
        description: "ZZ carton",
        length16ths: 192,
        width16ths: 160,
        depth16ths: 0,
        qtyBreaks: [],
        route: [],
        aiConversion: null,
        boughtIn: false,
        flutes: { style: null, board: null },
        ...over,
      } as unknown as SpecDetail,
      { seesPrices: true },
    ).filter((c) => ["size", "description", "flute"].includes(c.key) && !c.ok);

  it("says when the description or the size was emptied, without blocking", () => {
    expect(item({ description: " ", width16ths: 0 }).map((c) => [c.key, c.blocks])).toEqual([
      ["description", false],
      ["size", false],
    ]);
  });

  it("says when the style and the board are of two flutes, unless the item is bought", () => {
    const flutes = { style: "C", board: "B" };
    expect(item({ flutes }).map((c) => [c.key, c.blocks])).toEqual([["flute", false]]);
    expect(item({ flutes, boughtIn: true })).toEqual([]);
  });

  it("asks no depth of a flat piece, and no size of a bought-in item", () => {
    expect(item({})).toEqual([]);
    expect(item({ boughtIn: true, length16ths: 0, width16ths: 0 })).toEqual([]);
  });
});

describe("a wrapped table column", () => {
  it("leaves buttons, badges and numbers on one line", () => {
    const rule = wrapRule("td");
    expect(rule).toContain("td{white-space:normal;overflow-wrap:anywhere");
    expect(rule).toMatch(
      /td :is\(button,[^)]*\[data-whole\]\)\{white-space:nowrap;overflow-wrap:normal\}/,
    );
  });

  it("cuts a name beside its code short on screen, and not on paper", () => {
    expect(wrapRule("td")).toMatch(
      /@media screen\{.*td \[data-cut-name\]>:nth-child\(2\)\{flex:1;width:0\}\}$/,
    );
  });
});
