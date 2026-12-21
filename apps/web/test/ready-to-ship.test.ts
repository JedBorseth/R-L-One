import type { DespatchableLine } from "@rl-one/domain";
import { describe, expect, it } from "vitest";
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
    creditStatus: "clear",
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
      onStop: false,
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
    expect(readyToShip(501, [line({ dropShipPoNo: 9 })], TODAY)).toMatchObject({ quantity: 100 });
  });

  it("says so when the customer is on stop, or every line is on one draft note", () => {
    const stocked = line({ allocatedStock: 100, creditStatus: "on_stop", draftNo: 12 });
    expect(readyToShip(501, [stocked], TODAY)).toMatchObject({ onStop: true, draftNo: 12 });
    const other = line({ salesOrderLineId: 2, allocatedStock: 5 });
    expect(readyToShip(501, [stocked, other], TODAY)).toMatchObject({ draftNo: null });
  });
});
