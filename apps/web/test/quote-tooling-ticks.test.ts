import type { Quote } from "@rl-one/domain";
import { type BaseInputs, makeQuotingContext, quoteEngine } from "@rl-one/domain/quoting";
import { expect, it } from "vitest";
import { type QuoteDraft, withToolingTicks } from "@/components/quotes/editor/draft";

const ctx = makeQuotingContext({ settings: {}, rates: {}, books: [] }, "2026-12-01");
const type: Quote["quoteType"] = "slotted";

/** Only the inputs and ticks matter here: a slotted quote with these one-time charges. */
const draft = (
  oneTimeCharges: ReadonlyArray<{ label: string; amount: number }>,
  tooling: QuoteDraft["tooling"],
): QuoteDraft =>
  ({
    inputs: { ...quoteEngine(type).defaults(ctx), oneTimeCharges } as BaseInputs,
    tooling,
  }) as QuoteDraft;

const none = { newDie: false, newPlates: false, plateColours: [] };
const plates = { label: "Printing plates", amount: 90 };
const ticks = (from: QuoteDraft, to: QuoteDraft) => withToolingTicks(from, to, type, ctx).tooling;

it("ticks a die or plates when they are priced, and unticks them when the price goes", () => {
  expect(ticks(draft([], none), draft([plates], none))).toEqual({ ...none, newPlates: true });
  const ticked = { newDie: true, newPlates: true, plateColours: ["Black"] };
  expect(ticks(draft([plates], ticked), draft([], ticked))).toEqual({ ...none, newDie: true });
});

it("leaves a tick changed by hand while the charge stays", () => {
  const dearer = { ...plates, amount: 120 };
  expect(ticks(draft([plates], none), draft([dearer], none))).toEqual(none);
});
