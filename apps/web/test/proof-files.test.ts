import type { DespatchDetail } from "@rl-one/domain";
import { describe, expect, it } from "vitest";
import { bolNumbersIn, matchOf } from "../src/components/despatch/proof-files.ts";

const bol = (despatchNo: number, over: object = {}) =>
  ({ despatchNo, status: "confirmed", proofOfDelivery: null, ...over }) as DespatchDetail;

describe("signed BOLs matched by file name", () => {
  it("reads the BOL number, and never a date", () => {
    expect(bolNumbersIn("BOL 41234 signed 2026-12-30.pdf")).toEqual([41234]);
    expect(bolNumbersIn("bol#0041234.pdf")).toEqual([41234]);
    expect(bolNumbersIn("41234_2026-12-30.jpg")).toEqual([41234]);
    expect(bolNumbersIn("20261230 41234.jpg")).toEqual([41234]);
    expect(bolNumbersIn("12-30-26 41234 (2).pdf")).toEqual([41234]);
    expect(bolNumbersIn("41234 41235.pdf")).toEqual([41234, 41235]);
    expect(bolNumbersIn("scan.pdf")).toEqual([]);
    // Printed by a scanner: too long to be a BOL number.
    expect(bolNumbersIn("SCN0123456789012.pdf")).toEqual([]);
  });

  it("goes to the one BOL without a proof, and asks when it can't tell", () => {
    const known = new Map([
      [41234, bol(41234)],
      [41235, bol(41235)],
      [500, null],
      [600, bol(600, { proofOfDelivery: { fileName: "a.pdf" } })],
      [700, bol(700, { status: "cancelled" })],
    ]);
    const match = (name: string, typed: string | null = null) => matchOf({ name, typed }, known);
    expect(match("41234 500.pdf")).toMatchObject({ kind: "ready", bol: { despatchNo: 41234 } });
    expect(match("41234 600.pdf")).toMatchObject({ kind: "ready", bol: { despatchNo: 41234 } });
    expect(match("41234 41235.pdf")).toMatchObject({ kind: "problem" });
    expect(match("BOL 500.pdf")).toMatchObject({ kind: "problem" });
    expect(match("BOL 600.pdf")).toMatchObject({
      message: expect.stringContaining("has a proof of delivery already"),
    });
    expect(match("BOL 700.pdf")).toMatchObject({ message: "BOL 700 is cancelled." });
    expect(match("BOL 800.pdf")).toEqual({ kind: "looking" });
    // The number typed wins over the name.
    expect(match("BOL 41234.pdf", "41235")).toMatchObject({ bol: { despatchNo: 41235 } });
    expect(match("BOL 41234.pdf", "")).toMatchObject({ kind: "problem" });
  });
});
