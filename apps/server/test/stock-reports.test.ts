import { expect } from "@effect/vitest";
import type { IsoDate } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { IMPORT_USER } from "../src/orderline-import/Run.ts";
import { ProductionHandlers } from "../src/production/handlers.ts";
import { StockLedger } from "../src/shared/index.ts";
import { Sequences } from "../src/shared/Sequences.ts";
import { StockHandlers, StockReportHandlers } from "../src/stock/handlers.ts";
import { fixtures, layer, refusedAs, rpc, sql, testLayer, zz } from "./support.ts";

/** An open works order for a finished part; returns its number. */
const worksOrder = (partId: number, quantity: number) =>
  Effect.gen(function* () {
    const rows = yield* sql<{ woNo: number }>`
      INSERT INTO works_orders (wo_no, part_id, quantity, due_on)
      VALUES (next_number('sales_order'), ${partId}, ${quantity}, current_date + 14)
      RETURNING wo_no AS "woNo"
    `;
    return rows[0]!.woNo;
  });

layer(testLayer(Layer.mergeAll(StockHandlers, StockReportHandlers, ProductionHandlers)))(
  "stock reports",
  (it) => {
    it("counts stock made on a stock job as free, and an order's or a kit's as held", function* () {
      const customer = yield* fixtures.customer(zz("C"));
      const { specVersionId } = yield* fixtures.spec(customer);
      const partId = yield* fixtures.finishedPart(specVersionId, customer);
      yield* sql`UPDATE parts SET min_stock = 100 WHERE id = ${partId}`;

      // A stock job's 150 is free stock: the part is not short of its minimum of 100.
      const stockJob = yield* rpc.createStockWorksOrder({
        partId,
        quantity: 150,
        dueOn: "2033-03-03" as IsoDate,
      });
      yield* rpc.bookToStock({ woNo: stockJob.woNo, quantity: 150 });

      // An order's job holds its 40 for the order line.
      const orderNo = yield* (yield* Sequences).next("sales_order");
      yield* sql`
        INSERT INTO sales_orders (order_no, customer_code) VALUES (${orderNo}, ${customer})
      `;
      const [line] = yield* sql<{ id: number }>`
        INSERT INTO sales_order_lines (order_no, line_no, part_id, order_type, quantity, price,
                                       due_on)
        VALUES (${orderNo}, 1, ${partId}, 'sales_and_works', 40, 2, '2033-03-03')
        RETURNING id
      `;
      const orderWo = orderNo * 100 + 1;
      yield* sql`
        INSERT INTO works_orders (wo_no, sales_order_line_id, part_id, quantity, due_on)
        VALUES (${orderWo}, ${line!.id}, ${partId}, 40, '2033-03-03')
      `;
      yield* rpc.bookToStock({ woNo: orderWo, quantity: 40 });

      // A kit's component job holds its 25 for the kit.
      const kitWo = yield* worksOrder(partId, 5);
      const componentWo = yield* worksOrder(partId, 25);
      yield* sql`UPDATE works_orders SET kit_wo_no = ${kitWo} WHERE wo_no = ${componentWo}`;
      yield* rpc.bookToStock({ woNo: componentWo, quantity: 25 });

      const [status] = yield* rpc.customerStockStatus({ customerCode: customer });
      expect(status).toMatchObject({ physical: 215, allocated: 65, free: 150 });
      const [part] = yield* rpc.listParts({ customerCode: customer });
      expect(part).toMatchObject({ physical: 215, allocated: 65, free: 150 });
      const short = yield* rpc.minimumStockList({ customerCode: customer });
      expect(short.map((l) => l.partId)).not.toContain(partId);
      const free = yield* rpc.listPallets({ partId, freeOnly: true });
      expect(free.map((p) => p.quantity)).toEqual([150]);
      // The retention report still names the job each pallet came from.
      const pallets = yield* rpc.customerStockRetention({
        customerCode: customer,
        bookedBefore: "2099-01-01" as IsoDate,
      });
      expect(pallets.map((p) => p.worksOrderNo).sort()).toEqual(
        [stockJob.woNo, orderWo, componentWo].sort(),
      );
    });

    it("reviews finished stock by what shipped, its cover and its maximum", function* () {
      const customer = yield* fixtures.customer(zz("C"));
      const { specVersionId } = yield* fixtures.spec(customer);
      const partId = yield* fixtures.finishedPart(specVersionId, customer);
      const line = (show: "review" | "all" = "all") =>
        rpc
          .finishedStockCover({ customerCode: customer, show })
          .pipe(Effect.map((lines) => lines.find((l) => l.partId === partId)));

      const orderNo = yield* (yield* Sequences).next("sales_order");
      yield* sql`
          INSERT INTO sales_orders (order_no, customer_code) VALUES (${orderNo}, ${customer})
        `;
      const [orderLine] = yield* sql<{ id: number }>`
          INSERT INTO sales_order_lines (order_no, line_no, part_id, order_type, quantity, price,
                                         due_on)
          VALUES (${orderNo}, 1, ${partId}, 'sales_only', 9000, 2, current_date)
          RETURNING id
        `;
      const ship = (daysAgo: number, quantity: number, status = "confirmed") =>
        sql`
            WITH note AS (
              INSERT INTO despatch_notes (despatch_no, customer_code, despatch_date, status)
              VALUES (next_number('bol'), ${customer}, current_date - ${daysAgo}::int, ${status})
              RETURNING despatch_no
            )
            INSERT INTO despatch_lines (despatch_no, sales_order_line_id, part_id, quantity)
            SELECT despatch_no, ${orderLine!.id}, ${partId}, ${quantity} FROM note
          `;
      // 1,300 in the last 13 weeks is 100 a week; older, cancelled and last year's don't count.
      yield* ship(10, 400);
      yield* ship(60, 900);
      yield* ship(200, 1300);
      yield* ship(400, 5000);
      yield* ship(5, 7000, "cancelled");
      const job = yield* rpc.createStockWorksOrder({
        partId,
        quantity: 450,
        dueOn: "2033-03-03" as IsoDate,
      });
      yield* rpc.bookToStock({ woNo: job.woNo, quantity: 150 });

      // 150 on the floor and 300 still to make last 4.5 weeks.
      expect(yield* line()).toMatchObject({
        free: 150,
        toMake: 300,
        available: 450,
        perWeek4: 100,
        perWeek13: 100,
        perWeek52: 50,
        weeksOfCover: 4.5,
        state: "ok",
        suggestedQty: 0,
      });
      expect(yield* line("review")).toBeUndefined();

      // Under its minimum: make it up to the maximum.
      yield* rpc.updatePart({ id: partId, minStock: 500, maxStock: 1200 });
      expect(yield* line("review")).toMatchObject({ state: "below_min", suggestedQty: 750 });
      yield* rpc.updatePart({ id: partId, minStock: 100, maxStock: 400 });
      expect(yield* line("review")).toMatchObject({ state: "over_max", suggestedQty: 0 });

      // A maximum under the minimum is refused, and so is one on board.
      yield* rpc.updatePart({ id: partId, maxStock: 50 }).pipe(refusedAs("ValidationFailed"));
      const board = yield* fixtures.boardPart();
      yield* rpc.updatePart({ id: board.partId, maxStock: 50 }).pipe(refusedAs("ValidationFailed"));
      yield* rpc.updatePart({ id: partId, maxStock: null });
      expect((yield* line())!.maxStock).toBeNull();
    });

    it("lists material stock against open job requirements and minimums", function* () {
      const { partId: boardId } = yield* fixtures.boardPart();
      const board = yield* rpc.updatePart({ id: boardId, minStock: 600 });
      yield* rpc.adjustStock({
        confirmSharedStock: true,
        partId: boardId,
        quantityDelta: 100,
        reasonText: "opening",
      });

      // A job for 1000 boxes at 2 out needs 500 sheets of the board.
      const customer = yield* fixtures.customer();
      const { specVersionId } = yield* fixtures.spec(customer);
      yield* sql`
        UPDATE spec_versions SET stock_board_part_id = ${boardId}, number_out_chop = 2
        WHERE id = ${specVersionId}
      `;
      const finished = yield* fixtures.finishedPart(specVersionId, customer);
      yield* worksOrder(finished, 1000);

      const [line] = yield* rpc.materialStockList({ search: board.partNo });
      expect(line).toMatchObject({
        partId: boardId,
        kind: "board",
        physical: 100,
        onOrder: 0,
        required: 500,
        available: -400,
        isStockBoard: true,
      });
      const required = yield* rpc.materialStockList({ show: "required", kind: "board" });
      expect(required.some((l) => l.partId === boardId)).toBe(true);
      const roll = yield* rpc.materialStockList({ kind: "roll", search: board.partNo });
      expect(roll).toHaveLength(0);

      // Minimum stock modes.
      const find = (lines: ReadonlyArray<{ partId: number; shortfall: number }>) =>
        lines.find((l) => l.partId === boardId);
      expect(find(yield* rpc.minimumStockList({ mode: "physical" }))?.shortfall).toBe(500);
      // Board is always less what jobs need, as Board inventory shows it.
      expect(find(yield* rpc.minimumStockList({}))?.shortfall).toBe(1000);
      const lessOrders = find(yield* rpc.minimumStockList({ mode: "availableLessOrders" }));
      expect(lessOrders).toMatchObject({ shortfall: 1000, required: 500 });
      yield* rpc.adjustStock({
        confirmSharedStock: true,
        partId: boardId,
        quantityDelta: 600,
        reasonText: "delivery",
      });
      expect(find(yield* rpc.minimumStockList({ mode: "physical" }))).toBeUndefined();
      expect(find(yield* rpc.minimumStockList({ mode: "all" }))?.shortfall).toBe(400);
    });

    it("values material and finished stock at pallet cost", function* () {
      const { partId: boardId } = yield* fixtures.boardPart();
      yield* rpc.adjustStock({
        confirmSharedStock: true,
        partId: boardId,
        quantityDelta: 100,
        reasonText: "opening",
      });
      yield* rpc.adjustStock({
        confirmSharedStock: true,
        partId: boardId,
        quantityDelta: 50,
        unitCost: 4,
        reasonText: "opening",
      });

      const detailed = yield* rpc.materialStockValuation({
        detailed: true,
        include: "stock",
      });
      const line = detailed.lines.find((l) => l.partId === boardId)!;
      expect(line).toMatchObject({ quantity: 150, value: 522 });
      expect(line.averageCost).toBeCloseTo(3.48, 4);
      expect(line.pallets.map((p) => [p.quantity, p.unitCost, p.value])).toEqual([
        [100, 3.22, 322],
        [50, 4, 200],
      ]);
      const summary = yield* rpc.materialStockValuation({ kind: "board" });
      expect(summary.lines.find((l) => l.partId === boardId)?.pallets).toEqual([]);
      const bespoke = yield* rpc.materialStockValuation({ include: "bespoke" });
      expect(bespoke.lines.some((l) => l.partId === boardId)).toBe(false);

      const customer = yield* fixtures.customer(zz("C"), { name: "ZZ Retained Ltd" });
      const { specVersionId } = yield* fixtures.spec(customer);
      const finished = yield* fixtures.finishedPart(specVersionId, customer);
      yield* rpc.adjustStock({
        confirmSharedStock: true,
        partId: finished,
        quantityDelta: 200,
        unitCost: 0.75,
        reasonText: "opening",
      });
      const valuation = yield* rpc.finishedStockValuation({ customerCode: customer });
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
    });

    it("a past day's value is at the location the stock was in that day", function* () {
      const customerCode = yield* fixtures.customer();
      const { specVersionId } = yield* fixtures.spec(customerCode);
      const partId = yield* fixtures.finishedPart(specVersionId, customerCode);
      const site = yield* fixtures.referenceCode("location", zz("L"), { customerCode });
      // 100 at $2.00, in the warehouse for ten days.
      const palletId = yield* (yield* StockLedger).receive({
        type: "adjustment",
        partId,
        quantity: 100,
        unitCost: 2,
        reference: "ZZ",
      });
      yield* sql`
          UPDATE stock_movements
          SET occurred_at = now() - interval '10 days', moved_on = current_date - 10
          WHERE pallet_id = ${palletId}
        `;
      const [day] = yield* sql<{ asAt: IsoDate }>`
          SELECT (current_date - 5)::text AS "asAt"
        `;
      const values = (asAt?: IsoDate) =>
        Effect.gen(function* () {
          const at = (locationCode?: string) =>
            rpc
              .finishedStockValuation({
                customerCode,
                ...(asAt === undefined ? {} : { asAt }),
                ...(locationCode === undefined ? {} : { locationCode }),
              })
              .pipe(Effect.map((v) => v.totalValue));
          return { all: yield* at(), warehouse: yield* at("WHSE"), site: yield* at(site) };
        });
      expect(yield* values(day!.asAt)).toEqual({ all: 200, warehouse: 200, site: 0 });

      // Moved to the customer's site today: today's figures follow it, last week's do not.
      yield* rpc.transferCustomerLocationStock({
        customerCode,
        lines: [{ partId, fromLocationCode: "WHSE", toLocationCode: site, quantity: 100 }],
      });
      expect(yield* values()).toEqual({ all: 200, warehouse: 0, site: 200 });
      expect(yield* values(day!.asAt)).toEqual({ all: 200, warehouse: 200, site: 0 });
    });

    it("shows customer stock against open orders and ages held pallets", function* () {
      const customer = yield* fixtures.customer(zz("C"), { name: "ZZ Status Ltd" });
      const { specVersionId } = yield* fixtures.spec(customer);
      const partId = yield* fixtures.finishedPart(specVersionId, customer);
      const old = yield* rpc.adjustStock({
        confirmSharedStock: true,
        partId,
        quantityDelta: 200,
        unitCost: 1,
        reasonText: "opening",
      });
      const orderNo = yield* (yield* Sequences).next("sales_order");
      yield* sql`
        INSERT INTO sales_orders (order_no, customer_code, customer_po)
        VALUES (${orderNo}, ${customer}, 'ZZPO-1')
      `;
      yield* sql`
        INSERT INTO sales_order_lines (order_no, line_no, part_id, order_type, quantity, price,
                                       due_on, despatched_qty)
        VALUES (${orderNo}, 1, ${partId}, 'sales_only', 400, 2, '2026-12-20', 100)
      `;
      yield* worksOrder(partId, 500);

      const [status] = yield* rpc.customerStockStatus({ customerCode: customer });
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
      `;
      yield* rpc.adjustStock({
        confirmSharedStock: true,
        partId,
        quantityDelta: 10,
        reasonText: "found",
      });
      const retained = yield* rpc.customerStockRetention({ customerCode: customer });
      expect(retained).toHaveLength(1);
      expect(retained[0]).toMatchObject({ palletId: old.id, quantity: 200, value: 200 });
      expect(retained[0]!.ageDays).toBeGreaterThanOrEqual(199);
      expect(retained[0]!.sinceImport).toBe(false);
    });

    it("says when a pallet's age is only known since the import", function* () {
      const customer = yield* fixtures.customer(zz("C"));
      const { specVersionId } = yield* fixtures.spec(customer);
      const partId = yield* fixtures.finishedPart(specVersionId, customer);
      yield* sql`
          INSERT INTO auth_user (id, name, email, email_verified)
          VALUES (${IMPORT_USER.id}, ${IMPORT_USER.name}, ${IMPORT_USER.email}, true)
          ON CONFLICT DO NOTHING
        `;
      // Brought over today: one made on a job finished 300 days ago, one nobody dated.
      const made = yield* worksOrder(partId, 50);
      yield* sql`
          UPDATE works_orders SET status = 'complete', completed_at = now() - interval '300 days'
          WHERE wo_no = ${made}
        `;
      const pallet = (woNo: number | null) =>
        Effect.gen(function* () {
          const [row] = yield* sql<{ id: number }>`
              INSERT INTO pallets (part_id, quantity, works_order_no) VALUES (${partId}, 50, ${woNo})
              RETURNING id
            `;
          yield* sql`
              INSERT INTO stock_movements (part_id, pallet_id, type, quantity_delta, stock_after,
                                           created_by)
              VALUES (${partId}, ${row!.id}, 'adjustment', 50, 50, ${IMPORT_USER.id})
            `;
          return row!.id;
        });
      const dated = yield* pallet(made);
      const undated = yield* pallet(null);

      // Asked for what is 90 days old: the undated one may be, so it is there, and says so.
      const retained = yield* rpc.customerStockRetention({ customerCode: customer });
      expect(retained.map((p) => [p.palletId, p.sinceImport, p.ageDays >= 299])).toEqual([
        [undated, true, false],
        [dated, false, true],
      ]);
    });
  },
);
