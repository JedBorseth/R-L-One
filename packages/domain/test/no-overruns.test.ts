import { expect, it } from "vitest";
import { saysNoOverruns } from "../src/CloseOut.ts";

it.each([
  "NO OVERRUNS",
  "Blue ink. No over-runs please",
  "no unders or overs",
  "Do not overrun",
  "EXACT QTY ONLY",
])("%s is a job that is not to go over", (text) => {
  expect(saysNoOverruns(text)).toBe(true);
});

it.each(["", "Overruns ok", "No overnight shipping", "Exact fit", "Up to 10% overs"])(
  "%s says nothing of it",
  (text) => {
    expect(saysNoOverruns(text)).toBe(false);
  },
);
