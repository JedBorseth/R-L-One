import { expect, it } from "vitest";
import { quotedStart, supplierNamed } from "../src/components/outwork/quoted-start.ts";

const suppliers = [
  { code: "ZZP1", name: "ZZ Litho Printers Ltd.", currencyCode: "CAD" },
  { code: "ZZP2", name: "ZZ Coatings", currencyCode: "USD" },
  { code: "ZZP3", name: "ZZ Coatings West", currencyCode: "CAD" },
];
const quoted = {
  label: "ZZ litho print",
  supplier: "zz litho printers",
  currencyCode: "CAD",
  per: "piece",
  price: 0.36,
  shipping: 150,
} as const;

it("finds the supplier a quote names by its name or code, never one of two it could be", () => {
  expect(supplierNamed("ZZ-Litho Printers", suppliers)?.code).toBe("ZZP1");
  expect(supplierNamed("zzp2", suppliers)?.code).toBe("ZZP2");
  expect(supplierNamed("ZZ Coat", suppliers)).toBeUndefined();
  expect(supplierNamed("", suppliers)).toBeUndefined();
});

it("starts the order from the quote's price and shipping, by the piece or as one lot", () => {
  expect(quotedStart(quoted, 1000, null, suppliers)).toEqual({
    supplierCode: "ZZP1",
    quantity: 1000,
    unitCode: "EAC",
    price: 0.36,
    shipping: 150,
    check: null,
  });
  expect(quotedStart({ ...quoted, per: "order", price: 90 }, 1000, null, suppliers)).toMatchObject({
    quantity: 1,
    unitCode: "LOT",
    price: 90,
  });
});

it("leaves the price to type when the supplier bills in another currency, and says why", () => {
  const start = quotedStart({ ...quoted, supplier: "ZZ Coatings" }, 1000, null, suppliers);
  expect(start).toMatchObject({ supplierCode: "ZZP2", price: undefined, shipping: undefined });
  expect(start.check).toContain("bills in USD");
  expect(quotedStart({ ...quoted, supplier: "ZZ Nobody" }, 1000, null, suppliers)).toMatchObject({
    supplierCode: "",
    price: 0.36,
    check: expect.stringContaining("isn't on the supplier list"),
  });
});
