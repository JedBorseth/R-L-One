import { type PriceCurrency, SupplierRequest } from "@rl-one/domain";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
import { compareRequests } from "@/lib/compare-requests";

const cad: PriceCurrency = { currencyCode: "CAD", exchangeRate: null };
const board = { materialId: 1, grade: "ZZ 32 C", width16ths: 768, length16ths: 1536 };

interface Priced {
  readonly quantity: number;
  readonly per: string;
  readonly price: number | null;
}

const request = (requestNo: number, breaks: ReadonlyArray<Priced>, sheet: typeof board | null) =>
  Schema.decodeUnknownSync(SupplierRequest)({
    requestNo,
    status: "replied",
    supplierCode: `ZZ${requestNo}`,
    supplierName: `ZZ Mill ${requestNo}`,
    supplierEmail: "",
    currencyCode: "CAD",
    groupNo: 1,
    orders: [],
    specNo: null,
    customerCode: null,
    quoteNo: null,
    quoteReference: null,
    description: "ZZ goods",
    notes: "",
    replyBy: null,
    items: [
      {
        seq: 1,
        specNo: null,
        customerCode: null,
        description: "ZZ goods",
        details: null,
        board: sheet,
      },
    ],
    breaks: breaks.map((b, i) => ({
      seq: i + 1,
      itemSeq: 1,
      quantity: b.quantity,
      unitCode: "EAC",
      priceUnitCode: b.per,
      price: b.price,
    })),
    createdAt: new Date(0),
    createdByName: null,
    sentAt: null,
    sentByName: null,
    sentMethod: null,
    sentTo: "",
    repliedOn: null,
    replyNote: "",
    cancelledAt: null,
  });

const lowest = (
  requests: ReadonlyArray<SupplierRequest>,
  buying: (r: SupplierRequest) => PriceCurrency = () => cad,
) => compareRequests(requests, buying).map((r) => r.cheapest);

describe("compareRequests", () => {
  it("compares in Canadian dollars, and marks nobody without a rate", () => {
    const two = [
      request(1, [{ quantity: 500, per: "MSF", price: 90 }], board),
      request(2, [{ quantity: 500, per: "MSF", price: 70 }], board),
    ];
    const us = (exchangeRate: number | null) => (r: SupplierRequest) =>
      r.requestNo === 2 ? { currencyCode: "USD", exchangeRate } : cad;
    expect(lowest(two, us(1.4))).toEqual([[1]]);
    expect(lowest(two, us(1.2))).toEqual([[2]]);
    expect(lowest(two, us(null))).toEqual([[]]);
  });

  it("puts prices per sheet, per 1,000 and for the lot on one footing", () => {
    // 32 ft² a sheet: $2.56 a sheet is $80 per MSF.
    expect(
      lowest([
        request(1, [{ quantity: 500, per: "EAC", price: 2.56 }], board),
        request(2, [{ quantity: 500, per: "MSF", price: 85 }], board),
      ]),
    ).toEqual([[1]]);
    expect(
      lowest([
        request(1, [{ quantity: 1000, per: "THO", price: 110 }], null),
        request(2, [{ quantity: 1000, per: "LOT", price: 100 }], null),
        request(3, [{ quantity: 1000, per: "EAC", price: 0.12 }], null),
      ]),
    ).toEqual([[2]]);
  });

  it("matches quantities, not places, and marks nothing that has one answer", () => {
    const rows = compareRequests(
      [
        request(
          1,
          [
            { quantity: 500, per: "EAC", price: 1 },
            { quantity: 1000, per: "EAC", price: 0.9 },
          ],
          null,
        ),
        request(2, [{ quantity: 1000, per: "EAC", price: 0.8 }], null),
      ],
      () => cad,
    );
    expect(rows.map((r) => [r.quantity, [...r.prices.keys()], r.cheapest])).toEqual([
      [500, [1], []],
      [1000, [1, 2], [2]],
    ]);
  });
});
