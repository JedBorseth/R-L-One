import { expect, layer } from "@effect/vitest";
import {
  type IsoDate,
  ORDER_STAGES,
  type OrderStage,
  SalesOrderRpcs,
  SummaryRpcs,
  staffUserWithRoles,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { SalesOrderHandlers } from "../src/sales/handlers.ts";
import { Sequences } from "../src/shared/index.ts";
import { SummaryHandlers } from "../src/summaries/handlers.ts";
import { as, asRoles, fixtures, testLayer, zz } from "./support.ts";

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
  const sql = yield* SqlClient.SqlClient;
  const sequences = yield* Sequences;
  const customerCode = yield* fixtures.customer(zz("C"));

  const pallet = (partId: number, quantity: number, woNo: number | null) =>
    sql`INSERT INTO pallets (part_id, quantity, works_order_no)
        VALUES (${partId}, ${quantity}, ${woNo})`;

  const job = (
    partId: number,
    lineId: number | null,
    status: "open" | "in_progress" | "complete",
    kitWoNo: number | null = null,
  ) =>
    Effect.gen(function* () {
      const woNo = yield* sequences.next("job");
      yield* sql`
        INSERT INTO works_orders (wo_no, sales_order_line_id, part_id, quantity, due_on, status,
                                  kit_wo_no)
        VALUES (${woNo}, ${lineId}, ${partId}, 100, '2100-01-01', ${status}, ${kitWoNo})
      `;
      return woNo;
    });

  /** A finished part, its spec cut from a stock sheet of its own (`sheet`) or needing none. */
  const part = (needsBoard: boolean) =>
    Effect.gen(function* () {
      const { specVersionId } = yield* fixtures.spec(customerCode);
      const id = yield* fixtures.finishedPart(specVersionId, customerCode);
      if (!needsBoard) return { id, sheet: 0 };
      const board = yield* fixtures.boardPart();
      yield* sql`UPDATE spec_versions SET stock_board_part_id = ${board.partId}
                 WHERE id = ${specVersionId}`;
      return { id, sheet: board.partId };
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
      const [row] = yield* sql<{ id: number }>`
        INSERT INTO sales_order_lines (order_no, line_no, part_id, order_type, quantity, price,
                                       due_on, despatched_qty, status)
        VALUES (${orderNo}, ${lineNo}, ${partId}, ${orderType}, 100, 1, '2100-01-01',
                ${state === "shipped_some" || state === "line_complete" ? 40 : 0}, ${status})
        RETURNING id
      `;
      const lineId = row!.id;
      switch (state) {
        case "no_board": {
          // Its sheets are on order for it, so not here.
          const woNo = yield* job(partId, lineId, "open");
          const supplierCode = yield* fixtures.supplier();
          const [po] = yield* sql<{ poNo: number }>`
            INSERT INTO purchase_orders (po_no, type, category, supplier_code)
            VALUES (next_number('purchase'), 'board', 'raw_material', ${supplierCode})
            RETURNING po_no AS "poNo"
          `;
          yield* sql`
            INSERT INTO purchase_order_lines (po_no, line_no, part_id, quantity, works_order_no)
            VALUES (${po!.poNo}, 1, ${sheet}, 100, ${woNo})
          `;
          // Free sheets of the size don't help: the job has its own coming.
          yield* pallet(sheet, 500, null);
          break;
        }
        case "board_held":
          yield* pallet(sheet, 100, yield* job(partId, lineId, "open"));
          break;
        case "board_issued": {
          const woNo = yield* job(partId, lineId, "open");
          const [p] = yield* sql<{ id: number }>`
            INSERT INTO pallets (part_id, quantity) VALUES (${sheet}, 0) RETURNING id
          `;
          yield* sql`
            INSERT INTO material_issues (wo_no, pallet_id, part_id, quantity)
            VALUES (${woNo}, ${p!.id}, ${sheet}, 100)
          `;
          break;
        }
        case "free_stock_sheets":
          yield* job(partId, lineId, "open");
          yield* pallet(sheet, 500, null);
          break;
        case "no_free_stock_sheets":
          // The only sheets are held for another job.
          yield* job(partId, lineId, "open");
          yield* pallet(sheet, 500, yield* job(partId, null, "open"));
          break;
        case "no_board_needed":
        case "shipped_some":
          yield* job(partId, lineId, "open");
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
          yield* pallet(partId, 60, null);
          yield* pallet(partId, 40, null);
          break;
        case "from_stock_none":
          // Stock held for someone else's job is not this line's.
          yield* pallet(partId, 100, yield* job(partId, null, "complete"));
          break;
        case "kit_running":
        case "kit_no_board": {
          const kit = yield* job(partId, lineId, "open");
          const component = yield* part(true);
          yield* sql`INSERT INTO kit_job_components (kit_wo_no, seq, part_id, qty_per_kit)
                     VALUES (${kit}, 1, ${component.id}, 1)`;
          yield* job(component.id, null, state === "kit_running" ? "in_progress" : "open", kit);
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
      const orderNo = yield* sequences.next("sales_order");
      yield* sql`
        INSERT INTO sales_orders (order_no, customer_code, order_date, status)
        VALUES (${orderNo}, ${customerCode}, '2099-12-01', ${status})
      `;
      for (const [i, state] of lines.entries()) yield* line(orderNo, i + 1, state);
      return orderNo;
    }).pipe(Effect.orDie);
  return { customerCode, order };
});

layer(testLayer(Layer.mergeAll(SummaryHandlers, SalesOrderHandlers)))(
  "open orders by stage",
  (it) => {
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

    it.effect(
      "follows each line at the stage its order counts at: the furthest-behind open one",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const { order } = yield* shop;
          const client = yield* RpcTest.makeClient(SummaryRpcs);
          const id = `zz-${zz("F").toLowerCase()}`;
          const follower = staffUserWithRoles(
            { id, email: `${id}@rlpackaging.ca`, name: "ZZ Follower" },
            ["sales"],
          );
          yield* sql`INSERT INTO auth_user (id, name, email, email_verified)
                     VALUES (${id}, 'ZZ Follower', ${follower.email}, true)`;
          for (const [name, lines, stage] of cases) {
            const orderNo = yield* order(lines);
            yield* sql`INSERT INTO record_watches (user_id, record_kind, record_key, watching)
                       VALUES (${id}, 'salesOrder', ${String(orderNo)}, true)`;
            const { lines: followed } = yield* client
              .listFollowedLines({ asOf: "2099-12-15" as IsoDate, show: "starred" })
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
        }),
      60_000,
    );

    it.effect.each(cases)(
      "counts an order once: %s",
      ([, lines, stage]) =>
        Effect.gen(function* () {
          const { customerCode, order } = yield* shop;
          yield* order(lines);
          const client = yield* RpcTest.makeClient(SummaryRpcs);
          expect(yield* client.ordersByStage({ customerCode })).toEqual({
            total: 1,
            stages: ORDER_STAGES.map((s) => ({ stage: s, orders: s === stage ? 1 : 0 })),
          });
        }),
      30_000,
    );

    it.effect(
      "counts every open order in exactly one stage, and only open ones",
      () =>
        Effect.gen(function* () {
          const { customerCode, order } = yield* shop;
          for (const [, lines] of cases) yield* order(lines);
          yield* order(["no_board"], "cancelled");
          yield* order(["line_complete"], "complete");
          const client = yield* RpcTest.makeClient(SummaryRpcs);
          const mine = yield* client.ordersByStage({ customerCode });
          expect(mine.total).toBe(cases.length);
          expect(mine.stages).toEqual(
            ORDER_STAGES.map((stage) => ({
              stage,
              orders: cases.filter(([, , s]) => s === stage).length,
            })),
          );
          // Everyone's: these among them, and still each once.
          const all = yield* client.ordersByStage({});
          expect(all.total).toBeGreaterThanOrEqual(cases.length);
          expect(all.stages.reduce((n, s) => n + s.orders, 0)).toBe(all.total);
        }),
      30_000,
    );

    it.effect(
      "gives each open order in the order book its stage, and filters by rep, due date and stage",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const { customerCode, order } = yield* shop;
          const rep = yield* fixtures.referenceCode("rep", zz("R"));
          yield* sql`UPDATE customers SET rep_code = ${rep} WHERE code = ${customerCode}`;
          yield* order(["in_stock"]);
          yield* order(["running"]);
          yield* order(["no_board", "in_stock"]);
          yield* order(["line_complete"], "complete");
          const client = yield* RpcTest.makeClient(SalesOrderRpcs);
          const stagesOf = (rows: ReadonlyArray<{ orderNo: number; stage: OrderStage | null }>) =>
            [...rows].sort((a, b) => a.orderNo - b.orderNo).map((r) => r.stage);

          const all = yield* client.pageSalesOrders({ customerCode });
          expect(stagesOf(all.rows)).toEqual([
            "ready_to_ship",
            "in_production",
            "waiting_materials",
            null,
          ]);
          expect(all.rows.every((r) => r.repCode === rep)).toBe(true);
          // The same stage the dashboard counts it in.
          const counted = yield* SummaryRpcs.pipe(
            RpcTest.makeClient,
            Effect.flatMap((c) => c.ordersByStage({ customerCode })),
          );
          for (const { stage, orders } of counted.stages) {
            expect(all.rows.filter((r) => r.stage === stage).length).toBe(orders);
          }

          // The rep's orders are this customer's; another rep, or none, has none of them.
          const mine = yield* client.pageSalesOrders({ repCodes: [rep], limit: 500 });
          expect(mine.rows.map((r) => r.orderNo).sort()).toEqual(
            all.rows.map((r) => r.orderNo).sort(),
          );
          const other = yield* fixtures.referenceCode("rep", zz("R"));
          expect((yield* client.pageSalesOrders({ repCodes: [other] })).rows).toEqual([]);
          expect((yield* client.pageSalesOrders({ customerCode, repCodes: [""] })).rows).toEqual(
            [],
          );

          // Due by a day: open orders with an open line due by then.
          const before = yield* client.pageSalesOrders({
            customerCode,
            dueBy: "2099-12-31" as IsoDate,
          });
          expect(before.rows).toEqual([]);
          const due = yield* client.pageSalesOrders({
            customerCode,
            dueBy: "2100-01-01" as IsoDate,
          });
          expect(stagesOf(due.rows)).toEqual([
            "ready_to_ship",
            "in_production",
            "waiting_materials",
          ]);

          const some = yield* client.pageSalesOrders({
            customerCode,
            stages: ["ready_to_ship", "in_production"],
          });
          expect(stagesOf(some.rows)).toEqual(["ready_to_ship", "in_production"]);
        }),
      30_000,
    );

    it.effect("shows anyone who sees orders, and no one else", () =>
      Effect.gen(function* () {
        const client = yield* RpcTest.makeClient(SummaryRpcs);
        yield* client.ordersByStage({}).pipe(asRoles(["shopfloor"]));
        const refused = yield* client.ordersByStage({}).pipe(asRoles(["driver"]), Effect.flip);
        expect(refused).toMatchObject({ _tag: "Forbidden", permission: "orders.view" });
      }),
    );
  },
);
