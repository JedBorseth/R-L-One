import { expect, it } from "vitest";
import { styleNameFor } from "../src/BoardGrades.ts";

it("a style's thickness prints only on board of that thickness", () => {
  const style = "0901 Pad 10pt Flute";
  expect(styleNameFor(style, ["", "Pad, 40pt chipboard"])).toBe("0901 Pad");
  expect(styleNameFor(style, ["HEX0.5"])).toBe("0901 Pad");
  expect(styleNameFor(style, ['Pad, Board: 0.5" hex'])).toBe("0901 Pad");
  expect(styleNameFor(style, ["10pt liner"])).toBe(style);
  // P1S and P2S say how solid board is papered, so they go with its thickness.
  expect(styleNameFor("0901 Pad 24pt P2S Flute", ["32 ECT E flute"])).toBe("0901 Pad");
  expect(styleNameFor("0901 Pad 24pt P2S Flute", ["24pt P2S"])).toBe("0901 Pad 24pt P2S Flute");
  // With nothing known of the board, the style is all there is to go by.
  expect(styleNameFor(style, ["", "ZZ divider"])).toBe(style);
  expect(styleNameFor("C Regular Slotted Carton", ["40pt chipboard"])).toBe(
    "C Regular Slotted Carton",
  );
});
