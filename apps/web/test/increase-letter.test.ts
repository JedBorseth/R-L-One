import { PriceIncreaseLetter, PriceIncreaseLetterItem } from "@rl-one/domain";
import { expect, it } from "vitest";
import { letterText } from "@/components/quotes/increases/letter-wording";

type Price = readonly [priceUnitCode: string, basis: "band" | "break", quantity: number];

/** A letter for an item going from 2.00 to 2.20 a piece at each of `prices`. */
const letterOf = (...prices: ReadonlyArray<Price>) =>
  new PriceIncreaseLetter({
    increaseId: 1,
    increaseName: "ZZ 10%",
    status: "applied",
    effectiveDate: "2031-03-01" as PriceIncreaseLetter["effectiveDate"],
    customerCode: "ZZLOT" as PriceIncreaseLetter["customerCode"],
    customerName: "ZZ Lot",
    address: { name: "", lines: [], city: "", region: "", postcode: "", country: "", phone: "" },
    currencyCode: "CAD",
    pct: 10,
    items: prices.map(
      ([priceUnitCode, basis, quantity]) =>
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
    ),
  });

/** The letter's lines for the item. */
const linesOf = (...prices: ReadonlyArray<Price>) =>
  letterText(letterOf(...prices), "ZZ")
    .split("\n")
    .filter((l) => l.startsWith("ZZ1000"));
const lineOf = (...price: Price) => linesOf(price)[0];

it("gives each price per the unit it is sold by", () => {
  expect(lineOf("EAC", "break", 500)).toBe("ZZ1000 ZZ box, 500: $2.000 -> $2.200 each (CAD)");
  expect(lineOf("THO", "break", 500)).toBe(
    "ZZ1000 ZZ box, 500: $2,000.00 -> $2,200.00 per 1,000 (CAD)",
  );
  // A quoted lot is a price for the whole quantity.
  expect(lineOf("LOT", "break", 500)).toBe("ZZ1000 ZZ box, 500: $1,000.00 -> $1,100.00 lot (CAD)");
  // A price list holds for any quantity, so there is no lot to price: each.
  expect(lineOf("LOT", "band", 0)).toBe("ZZ1000 ZZ box, Any quantity: $2.000 -> $2.200 each (CAD)");
});

it("lists every break, and the price list as the price of the other quantities", () => {
  const lines = linesOf(["EAC", "break", 500], ["EAC", "break", 5000], ["EAC", "band", 0]);
  expect(lines.map((l) => /box, (.+):/.exec(l)?.[1])).toEqual(["500", "5,000", "Other quantities"]);
});

it("says the new prices are billed by the day goods ship, as they are", () => {
  const text = letterText(letterOf(["EAC", "break", 500]), "ZZ");
  expect(text).toContain("Starting March 1, 2031, prices on your items will increase by 10%.");
  expect(text).toContain("What we ship before that date is billed at your current prices.");
  expect(text).toContain("including orders you have already placed");
});
