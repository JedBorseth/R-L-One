import { describe, expect, it } from "vitest";
import { editedPage, editingText } from "../src/lib/editing.ts";

describe("the page being edited", () => {
  it("is the record, whichever of its pages is open", () => {
    expect(editedPage("/orders/12", { orderNo: "12" })).toBe("/orders/12");
    expect(editedPage("/orders/12/acknowledgement/", { orderNo: "12" })).toBe("/orders/12");
    expect(editedPage("/setup/styles/3", { styleId: 3 })).toBe("/setup/styles/3");
    expect(editedPage("/customers/ZZ%20A", { code: "ZZ A" })).toBe("/customers/ZZ A");
  });

  it("is a record named like the list it is on", () => {
    expect(editedPage("/customers/customers", { code: "customers" })).toBe("/customers/customers");
  });

  it("is a page people change together, and no other list or new record", () => {
    expect(editedPage("/setup/company", {})).toBe("/setup/company");
    expect(editedPage("/planning", {})).toBe("/planning");
    expect(editedPage("/customers", {})).toBeUndefined();
    expect(editedPage("/quotes/new", {})).toBeUndefined();
    expect(editedPage("/", {})).toBeUndefined();
  });
});

it("says who is editing, however many they are", () => {
  expect(editingText(["ZZ Ann"])).toBe("ZZ Ann is editing…");
  expect(editingText(["ZZ Ann", "ZZ Bob"])).toBe("ZZ Ann and ZZ Bob are editing…");
  expect(editingText(["ZZ Ann", "ZZ Bob", "ZZ Cy"])).toBe("ZZ Ann and 2 others are editing…");
});
