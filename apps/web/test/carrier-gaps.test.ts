import { expect, it } from "vitest";
import { type CarrierFacts, carrierGaps } from "../src/components/delivery/carrier-gaps.tsx";

it("names what a carrier's BOL would print blank, and nothing on one that is complete", () => {
  const facts: CarrierFacts = {
    deliveryMethod: "carrier",
    freightTerms: "third_party",
    haulier: "ZZ Freight",
    freightBillTo: "ZZ Payer, account 7",
  };
  expect(carrierGaps(facts)).toEqual([]);
  expect(carrierGaps({ ...facts, haulier: " " })).toHaveLength(1);
  expect(carrierGaps({ ...facts, haulier: "", freightBillTo: "" })).toHaveLength(2);
  // Prepaid or collect: the terms themselves say who pays.
  expect(carrierGaps({ ...facts, freightTerms: "collect", freightBillTo: "" })).toEqual([]);
  // Our own truck has no carrier to name, but nobody else can be billed for it either.
  const ours = { ...facts, deliveryMethod: "own_truck", haulier: "", freightBillTo: "" } as const;
  expect(carrierGaps(ours)).toHaveLength(1);
  expect(carrierGaps({ ...ours, freightTerms: "prepaid" })).toEqual([]);
});
