import { describe, expect, it } from "vitest";
import { parseJobNumber, scanBuffer } from "../src/lib/scan.ts";

const press = (buffer: ReturnType<typeof scanBuffer>, keys: string, from: number, gap: number) =>
  [...keys].map((key, i) => buffer(key === "\n" ? "Enter" : key, from + i * gap)).at(-1);

describe("barcode scans", () => {
  it("reads a burst of keys ended by Enter", () => {
    const buffer = scanBuffer();
    expect(press(buffer, "30014601\n", 1000, 5)).toBe("30014601");
    expect(press(buffer, "10001\n", 1500, 5)).toBe("10001");
    // The next scan starts clean.
    expect(press(buffer, "1000042\n", 2000, 5)).toBe("1000042");
  });

  it("ignores keys pressed by hand, a lone Enter and modifier keys", () => {
    const buffer = scanBuffer();
    expect(press(buffer, "30014601\n", 1000, 200)).toBeNull();
    expect(buffer("Enter", 9000)).toBeNull();
    buffer("3", 10_000);
    press(buffer, "1000042", 11_000, 5);
    buffer("Shift", 11_040);
    expect(buffer("Enter", 11_045)).toBe("1000042");
  });

  it("takes no notice of a key press without a key, as autofill fires", () => {
    const buffer = scanBuffer();
    press(buffer, "1000", 1000, 5);
    expect(buffer(undefined, 1020)).toBeNull();
    expect(press(buffer, "042\n", 1025, 5)).toBe("1000042");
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
