import type { DespatchableLine, SalesOrderLine } from "@rl-one/domain";
import { describe, expect, it } from "vitest";
import {
  balanceQuantities,
  buildReadyRows,
  readyTotals,
  shipTogether,
  stockShort,
  valueTogether,
  withStockLeft,
} from "../src/components/despatch/model.ts";
import { readyToShip } from "../src/components/despatch/ready-to-ship.tsx";

const TODAY = "2026-12-21";

/** An order line for 100 with nothing in stock. */
const line = (over: Partial<DespatchableLine>): DespatchableLine =>
  ({
    salesOrderLineId: 1,
    orderNo: 501,
    lineNo: 1,
    dueOn: TODAY,
    outstanding: 100,
    allocatedStock: 0,
    freeStock: 0,
    readyQty: 0,
    partId: 1,
    partNo: "ZZ1",
    deliveryAddressId: null,
    city: "",
    callOffId: null,
    callOffSeq: null,
    callOffReference: null,
    unscheduled: false,
    draftNo: null,
    dropShipPoNo: null,
    lastCarrier: null,
    creditStatus: "clear",
    prepaymentDue: false,
    partPaid: false,
    ...over,
  }) as DespatchableLine;

describe("what an order could ship now", () => {
  it("is nothing without stock", () => {
    expect(readyToShip(501, [], TODAY)).toBeNull();
    expect(readyToShip(501, [line({})], TODAY)).toBeNull();
  });

  it("adds up the lines, each up to what it still needs", () => {
    const lines = [
      line({ allocatedStock: 40, readyQty: 40 }),
      line({ salesOrderLineId: 2, allocatedStock: 300, readyQty: 100 }),
      line({ salesOrderLineId: 3 }),
    ];
    expect(readyToShip(501, lines, TODAY)).toEqual({
      orderNo: 501,
      lines: 2,
      quantity: 140,
      promised: 0,
      direct: false,
      onStop: false,
      unpaid: false,
      partPaid: false,
      draftNo: null,
    });
  });

  it("adds up what each line is promised, not the stock they all want", () => {
    const wants = (id: number, readyQty: number) =>
      line({ salesOrderLineId: id, freeStock: 70, readyQty });
    const lines = [wants(1, 70), wants(2, 0), wants(3, 0), wants(4, 0)];
    expect(readyToShip(501, lines, TODAY)).toMatchObject({ lines: 1, quantity: 70, promised: 0 });
    // All of it is another order's, due first: nothing is ready, though 70 are there.
    expect(readyToShip(501, lines.slice(1), TODAY)).toMatchObject({
      lines: 0,
      quantity: 0,
      promised: 70,
    });
  });

  it("counts what a supplier ships direct in full", () => {
    // Whatever stock of the item we hold: it is not what the customer gets.
    for (const freeStock of [0, 40, 900]) {
      const direct = line({ dropShipPoNo: 9, freeStock });
      expect(readyToShip(501, [direct], TODAY)).toMatchObject({ quantity: 100, direct: true });
      expect(buildReadyRows([direct], undefined, TODAY, () => false)[0]).toMatchObject({
        dropShip: true,
        shipQty: 100,
      });
    }
    const both = [
      line({ dropShipPoNo: 9 }),
      line({ salesOrderLineId: 2, allocatedStock: 5, readyQty: 5 }),
    ];
    expect(readyToShip(501, both, TODAY)).toMatchObject({ quantity: 105, direct: false });
  });

  it("says so when the customer is on stop, or every line is on one draft note", () => {
    const stocked = line({
      allocatedStock: 100,
      readyQty: 100,
      creditStatus: "on_stop",
      draftNo: 12,
    });
    expect(readyToShip(501, [stocked], TODAY)).toMatchObject({ onStop: true, draftNo: 12 });
    const other = line({ salesOrderLineId: 2, allocatedStock: 5, readyQty: 5 });
    expect(readyToShip(501, [stocked, other], TODAY)).toMatchObject({ draftNo: null });
  });
});

describe("what a ready line is worth", () => {
  it("is in the order's currency, with its Canadian dollars at the order's rate", () => {
    const priced = (over: Partial<SalesOrderLine>) =>
      ({
        quantity: 100,
        lineValue: 1200,
        priceUnitCode: "EAC",
        despatchedQty: 0,
        ...over,
      }) as SalesOrderLine;
    const rows = buildReadyRows(
      [
        line({ allocatedStock: 100, readyQty: 100 }),
        line({ salesOrderLineId: 2, allocatedStock: 100, readyQty: 100 }),
      ],
      [
        priced({ id: 1, currencyCode: "CAD", exchangeRate: null }),
        priced({ id: 2, currencyCode: "USD", exchangeRate: 1.25 }),
      ],
      TODAY,
      () => false,
    );
    expect(rows.map((r) => [r.currencyCode, r.valueReady, r.valueReadyCad])).toEqual([
      ["CAD", 1200, 1200],
      ["USD", 1200, 1500],
    ]);
  });

  it("is of what is ready, not of stock promised to another order", () => {
    const wants = (id: number, readyQty: number) =>
      line({ salesOrderLineId: id, outstanding: 85, freeStock: 93, readyQty });
    const rows = buildReadyRows(
      [wants(1, 85), wants(2, 8)],
      [1, 2].map(
        (id) =>
          ({
            id,
            quantity: 100,
            lineValue: 200,
            priceUnitCode: "EAC",
            despatchedQty: 0,
            currencyCode: "CAD",
            exchangeRate: null,
          }) as SalesOrderLine,
      ),
      TODAY,
      () => false,
    );
    // Either could go in full if it went first; together there are 93.
    expect(rows.map((r) => r.shipQty)).toEqual([85, 85]);
    expect(readyTotals(rows)).toEqual({ quantity: 93, valueCad: 186 });
    expect(valueTogether(rows)).toBe(186);
    // Picked on its own, the second takes what is there.
    expect(valueTogether([rows[1]!])).toBe(170);
  });
});

describe("a BOL of lines that share stock", () => {
  const rows = buildReadyRows(
    [
      line({ lineNo: 1, freeStock: 70 }),
      line({ lineNo: 2, salesOrderLineId: 2, freeStock: 70, allocatedStock: 20 }),
      line({ lineNo: 3, salesOrderLineId: 3, partId: 2, partNo: "ZZ2", freeStock: 5 }),
    ],
    undefined,
    TODAY,
    () => false,
  );

  it("starts each line with what the ones above it leave", () => {
    expect(shipTogether(rows)).toEqual([70, 20, 5]);
    expect(
      withStockLeft([rows[0]!, { ...rows[1]!, line: { ...rows[1]!.line, allocatedStock: 0 } }]),
    ).toHaveLength(1);
  });

  it("says which item is short, and by how much", () => {
    expect(stockShort(rows, [70, 20, 5])).toBeNull();
    expect(stockShort(rows, [70, 60, 5])).toEqual({
      partNo: "ZZ1",
      orderRefs: ["501/1", "501/2"],
      wanted: 130,
      inStock: 90,
    });
  });
});

describe("what a balance list starts with", () => {
  it("is what is in stock, once between lines of one item, the ticked ones first", () => {
    const lines = [
      line({ partId: 1, freeStock: 60, allocatedStock: 10 }),
      line({ partId: 1, salesOrderLineId: 2, freeStock: 60 }),
      line({ partId: 2, salesOrderLineId: 3 }),
      line({ partId: 3, salesOrderLineId: 4, dropShipPoNo: 9 }),
    ];
    expect(balanceQuantities(lines, () => false)).toEqual([70, 0, 0, 100]);
    expect(balanceQuantities(lines, (l) => l.salesOrderLineId === 2)).toEqual([10, 60, 0, 100]);
  });

  it("is no more than a supplier delivered direct, once its PO is closed", () => {
    const from = (delivered: number | null) =>
      line({
        dropShipPoNo: 9,
        freeStock: 30,
        dropShipSupply: { poNo: 9, supplierName: "ZZ Supplier", notSent: false, delivered },
      });
    expect(balanceQuantities([from(null)], () => false)).toEqual([100]);
    expect(balanceQuantities([from(80)], () => false)).toEqual([80]);
    // All it delivered has shipped: the rest comes from our stock.
    expect(balanceQuantities([from(0)], () => false)).toEqual([30]);
    // Two call-offs of one line share it.
    expect(balanceQuantities([from(150), from(150)], () => false)).toEqual([100, 50]);
  });
});
