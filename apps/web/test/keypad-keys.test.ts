import { describe, expect, it } from "vitest";
import { afterKey, type KeypadKey } from "@/lib/keypad-keys";

/** A box as it is drawn: "[3]" is marked, "1|6" has the cursor between the two. */
const read = (drawn: string) => {
  const text = drawn.replaceAll(/[[\]|]/g, "");
  const start = drawn.search(/[[|]/);
  return { text, start, end: drawn.includes("[") ? drawn.indexOf("]") - 1 : start };
};
/** The box after these keys, drawn the same way. */
const after = (drawn: string, ...keys: ReadonlyArray<KeypadKey>) =>
  keys.reduce((box, key) => {
    const { text, at } = afterKey(read(box), key);
    return `${text.slice(0, at)}|${text.slice(at)}`;
  }, drawn);

describe("a key of the tablet's keypad", () => {
  it("replaces a marked number, also with the digit it was", () => {
    expect(after("[3]", "4", "0")).toBe("40|");
    expect(after("[7]", "7", "5")).toBe("75|");
    expect(after("1[23]4", "9")).toBe("19|4");
  });

  it("empties a marked number with one delete, and else takes the digit before the cursor", () => {
    expect(after("[246]", "delete")).toBe("|");
    expect(after("246|", "delete")).toBe("24|");
    expect(after("2|46", "delete")).toBe("|46");
    expect(after("|46", "delete")).toBe("|46");
    expect(after("2|46", "clear")).toBe("|");
  });

  it("types at the cursor", () => {
    expect(after("1|6", "2", "3")).toBe("123|6");
    expect(after("|", "1", "2")).toBe("12|");
  });

  it("has no leading zeros and nine digits at most", () => {
    expect(after("|", "0", "0", "5")).toBe("5|");
    expect(after("1[2]00", "delete")).toBe("1|00");
    expect(after("[1]05", "0")).toBe("|5");
    expect(after("12|3456789", "0")).toBe("12|3456789");
    expect(after("[123456789]", "0")).toBe("0|");
  });

  it("reads a number with a comma, and starts over what is no number", () => {
    expect(after("1,250|", "5")).toBe("12505|");
    expect(after("1,2|50", "delete")).toBe("1|50");
    expect(after("abc|", "4")).toBe("4|");
    expect(after("ab|c", "delete")).toBe("a|c");
    expect(after("[abc]", "4", "5")).toBe("45|");
  });
});
