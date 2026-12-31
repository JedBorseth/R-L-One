import { describe, expect, it } from "vitest";
import { isStyleLine, printedDescription } from "../src/ItemWording.ts";

describe("printedDescription", () => {
  it("puts a style code in words, keeping the code", () => {
    expect(printedDescription("201D 24 x 18 x 12")).toBe(
      "Regular slotted carton, double wall, 24 x 18 x 12 (201D)",
    );
    expect(printedDescription("0201C 10 1/2 x 8 x 6 in")).toBe(
      "Regular slotted carton, 10 1/2 x 8 x 6 in (201C)",
    );
    expect(printedDescription("201BC 24.0157 x 18 x 12")).toBe(
      "Regular slotted carton, double wall, 24 x 18 x 12 (201BC)",
    );
  });

  it("gives a size turned from millimetres to the sixteenth", () => {
    expect(printedDescription("14.2126 x 10.6299 x 13.1102 in")).toBe(
      "14.1875 x 10.625 x 13.125 in",
    );
    expect(printedDescription("14.25 x 10.5 x 13 in")).toBe("14.25 x 10.5 x 13 in");
    expect(printedDescription("ZZ tray, 14.2126 x 10.6299 x 13.1102 in, 2 colours")).toBe(
      "ZZ tray, 14.1875 x 10.625 x 13.125 in, 2 colours",
    );
  });

  it("leaves words, and a style it has no name for, as they are", () => {
    for (const text of ["ZZ carton 24 x 18 x 12", "300D 24 x 18 x 12", "201D lid", "", "201"]) {
      expect(printedDescription(text)).toBe(text);
    }
    expect(isStyleLine("300D 24 x 18 x 12")).toBe(false);
    expect(isStyleLine("201D 24 x 18 x 12")).toBe(true);
  });
});
