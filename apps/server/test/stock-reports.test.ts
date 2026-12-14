import { expect, layer } from "@effect/vitest";
import { StockReportRpcs, StockRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { Sequences } from "../src/shared/Sequences.ts";
import { StockHandlers, StockReportHandlers } from "../src/stock/handlers.ts";
import { fixtures, testLayer, zz } from "./support.ts";

/** An open works order for a finished part; returns its number. */
const worksOrder = (partId: number, quantity: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ woNo: number }>`
      INSERT INTO works_orders (wo_no, part_id, quantity, due_on)
      VALUES (next_number('sales_order'), ${partId}, ${quantity}, current_date + 14)
      RETURNING wo_no AS "woNo"
    `.pipe(Effect.orDie);
    return rows[0]!.woNo;
  });

layer(testLayer(Layer.mergeAll(StockHandlers, StockReportHandlers)))("stock reports", (it) => {
  it.effect("lists material stock against open job requirements and minimums", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const stock = yield* RpcTest.makeClient(StockRpcs);
      const reports = yield* RpcTest.makeClient(StockReportRpcs);
      const { partId: boardId } = yield* fixtures.boardPart();
      const board = yield* stock.updatePart({ id: boardId, minStock: 600 });
      yield* stock.adjustStock({ partId: boardId, quantityDelta: 100, reasonText: "opening" });

      // A job for 1000 boxes at 2 out needs 500 sheets of the board.
      const customer = yield* fixtures.customer();
      const { specVersionId } = yield* fixtures.spec(customer);
      yield* sql`
        UPDATE spec_versions SET stock_board_part_id = ${boardId}, number_out_chop = 2
        WHERE id = ${specVersionId}
      `.pipe(Effect.orDie);
      const finished = yield* fixtures.finishedPart(specVersionId, customer);
      yield* worksOrder(finished, 1000);

      const [line] = yield* reports.materialStockList({ search: board.partNo });
      expect(line).toMatchObject({
        partId: boardId,
        kind: "board",
        physical: 100,
        onOrder: 0,
        required: 500,
        available: -400,
        isStockBoard: true,
      });
      const required = yield* reports.materialStockList({ show: "required", kind: "board" });
      expect(required.some((l) => l.partId === boardId)).toBe(true);
      const roll = yield* reports.materialStockList({ kind: "roll", search: board.partNo });
      expect(roll).toHaveLength(0);

      // Minimum stock modes.
      const find = (lines: ReadonlyArray<{ partId: number; shortfall: number }>) =>
        lines.find((l) => l.partId === boardId);
      expect(find(yield* stock.minimumStockList({ mode: "physical" }))?.shortfall).toBe(500);
      expect(find(yield* stock.minimumStockList({}))?.shortfall).toBe(500);
      const lessOrders = find(yield* stock.minimumStockList({ mode: "availableLessOrders" }));
      expect(lessOrders).toMatchObject({ shortfall: 1000, required: 500 });
      yield* stock.adjustStock({ partId: boardId, quantityDelta: 600, reasonText: "delivery" });
      expect(find(yield* stock.minimumStockList({ mode: "physical" }))).toBeUndefined();
      expect(find(yield* stock.minimumStockList({ mode: "all" }))?.shortfall).toBe(-100);
      expect(find(yield* stock.minimumStockList({ mode: "availableLessOrders" }))?.shortfall).toBe(
        400,
      );
    }),
  );

  it.effect("values material and finished stock at pallet cost", () =>
    Effect.gen(function* () {
      const stock = yield* RpcTest.makeClient(StockRpcs);
      const reports = yield* RpcTest.makeClient(StockReportRpcs);
      const { partId: boardId } = yield* fixtures.boardPart();
      yield* stock.adjustStock({ partId: boardId, quantityDelta: 100, reasonText: "opening" });
      yield* stock.adjustStock({
        partId: boardId,
        quantityDelta: 50,
        unitCost: 4,
        reasonText: "opening",
      });

      const detailed = yield* reports.materialStockValuation({ detailed: true, include: "stock" });
      expect(detailed.basis).toContain("pallet's own unit cost");
      const line = detailed.lines.find((l) => l.partId === boardId)!;
      expect(line).toMatchObject({ quantity: 150, value: 522 });
      expect(line.averageCost).toBeCloseTo(3.48, 4);
      expect(line.pallets.map((p) => [p.quantity, p.unitCost, p.value])).toEqual([
        [100, 3.22, 322],
        [50, 4, 200],
      ]);
      const summary = yield* reports.materialStockValuation({ kind: "board" });
      expect(summary.lines.find((l) => l.partId === boardId)?.pallets).toEqual([]);
      const bespoke = yield* reports.materialStockValuation({ include: "bespoke" });
      expect(bespoke.lines.some((l) => l.partId === boardId)).toBe(false);

      const customer = yield* fixtures.customer(zz("C"), { name: "ZZ Retained Ltd" });
      const { specVersionId } = yield* fixtures.spec(customer);
      const finished = yield* fixtures.finishedPart(specVersionId, customer);
      const where = yield* fixtures.referenceCode("location", zz("L"));
      yield* stock.adjustStock({
        partId: finished,
        quantityDelta: 200,
        unitCost: 0.75,
        reasonText: "opening",
        locationCode: where,
      });
      const valuation = yield* reports.finishedStockValuation({ customerCode: customer });
      expect(valuation.lines).toMatchObject([
        {
          partId: finished,
          customerName: "ZZ Retained Ltd",
          quantity: 200,
          averageCost: 0.75,
          value: 150,
          lastMovementOn: valuation.asAt,
        },
      ]);
      expect(valuation.totalValue).toBe(150);
      const atLocation = yield* reports.finishedStockValuation({
        customerCode: customer,
        locationCode: "WHSE",
      });
      expect(atLocation.lines).toHaveLength(0);
    }),
  );

  it.effect("shows customer stock against open orders and ages held pallets", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const stock = yield* RpcTest.makeClient(StockRpcs);
      const reports = yield* RpcTest.makeClient(StockReportRpcs);
      const customer = yield* fixtures.customer(zz("C"), { name: "ZZ Status Ltd" });
      const { specVersionId } = yield* fixtures.spec(customer);
      const partId = yield* fixtures.finishedPart(specVersionId, customer);
      const old = yield* stock.adjustStock({
        partId,
        quantityDelta: 200,
        unitCost: 1,
        reasonText: "opening",
      });
      const orderNo = yield* (yield* Sequences).next("sales_order");
      yield* sql`
        INSERT INTO sales_orders (order_no, customer_code, customer_po)
        VALUES (${orderNo}, ${customer}, 'ZZPO-1')
      `.pipe(Effect.orDie);
      yield* sql`
        INSERT INTO sales_order_lines (order_no, line_no, part_id, order_type, quantity, price,
                                       due_on, despatched_qty)
        VALUES (${orderNo}, 1, ${partId}, 'sales_only', 400, 2, '2026-12-20', 100)
      `.pipe(Effect.orDie);
      yield* worksOrder(partId, 500);

      const [status] = yield* reports.customerStockStatus({ customerCode: customer });
      expect(status).toMatchObject({
        partId,
        customerName: "ZZ Status Ltd",
        physical: 200,
        free: 200,
        ordered: 300,
        balance: -100,
        inProduction: 500,
        nextDueOn: "2026-12-20",
        orders: [
          { orderNo, lineNo: 1, customerPo: "ZZPO-1", dueOn: "2026-12-20", outstanding: 300 },
        ],
      });

      // A pallet booked 200 days ago is retained stock; today's is not (default 90 days).
      yield* sql`
        UPDATE pallets SET created_at = now() - interval '200 days' WHERE id = ${old.id}
      `.pipe(Effect.orDie);
      yield* stock.adjustStock({ partId, quantityDelta: 10, reasonText: "found" });
      const retained = yield* reports.customerStockRetention({ customerCode: customer });
      expect(retained).toHaveLength(1);
      expect(retained[0]).toMatchObject({ palletId: old.id, quantity: 200, value: 200 });
      expect(retained[0]!.ageDays).toBeGreaterThanOrEqual(199);
      const today = new Date().toISOString().slice(0, 10) as never;
      const all = yield* reports.customerStockRetention({
        customerCode: customer,
        bookedBefore: today,
      });
      expect(all.length).toBeGreaterThanOrEqual(1);
    }),
  );
});
