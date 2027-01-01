import { expect, it } from "vitest";
import { styleNameFor } from "../src/BoardGrades.ts";

it("a style's thickness prints only on board of that thickness", () => {
  const style = "0901 Pad 10pt Flute";
  expect(styleNameFor(style, ["", "Pad, 40pt chipboard"])).toBe("0901 Pad");
  expect(styleNameFor(style, ["HEX0.5"])).toBe("0901 Pad");
  expect(styleNameFor(style, ['Pad, Board: 0.5" hex'])).toBe("0901 Pad");
  expect(styleNameFor(style, ["10pt liner"])).toBe(style);
  // With nothing known of the board, the style is all there is to go by.
  expect(styleNameFor(style, ["", "ZZ divider"])).toBe(style);
  expect(styleNameFor("C Regular Slotted Carton", ["40pt chipboard"])).toBe(
    "C Regular Slotted Carton",
  );
});
