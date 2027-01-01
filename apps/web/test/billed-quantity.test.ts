import { expect, it } from "vitest";
import { deliveryCount, fewestBilled } from "../src/components/invoices/billed-quantity.ts";

const line = (over: Partial<Parameters<typeof fewestBilled>[0]> = {}) => ({
  isCharge: false,
  despatchLineId: 7,
  quantity: 600,
  raisedQuantity: 600,
  keptQuantity: null,
  ...over,
});
const problem = (
  outcome: "short" | "refused",
  shortLines: ReadonlyArray<{ despatchLineId: number; delivered: number }> = [],
) => ({ deliveryProblem: { despatchNo: 1, outcome, note: "", shortLines } });
const none = { deliveryProblem: null };

it("opens a goods line's quantity only when goods did not arrive, came back, or were billed fewer", () => {
  // Nothing wrong: what shipped is billed.
  expect(fewestBilled(line(), none)).toBeNull();
  expect(fewestBilled(line({ despatchLineId: null }), none)).toBeNull();
  // Came back and not credited: down to what the customer kept.
  expect(fewestBilled(line({ keptQuantity: 500 }), none)).toBe(500);
  // Lowered before: it can be put right, whether or not anything still says why.
  expect(fewestBilled(line({ quantity: 500 }), none)).toBe(0);
  // A delivery problem opens the lines it counted, or all of them when nobody counted.
  expect(fewestBilled(line(), problem("short"))).toBe(0);
  expect(fewestBilled(line(), problem("refused"))).toBe(0);
  const counted = problem("short", [{ despatchLineId: 8, delivered: 5 }]);
  expect(fewestBilled(line(), counted)).toBeNull();
  expect(fewestBilled(line({ despatchLineId: 8 }), counted)).toBe(0);
  // Shipped direct: once the supplier has delivered only some of it.
  const part = (kind: "supplier_part" | "supplier_waiting") => ({
    deliveryProblem: null,
    notDelivered: {
      kind,
      despatchNo: 1,
      poNo: 2,
      tripNo: null,
      arrived: kind === "supplier_part" ? [{ despatchLineId: 7, delivered: 500 }] : [],
    },
  });
  expect(fewestBilled(line(), part("supplier_waiting"))).toBeNull();
  expect(fewestBilled(line(), part("supplier_part"))).toBe(0);
  expect(deliveryCount(part("supplier_part")).arrived(line())).toBe(500);
});
