import { describe, expect, it } from "vitest";
import { routeOpOf } from "../src/quoting/conversionRoute.ts";

/** A hand step of a quote on a made-up machine. */
const step = (label: string) => ({
  label,
  machineKey: "",
  machineCode: "ZZHDC",
  setupMinutes: 0,
  runPerHour: 100,
  basis: "pieces" as const,
  operators: 1,
});

describe("a quote's stripping step", () => {
  it("is the shop's stripping operation, so it isn't a second die cutting step", () => {
    const op = (label: string, stripping?: string) =>
      routeOpOf(step(label), 1, new Set(), stripping).operationCode;
    expect(op("Hand strip waste (difficulty 2)", "ZZSTRIP")).toBe("ZZSTRIP");
    // The machine's usual operation, as for any step.
    expect(op("Hand die cutter", "ZZSTRIP")).toBeUndefined();
    expect(op("Hand strip waste (difficulty 2)")).toBeUndefined();
  });
});
