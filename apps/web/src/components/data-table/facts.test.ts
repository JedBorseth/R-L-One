import { expect, it } from "vitest";
import { factLength } from "@/components/data-table/facts";

/** What of each text a table never cuts short: "160,00" reads as another number than 160,000. */
it("keeps dates, numbers, amounts, sizes and codes whole, and lets words be cut", () => {
  for (const whole of [
    "12/31/26",
    "01/04/27 7:30 a.m.",
    "160,000",
    "US$1,234.56",
    "12.5%",
    "34.375 × 173.5 in",
    "ZZ-PO-44821",
    "ECT 32 C",
  ]) {
    expect(factLength(whole), whole).toBe(whole.length);
  }
  for (const words of ["ZZ Packaging Limited", "Call before the 9 a.m. start", "zz1@example.com"]) {
    expect(factLength(words), words).toBe(0);
  }
  const kept = (text: string) => text.slice(0, factLength(text));
  expect(kept("12/31/26 at their dock, side door")).toBe("12/31/26");
  expect(kept("$1,250.00 credit for the customer")).toBe("$1,250.00");
  expect(factLength("ZZCUSTOMER", "code")).toBe(10);
  // Among a description's words a size is part of them, and a figure on its own is not.
  expect(factLength("201D 25.5 x 22 x 8", "words")).toBe(0);
  expect(factLength("160,000", "words")).toBe(7);
});
