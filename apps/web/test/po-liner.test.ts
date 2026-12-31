import { PurchaseOrderLine } from "@rl-one/domain";
import { expect, it } from "vitest";
import { linerText } from "@/components/purchasing/po-wording";
import { stacksOf } from "@/components/purchasing/receipt-tags";
import { poFixtures } from "../scripts/pdf/po-fixtures.ts";

const [fixture] = poFixtures();
const [board] = fixture!.inputs[0]!.order.lines;
const liner = (partNo: string | null) => linerText(new PurchaseOrderLine({ ...board!, partNo }));

it("tells the mill the liner of every sheet it can read, and never guesses", () => {
  expect(liner("ECT 32 C-0768x1280")).toBe("Kraft liner");
  expect(liner("ECT 32 B White-0512x0960")).toBe("White liner");
  expect(liner("ECT 32 C White WRA-0512x0960")).toBe("White liner");
  // Neither a grade it can't read nor something that isn't board is called kraft.
  expect(liner("ZZ SPECIAL-0512x0960")).toBeNull();
  expect(liner("HEX 1.0-0512x0960")).toBeNull();
  expect(liner("ZZ-TAPE")).toBeNull();
  expect(liner(null)).toBeNull();
});

it("tags the stacks board came in, the last with what is left", () => {
  expect(stacksOf(1000, 400)).toEqual([400, 400, 200]);
  expect(stacksOf(800, 400)).toEqual([400, 400]);
  expect(stacksOf(1000, null)).toEqual([1000]);
  expect(stacksOf(1000, 5000)).toEqual([1000]);
});
