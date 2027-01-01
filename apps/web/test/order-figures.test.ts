import type { SalesOrderLine } from "@rl-one/domain";
import { describe, expect, it } from "vitest";
import { orderFigures, shippedText } from "../src/components/orders/order-figures";
import { wholePercent } from "../src/components/orders/order-status";
import { priceUnitsFrom } from "../src/hooks/use-price-units";

/** A line as the server sends it: nothing is outstanding on one that is no longer open. */
const line = (
  lineNo: number,
  status: SalesOrderLine["status"],
  quantity: number,
  despatchedQty: number,
  rest: Partial<SalesOrderLine> = {},
) =>
  ({
    lineNo,
    status,
    quantity,
    despatchedQty,
    outstandingQty: status === "open" ? Math.max(quantity - despatchedQty, 0) : 0,
    lineValue: quantity,
    priceUnitCode: "EAC",
    orderType: "sales_and_works",
    ...rest,
  }) as SalesOrderLine;

const shipped = (lines: ReadonlyArray<SalesOrderLine>, prices = true) => {
  const { live, outstanding, shippedPct } = orderFigures(lines, prices, priceUnitsFrom([]));
  return { bar: Math.round(shippedPct * 100), text: shippedText(live, shippedPct), outstanding };
};

describe("how much of an order has shipped", () => {
  it("counts what a line closed short never shipped", () => {
    const short = [line(1, "complete", 125, 100)];
    const said = { bar: 80, text: "100 of 125 shipped, closed short", outstanding: 0 };
    expect(shipped(short)).toEqual(said);
    expect(shipped(short, false)).toEqual(said);
    expect(shipped([line(1, "complete", 1000, 1000), line(2, "complete", 1000, 200)])).toEqual({
      bar: 60,
      text: "60% shipped, line 2 closed short at 200 of 1,000",
      outstanding: 0,
    });
    // With a line still to ship as well.
    expect(shipped([line(1, "open", 500, 0), line(2, "complete", 500, 250)])).toEqual({
      bar: 25,
      text: "25% shipped, line 2 closed short at 250 of 500",
      outstanding: 500,
    });
  });

  it("weighs lines by value, leaves cancelled ones out and never counts past what was ordered", () => {
    expect(
      shipped([
        line(1, "complete", 100, 110, { lineValue: 300 }),
        line(2, "open", 1000, 0, { lineValue: 100 }),
        line(3, "cancelled", 1000, 0),
      ]),
    ).toEqual({ bar: 75, text: "75% shipped", outstanding: 100 });
  });

  it("says 100 only when all of it shipped, on the bar as in the words", () => {
    expect([99.4, 99.6, 99.99, 100].map(wholePercent)).toEqual([99, 99, 99, 100]);
    expect([0, 0.4, 66.7].map(wholePercent)).toEqual([0, 0, 67]);
    // A free line still to ship weighs nothing by value: the order is not all shipped.
    expect(
      shipped([line(1, "complete", 100, 100), line(2, "open", 10, 0, { lineValue: 0 })]),
    ).toMatchObject({ bar: 99, text: "99% shipped" });
  });

  it("goes by pieces on an order with no prices", () => {
    const unpriced = [line(1, "complete", 400, 400, { lineValue: 0 })];
    expect(shipped(unpriced)).toMatchObject({ bar: 100, text: "100% shipped" });
  });

  it("goes by pieces on a lot price, which is billed whole on the first load", () => {
    expect(shipped([line(1, "open", 1000, 400, { priceUnitCode: "LOT" })])).toEqual({
      bar: 40,
      text: "40% shipped",
      outstanding: 0,
    });
  });
});
