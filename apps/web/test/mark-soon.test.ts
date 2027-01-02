import { describe, expect, it } from "vitest";
import { markSoon } from "@/lib/mark-soon";

/** A box that counts how often it is marked, and the moment `markSoon` waits for. */
const tapped = () => {
  let marks = 0;
  let later = () => {};
  const box = Object.assign(new EventTarget(), {
    matches: () => true,
    select: () => {
      marks += 1;
    },
  });
  markSoon(box as unknown as HTMLInputElement, (mark) => {
    later = mark;
  });
  return {
    type: () => box.dispatchEvent(new Event("input")),
    later: () => later(),
    marks: () => marks,
  };
};

describe("marking a box a moment later", () => {
  it("marks what is in it, for typing to replace", () => {
    const box = tapped();
    box.later();
    expect(box.marks()).toBe(1);
  });

  it("leaves a digit typed meanwhile, or the next one would replace it", () => {
    const box = tapped();
    box.type();
    box.later();
    expect(box.marks()).toBe(0);
  });
});
