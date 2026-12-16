import { expect, layer } from "@effect/vitest";
import { ProductionRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { ProductionHandlers } from "../src/production/handlers.ts";
import { Sequences, StockLedger } from "../src/shared/index.ts";
import { fixtures, testLayer } from "./support.ts";

/**
 * Board issued costs the job (PCKt011; go-live questionnaire P7, 2026-12-14): finished stock
 * goes in at the order line's cost price plus, for each box, its sheets times what the board
 * issued cost a sheet less the planned cost (docs/orderline-departures.md).
 */

const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));

/**
 * An order job for 1000 at a cost price of 4.00 each, two up on a ZZ stock sheet whose register
 * cost is `registerCost`: 500 sheets.
 */
const newJob = (registerCost = 3.22) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const client = yield* RpcTest.makeClient(ProductionRpcs);
    const customerCode = yield* fixtures.customer();
    const m1 = yield* fixtures.machine();
    const spec = yield* fixtures.spec(customerCode, { machines: [m1] });
    const partId = yield* fixtures.finishedPart(spec.specVersionId, customerCode);
    const board = yield* fixtures.boardPart();
    yield* sql`UPDATE parts SET sheet_cost = ${registerCost} WHERE id = ${board.partId}`;
    yield* sql`
      UPDATE spec_versions SET stock_board_part_id = ${board.partId}, number_out_deckle = 2,
                               number_out_chop = 1
      WHERE id = ${spec.specVersionId}
    `;
    const orderNo = yield* (yield* Sequences).next("sales_order");
    yield* sql`
      INSERT INTO sales_orders (order_no, customer_code, customer_po)
      VALUES (${orderNo}, ${customerCode}, 'PO-ZZ1')
    `;
    const [line] = yield* sql`
      INSERT INTO sales_order_lines (order_no, line_no, part_id, order_type, quantity, price,
                                     price_unit_code, cost_price, due_on)
      VALUES (${orderNo}, 1, ${partId}, 'sales_and_works', 1000, 6, 'EAC', 4, '2033-03-03'::date)
      RETURNING id
    `.pipe(Effect.flatMap(decodeIds));
    const woNo = orderNo * 100 + 1;
    yield* sql`
      INSERT INTO works_orders (wo_no, sales_order_line_id, part_id, quantity, due_on)
      VALUES (${woNo}, ${line!.id}, ${partId}, 1000, '2033-03-03')
    `;
    yield* sql`
      INSERT INTO job_operations (wo_no, seq, machine_code, planned_qty)
      VALUES (${woNo}, 20, ${m1}, 1000)
    `;
    return { client, woNo, board };
  }).pipe(Effect.orDie);

/** A pallet of `partId` at `unitCost` a sheet. */
const pallet = (partId: number, unitCost: number, quantity = 600) =>
  Effect.gen(function* () {
    return yield* (yield* StockLedger).receive({
      type: "adjustment",
      partId,
      quantity,
      unitCost,
      reference: "ZZ test board",
    });
  });

layer(testLayer(ProductionHandlers))("job board costing", (it) => {
  it.effect("costs the job's stock with a substitute board at its own pallet cost", () =>
    Effect.gen(function* () {
      const { client, woNo, board } = yield* newJob();
      let job = yield* client.getWorksOrder({ woNo });
      // Nothing issued: stock would go in at the cost price.
      expect(job.costs?.board).toMatchObject({
        plannedSheets: 500,
        plannedSheetCost: 3.22,
        plannedFrom: "register",
        issuedSheets: 0,
        issuedCost: 0,
        baseUnitCost: 4,
        adjustmentEach: 0,
        stockUnitCost: 4,
      });

      yield* client.issueMaterial({
        woNo,
        palletId: yield* pallet(board.partId, 3.22),
        quantity: 300,
      });
      const other = yield* fixtures.boardPart();
      const [substitute] = yield* client.issueMaterial({
        woNo,
        palletId: yield* pallet(other.partId, 4.1),
        quantity: 200,
        substitute: true,
      });
      job = yield* client.getWorksOrder({ woNo });
      // (300 x 3.22 + 200 x 4.10) / 500 = 3.572 a sheet, 0.352 over plan, half a sheet a box.
      expect(job.costs?.board).toMatchObject({
        issuedSheets: 500,
        issuedCost: 1786,
        adjustmentEach: 0.176,
        stockUnitCost: 4.176,
      });
      expect(job.costs?.material).toBe(1786);

      const receipt = yield* client.bookToStock({ woNo, quantity: 1100 });
      expect(receipt.unitCost).toBe(4.176);
      const stock = yield* (yield* StockLedger).lockPallet(receipt.palletIds[0]!);
      expect(stock.unitCost).toBe(4.176);

      // Completing short of the order's need is consistent: the 100 over the line go to
      // waste at the cost the stock carries (P11).
      const completed = yield* client.completeWorksOrder({ woNo, leftover: "waste" });
      expect(completed.leftovers).toMatchObject([{ quantity: 100, unitCost: 4.176 }]);

      // Returning the substitute takes its cost back off stock booked after.
      yield* client.reverseMaterialIssue({ issueId: substitute!.id });
      job = yield* client.getWorksOrder({ woNo });
      expect(job.costs?.board).toMatchObject({
        issuedSheets: 300,
        adjustmentEach: 0,
        stockUnitCost: 4,
      });
      // Stock already booked keeps the cost it went in at.
      expect((yield* client.getWorksOrder({ woNo })).receipts[0]?.unitCost).toBe(4.176);
    }),
  );

  it.effect("costs the spec's own board at a pallet cost other than its register cost", () =>
    Effect.gen(function* () {
      const { client, woNo, board } = yield* newJob();
      yield* client.issueMaterial({
        woNo,
        palletId: yield* pallet(board.partId, 3.02),
        quantity: 250,
      });
      const job = yield* client.getWorksOrder({ woNo });
      // 0.20 a sheet under plan, half a sheet a box. Issuing only part of the board does
      // not lower the cost: it is the cost a sheet that counts.
      expect(job.costs?.board).toMatchObject({ adjustmentEach: -0.1, stockUnitCost: 3.9 });
      expect((yield* client.bookToStock({ woNo, quantity: 10 })).unitCost).toBe(3.9);
    }),
  );

  it.effect("plans from the spec's own board when the sheet has no register cost", () =>
    Effect.gen(function* () {
      const { client, woNo, board } = yield* newJob(0);
      const other = yield* fixtures.boardPart();
      yield* client.issueMaterial({
        woNo,
        palletId: yield* pallet(other.partId, 5),
        quantity: 100,
        substitute: true,
      });
      // Only a substitute issued and none of the own board held: the plan is not known.
      let job = yield* client.getWorksOrder({ woNo });
      expect(job.costs?.board).toMatchObject({
        plannedSheetCost: null,
        plannedFrom: null,
        adjustmentEach: 0,
        stockUnitCost: 4,
      });

      // Own board held for the job sets the plan.
      const held = yield* pallet(board.partId, 3);
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE pallets SET works_order_no = ${woNo} WHERE id = ${held}`;
      job = yield* client.getWorksOrder({ woNo });
      expect(job.costs?.board).toMatchObject({
        plannedSheetCost: 3,
        plannedFrom: "held",
        adjustmentEach: 1,
        stockUnitCost: 5,
      });

      // Once the own board is issued, it is the plan.
      yield* client.issueMaterial({ woNo, palletId: held, quantity: 300 });
      job = yield* client.getWorksOrder({ woNo });
      // (100 x 5 + 300 x 3) / 400 = 3.5 a sheet, 0.50 over plan, half a sheet a box.
      expect(job.costs?.board).toMatchObject({
        plannedSheetCost: 3,
        plannedFrom: "issued",
        adjustmentEach: 0.25,
        stockUnitCost: 4.25,
      });
    }),
  );
});
