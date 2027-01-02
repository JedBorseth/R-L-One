import { expect } from "@effect/vitest";
import { ORDER_STAGES, type OrderStage } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { jobWithoutSteps, newItem, purchaseOrder, salesOrder } from "./records.ts";
import {
  as,
  asRoles,
  day,
  fixtures,
  insert,
  refusedAs,
  rpc,
  staffNamed,
  suite,
  update,
  zz,
} from "./support.ts";

/**
 * Open orders by stage, and the order book's stage of each order. Each test asks about the
 * orders of a customer of its own.
 */

type LineState =
  | "no_board"
  | "board_held"
  | "board_issued"
  | "no_free_stock_sheets"
  | "free_stock_sheets"
  | "no_board_needed"
  | "running"
  | "running_part_stock"
  | "finished_short"
  | "in_stock"
  | "bought_in"
  | "from_stock_none"
  | "no_job"
  | "kit_running"
  | "kit_no_board"
  | "shipped_some"
  | "line_complete"
  | "line_cancelled";

/** A customer, and orders of theirs, each line for 100 in a given state. */
const shop = Effect.gen(function* () {
  const customerCode = yield* fixtures.customer();

  const pallet = (partId: number, quantity: number, worksOrderNo: number | null = null) =>
    insert("pallets", { partId, quantity, worksOrderNo });

  const job = (
    partId: number,
    salesOrderLineId: number | null,
    status: "open" | "in_progress" | "complete" = "open",
    kitWoNo: number | null = null,
  ) => jobWithoutSteps(partId, { salesOrderLineId, dueOn: "2100-01-01", status, kitWoNo });

  /** A finished part, its spec cut from a stock sheet of its own (`sheet`) or needing none. */
  const part = (needsBoard: boolean) =>
    Effect.gen(function* () {
      const { partId: id, specVersionId } = yield* newItem({ customerCode });
      if (!needsBoard) return { id, sheet: 0 };
      const { partId: sheet } = yield* fixtures.boardPart();
      yield* update("spec_versions", { id: specVersionId }, { stockBoardPartId: sheet });
      return { id, sheet };
    });

  const line = (orderNo: number, lineNo: number, state: LineState) =>
    Effect.gen(function* () {
      const needsBoard = [
        "no_board",
        "board_held",
        "board_issued",
        "no_free_stock_sheets",
        "free_stock_sheets",
        "running",
      ].includes(state);
      const { id: partId, sheet } = yield* part(needsBoard);
      const orderType =
        state === "bought_in"
          ? "bought_in"
          : state === "from_stock_none" || state === "in_stock"
            ? "stock"
            : "sales_and_works";
      const status =
        state === "line_complete" ? "complete" : state === "line_cancelled" ? "cancelled" : "open";
      const despatchedQty = state === "shipped_some" || state === "line_complete" ? 40 : 0;
      const lineId = yield* insert("sales_order_lines", {
        orderNo,
        lineNo,
        partId,
        orderType,
        quantity: 100,
        price: 1,
        dueOn: "2100-01-01",
        despatchedQty,
        status,
      });
      switch (state) {
        case "no_board": {
          // Its sheets are on order for it, so not here.
          const worksOrderNo = yield* job(partId, lineId);
          yield* purchaseOrder(yield* fixtures.supplier(), [
            { partId: sheet, quantity: 100, worksOrderNo },
          ]);
          // Free sheets of the size don't help: the job has its own coming.
          yield* pallet(sheet, 500);
          break;
        }
        case "board_held":
          yield* pallet(sheet, 100, yield* job(partId, lineId));
          break;
        case "board_issued": {
          const woNo = yield* job(partId, lineId);
          const palletId = yield* pallet(sheet, 0);
          yield* insert("material_issues", { woNo, palletId, partId: sheet, quantity: 100 });
          break;
        }
        case "free_stock_sheets":
          yield* job(partId, lineId);
          yield* pallet(sheet, 500);
          break;
        case "no_free_stock_sheets":
          // The only sheets are held for another job.
          yield* job(partId, lineId);
          yield* pallet(sheet, 500, yield* job(partId, null));
          break;
        case "no_board_needed":
        case "shipped_some":
          yield* job(partId, lineId);
          break;
        case "running":
          yield* job(partId, lineId, "in_progress");
          break;
        case "running_part_stock":
          yield* pallet(partId, 30, yield* job(partId, lineId, "in_progress"));
          break;
        case "finished_short":
          yield* pallet(partId, 98, yield* job(partId, lineId, "complete"));
          break;
        case "in_stock":
          yield* pallet(partId, 60);
          yield* pallet(partId, 40);
          break;
        case "from_stock_none":
          // Stock held for someone else's job is not this line's.
          yield* pallet(partId, 100, yield* job(partId, null, "complete"));
          break;
        case "kit_running":
        case "kit_no_board": {
          const kitWoNo = yield* job(partId, lineId);
          const component = yield* part(true);
          yield* insert("kit_job_components", {
            kitWoNo,
            seq: 1,
            partId: component.id,
            qtyPerKit: 1,
          });
          yield* job(component.id, null, state === "kit_running" ? "in_progress" : "open", kitWoNo);
          break;
        }
        default:
          break;
      }
    });

  const order = (
    lines: ReadonlyArray<LineState>,
    status: "open" | "complete" | "cancelled" = "open",
  ) =>
    Effect.gen(function* () {
      const columns = { orderDate: "2099-12-01", status };
      const { orderNo } = yield* salesOrder(customerCode, [], columns);
      for (const [i, state] of lines.entries()) yield* line(orderNo, i + 1, state);
      return orderNo;
    });
  return { customerCode, order };
});

suite("open orders by stage", (it) => {
  const cases: ReadonlyArray<readonly [string, ReadonlyArray<LineState>, OrderStage]> = [
    ["board on order", ["no_board"], "waiting_materials"],
    ["no stock sheets free", ["no_free_stock_sheets"], "waiting_materials"],
    ["goods bought in, not here", ["bought_in"], "waiting_materials"],
    ["sold from stock there is none of", ["from_stock_none"], "waiting_materials"],
    ["a kit whose component has no board", ["kit_no_board"], "waiting_materials"],
    ["board held for the job", ["board_held"], "waiting_production"],
    ["board issued, nothing booked", ["board_issued"], "waiting_production"],
    ["stock sheets free", ["free_stock_sheets"], "waiting_production"],
    ["a job needing no board", ["no_board_needed"], "waiting_production"],
    ["its job cancelled", ["no_job"], "waiting_production"],
    ["no lines", [], "waiting_production"],
    ["its job running", ["running"], "in_production"],
    ["its job running, part in stock", ["running_part_stock"], "in_production"],
    ["a kit whose component is running", ["kit_running"], "in_production"],
    ["all in stock", ["in_stock"], "ready_to_ship"],
    ["its job finished a little short", ["finished_short"], "ready_to_ship"],
    ["part of a line shipped", ["shipped_some"], "part_shipped"],
    ["one line shipped, one waiting for board", ["line_complete", "no_board"], "part_shipped"],
    // Where the furthest-behind open line is.
    ["in stock, running and no board", ["in_stock", "running", "no_board"], "waiting_materials"],
    ["in stock and not started", ["in_stock", "board_held"], "waiting_production"],
    ["in stock and running", ["in_stock", "running"], "in_production"],
    ["in stock, the other line cancelled", ["in_stock", "line_cancelled"], "ready_to_ship"],
  ];

  it("follows each line at the stage its order counts at: the furthest-behind open one", function* () {
    const { order } = yield* shop;
    const follower = yield* staffNamed("ZZ Follower", ["sales"]);
    for (const [name, lines, stage] of cases) {
      const orderNo = yield* order(lines);
      yield* insert("record_watches", {
        userId: follower.id,
        recordKind: "salesOrder",
        recordKey: String(orderNo),
        watching: true,
      });
      const { lines: followed } = yield* rpc
        .listFollowedLines({ asOf: day("2099-12-15"), show: "starred" })
        .pipe(as(follower));
      const open = followed.filter((l) => l.orderNo === orderNo).map((l) => l.stage);
      expect(open, name).toHaveLength(
        lines.filter((l) => l !== "line_cancelled" && l !== "line_complete").length,
      );
      if (stage === "part_shipped") {
        // The order has shipped something; a line of it nothing left of says where it is.
        expect(["part_shipped", "waiting_materials"], name).toContain(open[0]);
      } else if (open.length > 0) {
        const furthestBehind = ORDER_STAGES.find((s) => open.includes(s));
        expect(furthestBehind, name).toBe(stage);
      }
    }
  }, 60_000);

  it.effect.each(cases)(
    "counts an order once: %s",
    ([, lines, stage]) =>
      Effect.gen(function* () {
        const { customerCode, order } = yield* shop;
        yield* order(lines);
        expect(yield* rpc.ordersByStage({ customerCode })).toEqual({
          total: 1,
          stages: ORDER_STAGES.map((s) => ({ stage: s, orders: s === stage ? 1 : 0 })),
        });
      }),
    30_000,
  );

  it("counts every open order in exactly one stage, and only open ones", function* () {
    const { customerCode, order } = yield* shop;
    for (const [, lines] of cases) yield* order(lines);
    yield* order(["no_board"], "cancelled");
    yield* order(["line_complete"], "complete");
    const mine = yield* rpc.ordersByStage({ customerCode });
    expect(mine.total).toBe(cases.length);
    expect(mine.stages).toEqual(
      ORDER_STAGES.map((stage) => ({
        stage,
        orders: cases.filter(([, , s]) => s === stage).length,
      })),
    );
    // Everyone's: these among them, and still each once.
    const all = yield* rpc.ordersByStage({});
    expect(all.total).toBeGreaterThanOrEqual(cases.length);
    expect(all.stages.reduce((n, s) => n + s.orders, 0)).toBe(all.total);
  }, 30_000);

  it("gives each open order in the order book its stage, and filters by rep, due date and stage", function* () {
    const { customerCode, order } = yield* shop;
    const rep = yield* fixtures.referenceCode("rep", zz("R"));
    yield* update("customers", { code: customerCode }, { repCode: rep });
    yield* order(["in_stock"]);
    yield* order(["running"]);
    yield* order(["no_board", "in_stock"]);
    yield* order(["line_complete"], "complete");
    const stagesOf = (rows: ReadonlyArray<{ orderNo: number; stage: OrderStage | null }>) =>
      [...rows].sort((a, b) => a.orderNo - b.orderNo).map((r) => r.stage);

    const all = yield* rpc.pageSalesOrders({ customerCode });
    expect(stagesOf(all.rows)).toEqual([
      "ready_to_ship",
      "in_production",
      "waiting_materials",
      null,
    ]);
    expect(all.rows.every((r) => r.repCode === rep)).toBe(true);

    // The rep's orders are this customer's; another rep, or none, has none of them.
    const mine = yield* rpc.pageSalesOrders({ repCodes: [rep], limit: 500 });
    expect(mine.rows.map((r) => r.orderNo).sort()).toEqual(all.rows.map((r) => r.orderNo).sort());
    const other = yield* fixtures.referenceCode("rep", zz("R"));
    expect((yield* rpc.pageSalesOrders({ repCodes: [other] })).rows).toEqual([]);
    expect((yield* rpc.pageSalesOrders({ customerCode, repCodes: [""] })).rows).toEqual([]);

    // Due by a day: open orders with an open line due by then.
    const before = yield* rpc.pageSalesOrders({ customerCode, dueBy: day("2099-12-31") });
    expect(before.rows).toEqual([]);
    const due = yield* rpc.pageSalesOrders({ customerCode, dueBy: day("2100-01-01") });
    expect(stagesOf(due.rows)).toEqual(["ready_to_ship", "in_production", "waiting_materials"]);

    const some = yield* rpc.pageSalesOrders({
      customerCode,
      stages: ["ready_to_ship", "in_production"],
    });
    expect(stagesOf(some.rows)).toEqual(["ready_to_ship", "in_production"]);
  }, 30_000);

  it("shows anyone who sees orders, and no one else", function* () {
    yield* rpc.ordersByStage({}).pipe(asRoles(["shopfloor"]));
    yield* rpc
      .ordersByStage({})
      .pipe(asRoles(["driver"]), refusedAs("Forbidden", { permission: "orders.view" }));
  });
});
