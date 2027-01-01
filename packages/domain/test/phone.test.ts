import { expect, it } from "vitest";
import { dialled, telHref } from "../src/index.ts";

it("dials the number, then the extension after a pause", () => {
  for (const [phone, href] of [
    ["604-555-0142", "tel:6045550142"],
    ["(604) 555-0142 ", "tel:6045550142"],
    ["+1 604 555 0142", "tel:+16045550142"],
    ["604-555-0142 313", "tel:6045550142,313"],
    ["1-604-555-0142 x313", "tel:16045550142,313"],
    ["(604) 555-0142 ext. 12", "tel:6045550142,12"],
    ["604.555.0142 (Ext 12)", "tel:6045550142,12"],
    ["604-555-0142 #4", "tel:6045550142,4"],
    ["555-0142 ext 7", "tel:5550142,7"],
    ["+86 769 5555 0142 88", "tel:+867695555014288"],
    ["+44 20 7946 0142 ext 9", "tel:+442079460142,9"],
    // Two numbers: the first is called.
    ["604-555-0142 / 604-555-0143", "tel:6045550142"],
  ] as const)
    expect([phone, telHref(phone)]).toEqual([phone, href]);
  expect(dialled("604-555-0142 313")).toEqual({ number: "6045550142", ext: "313" });
});
