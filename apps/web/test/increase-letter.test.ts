import { PriceIncreaseLetter, PriceIncreaseLetterItem } from "@rl-one/domain";
import { expect, it } from "vitest";
import { letterText } from "@/components/quotes/increases/increase-letter";

/** The line of the letter for an item going from 2.00 to 2.20 a piece. */
const lineOf = (priceUnitCode: string, basis: "band" | "break", quantity: number) => {
  const letter = new PriceIncreaseLetter({
    increaseId: 1,
    increaseName: "ZZ 10%",
    status: "applied",
    effectiveDate: "2031-03-01" as PriceIncreaseLetter["effectiveDate"],
    customerCode: "ZZLOT" as PriceIncreaseLetter["customerCode"],
    customerName: "ZZ Lot",
    address: { name: "", lines: [], city: "", region: "", postcode: "", country: "", phone: "" },
    currencyCode: "CAD",
    pct: 10,
    items: [
      new PriceIncreaseLetterItem({
        partNo: "ZZ1000",
        specNo: null,
        description: "ZZ box",
        customerRef: "",
        basis,
        quantity,
        oldPrice: 2,
        newPrice: 2.2,
        priceUnitCode,
      }),
    ],
  });
  return letterText(letter, "ZZ")
    .split("\n")
    .find((l) => l.startsWith("ZZ1000"));
};

it("gives each price per the unit it is sold by", () => {
  expect(lineOf("EAC", "break", 500)).toBe("ZZ1000 ZZ box, 500: 2.000 -> 2.200 each (CAD)");
  expect(lineOf("THO", "break", 500)).toBe(
    "ZZ1000 ZZ box, 500: 2,000.00 -> 2,200.00 per 1,000 (CAD)",
  );
  // A quoted lot is a price for the whole quantity.
  expect(lineOf("LOT", "break", 500)).toBe("ZZ1000 ZZ box, 500: 1,000.00 -> 1,100.00 lot (CAD)");
  // A price list holds for any quantity, so there is no lot to price: each.
  expect(lineOf("LOT", "band", 0)).toBe("ZZ1000 ZZ box, Any quantity: 2.000 -> 2.200 each (CAD)");
});
