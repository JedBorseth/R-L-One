import { describe, expect, it } from "vitest";
import { changesOf, type QuoteDraft, withCustomer } from "@/components/quotes/editor/draft";

const saved = {
  header: { customerCode: "ZZA", contactId: 1, title: "ZZ tray", quoteDate: "", validDays: 30 },
  inputs: {},
  priceOverrides: {},
  rates: {},
  ownTerms: "ZZ net 90",
  copy: { yourRef: "ZZ-REF", attention: "ZZ Buyer", shipToAddressId: 7, note: "ZZ thanks" },
} as unknown as QuoteDraft;
const to = (d: QuoteDraft, customerCode: string | null) =>
  withCustomer(d, saved, { customerCode, contactId: null });

describe("a quote given to another customer", () => {
  it("leaves the old customer's reference, buyer, address and terms behind", () => {
    const moved = to(saved, "ZZB");
    expect(moved.copy).toMatchObject({ yourRef: "", attention: "", shipToAddressId: null });
    expect(moved.copy.note).toBe("ZZ thanks");
    expect(moved.ownTerms).toBeNull();
  });

  it("gets them back when it goes back to the customer it is saved with", () => {
    expect(changesOf(to(to(saved, "ZZB"), "ZZA"), saved)).toEqual({});
  });

  it("says what the reference is now even when it reads as it did, or the save would blank it", () => {
    const moved = to(saved, "ZZB");
    const retyped = { ...moved, copy: { ...moved.copy, yourRef: "ZZ-REF" } };
    expect(changesOf(retyped, saved)).toMatchObject({
      customerCode: "ZZB",
      ownTerms: null,
      copy: { yourRef: "ZZ-REF", attention: "", shipToAddressId: null },
    });
  });

  it("keeps what was typed before any customer was picked", () => {
    const none = { ...saved, header: { ...saved.header, customerCode: null } } as QuoteDraft;
    expect(withCustomer(none, none, { customerCode: "ZZB" }).copy.yourRef).toBe("ZZ-REF");
  });
});
