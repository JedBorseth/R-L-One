import { describe, expect, it } from "vitest";
import { isScanInBox, parseJobNumber, type Scan, scanBurst } from "../src/lib/scan.ts";
import { readTyped } from "../src/lib/typed-number.ts";

const press = (
  burst: ReturnType<typeof scanBurst>,
  keys: string,
  from: number,
  gap: number,
): Scan | null =>
  [...keys].map((key, i) => burst.key(key === "\n" ? "Enter" : key, from + i * gap)).at(-1)?.scan ??
  null;

describe("barcode scans", () => {
  it("reads a burst of keys ended by Enter, and starts the next one clean", () => {
    const burst = scanBurst();
    expect(press(burst, "30014601\n", 1000, 5)).toEqual({ code: "30014601", widest: 5 });
    expect(press(burst, "10001\n", 1046, 5)?.code).toBe("10001");
    // A location's label, in capitals: the scanner holds Shift for them.
    burst.key("Shift", 2000);
    burst.key("G", 2003);
    burst.key("Shift", 2006);
    burst.key("L", 2009);
    expect(burst.key("Enter", 2014).scan).toEqual({ code: "GL", widest: 6 });
  });

  it("is no scan typed by hand, by a lone Enter, or after another key", () => {
    const burst = scanBurst();
    expect(press(burst, "30014601\n", 1000, 120)).toBeNull();
    expect(burst.key("Enter", 9000).scan).toBeNull();
    expect(press(burst, "7\n", 10_000, 5)).toBeNull();
    press(burst, "1000", 11_000, 5);
    burst.key("Backspace", 11_020);
    expect(burst.key("Enter", 11_025).scan).toBeNull();
    // A stray key before it is not part of it.
    burst.key("3", 12_000);
    expect(press(burst, "1000042\n", 12_200, 5)?.code).toBe("1000042");
  });

  it("says where a burst began, and how slow it was", () => {
    const burst = scanBurst();
    expect([..."12"].map((key, i) => burst.key(key, 1000 + i * 60).began)).toEqual([true, false]);
    // Quick typing in a box comes near it: what hears it asks for less there.
    expect(burst.key("Enter", 1130).scan).toEqual({ code: "12", widest: 70 });
  });

  it("is never a scan of one or two digits in a box for a number, and always one with a letter", () => {
    const took = (code: string, widest: number) => isScanInBox({ code, widest }, true);
    // 14 rolled on the keys is the count, and not pallet 14.
    expect(took("14", 5)).toBe(false);
    expect([took("700", 50), took("700", 51)]).toEqual([true, false]);
    // A load tag from a slow scanner, and a label.
    expect([took("P700", 5), took("P700", 80), took("WHSE", 70)]).toEqual([true, true, true]);
    // Typed fast with its unit, a number is a number.
    expect([took("2.5k", 60), took("12 1/2 in", 60)]).toEqual([false, false]);
    // Any other box takes words, and short codes.
    expect(isScanInBox({ code: "A1", widest: 60 }, false)).toBe(false);
    expect(isScanInBox({ code: "14", widest: 5 }, false)).toBe(true);
    // Slower than any scan, the box refuses it.
    expect(readTyped("P700", "whole")?.value).toBeNull();
  });

  it("takes a job number however it is written, and nothing else", () => {
    expect(parseJobNumber("10001")).toBe(10001);
    // A job brought over from OrderlineBOX.
    expect(parseJobNumber("30014601")).toBe(30014601);
    expect(parseJobNumber(" job 30014601 ")).toBe(30014601);
    expect(parseJobNumber("P1234X")).toBeNull();
    expect(parseJobNumber("")).toBeNull();
  });
});
