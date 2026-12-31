import type { DespatchableLine, SalesOrderLine } from "@rl-one/domain";
import { describe, expect, it } from "vitest";
import {
  balanceQuantities,
  buildReadyRows,
  sharedStock,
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
      line({ allocatedStock: 40 }),
      line({ salesOrderLineId: 2, allocatedStock: 300, freeStock: 50 }),
      line({ salesOrderLineId: 3 }),
    ];
    expect(readyToShip(501, lines, TODAY)).toEqual({
      orderNo: 501,
      lines: 2,
      quantity: 140,
      direct: false,
      onStop: false,
      unpaid: false,
      partPaid: false,
      draftNo: null,
    });
  });

  it("counts stock once for a line with several call-offs", () => {
    const lines = [
      line({ callOffId: 1, callOffSeq: 1, outstanding: 50, allocatedStock: 60 }),
      line({ callOffId: 2, callOffSeq: 2, outstanding: 50, allocatedStock: 60 }),
    ];
    expect(readyToShip(501, lines, TODAY)).toMatchObject({ lines: 1, quantity: 60 });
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
    const both = [line({ dropShipPoNo: 9 }), line({ salesOrderLineId: 2, allocatedStock: 5 })];
    expect(readyToShip(501, both, TODAY)).toMatchObject({ quantity: 105, direct: false });
  });

  it("says so when the customer is on stop, or every line is on one draft note", () => {
    const stocked = line({ allocatedStock: 100, creditStatus: "on_stop", draftNo: 12 });
    expect(readyToShip(501, [stocked], TODAY)).toMatchObject({ onStop: true, draftNo: 12 });
    const other = line({ salesOrderLineId: 2, allocatedStock: 5 });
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
      [line({ allocatedStock: 100 }), line({ salesOrderLineId: 2, allocatedStock: 100 })],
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

  it("counts stock two orders share once, for the one due first", () => {
    const at = (id: number, due: string, over: Partial<DespatchableLine> = {}) =>
      line({
        salesOrderLineId: id,
        partId: 7,
        dueOn: due as DespatchableLine["dueOn"],
        outstanding: 85,
        freeStock: 93,
        ...over,
      });
    const rows = buildReadyRows(
      [at(1, "2026-12-24"), at(2, "2026-12-22"), at(3, "2026-12-23", { allocatedStock: 80 })],
      [1, 2, 3].map(
        (id) =>
          ({
            id,
            quantity: 100,
            lineValue: 100 * id,
            priceUnitCode: "EAC",
            despatchedQty: 0,
            currencyCode: "CAD",
            exchangeRate: null,
          }) as SalesOrderLine,
      ),
      TODAY,
      () => false,
    );
    // Each on its own could go in full; together there are 93 free and 80 on the third's job.
    expect(rows.map((r) => r.shipQty)).toEqual([85, 85, 85]);
    // 85 at $2, then 80 + 5 at $3, then the last 3 at $1.
    expect(sharedStock(rows)).toEqual({ quantity: 173, valueCad: 85 * 2 + 85 * 3 + 3 });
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
});
