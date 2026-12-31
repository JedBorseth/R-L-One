import { expect, layer } from "@effect/vitest";
import {
  DeliveryScheduleRpcs,
  DespatchRpcs,
  type IsoDate,
  type OrderStage,
  SummaryRpcs,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { DespatchHandlers } from "../src/despatch/handlers.ts";
import { Sequences } from "../src/shared/index.ts";
import { SummaryHandlers } from "../src/summaries/handlers.ts";
import { ScheduleHandlers } from "../src/transport/scheduleHandlers.ts";
import { fixtures, testLayer, zz } from "./support.ts";

/**
 * One item's free stock wanted by several lines and orders: it is promised once, in due order, and
 * a BOL that wants more than there is is refused whole.
 */

const EARLY = "2099-01-08" as IsoDate;
const LATE = "2099-01-15" as IsoDate;

/** A customer with an item, `free` of it in stock, and what makes orders for it. */
const shop = (free: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const sequences = yield* Sequences;
    const taxCode = yield* fixtures.referenceCode("tax_code", zz("TX"), { ratePct: 5 });
    const customerCode = yield* fixtures.customer(zz("C"), { taxCode });
    const { specVersionId } = yield* fixtures.spec(customerCode);
    const partId = yield* fixtures.finishedPart(specVersionId, customerCode);
    yield* sql`INSERT INTO pallets (part_id, quantity) VALUES (${partId}, ${free})`;

    const order = (dueOn: IsoDate, quantities: ReadonlyArray<number>) =>
      Effect.gen(function* () {
        const orderNo = yield* sequences.next("sales_order");
        yield* sql`
          INSERT INTO sales_orders (order_no, customer_code, customer_po)
          VALUES (${orderNo}, ${customerCode}, 'PO-ZZ')
        `;
        const lineIds: Array<number> = [];
        for (const [i, quantity] of quantities.entries()) {
          const [line] = yield* sql<{ id: number }>`
            INSERT INTO sales_order_lines (order_no, line_no, part_id, order_type, quantity, price,
                                           price_unit_code, cost_price, due_on)
            VALUES (${orderNo}, ${i + 1}, ${partId}, 'sales_only', ${quantity}, 2, 'EAC', 1,
                    ${dueOn}::date)
            RETURNING id
          `;
          lineIds.push(line!.id);
        }
        return { orderNo, lineIds };
      });
    const onHand = sql<{ quantity: number }>`
      SELECT sum(quantity)::float8 AS quantity FROM pallets WHERE part_id = ${partId}
    `.pipe(Effect.map((rows) => rows[0]!.quantity));
    return { customerCode: customerCode as never, partId, order, onHand };
  }).pipe(Effect.orDie);

layer(testLayer(Layer.mergeAll(DespatchHandlers, ScheduleHandlers, SummaryHandlers)))(
  "free stock several lines want",
  (it) => {
    it.effect("is ready once: for the delivery due first, then what that leaves", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const despatch = yield* RpcTest.makeClient(DespatchRpcs);
        const delivery = yield* RpcTest.makeClient(DeliveryScheduleRpcs);
        const { customerCode, partId, order } = yield* shop(170);
        const late = yield* order(LATE, [50]);
        const early = yield* order(EARLY, [100, 100, 100, 100]);
        // The late order's job has 20 of its own on a pallet: nobody else may count on those.
        const woNo = yield* (yield* Sequences).next("job");
        yield* sql`
          INSERT INTO works_orders (wo_no, sales_order_line_id, part_id, quantity, due_on)
          VALUES (${woNo}, ${late.lineIds[0]!}, ${partId}, 50, ${LATE}::date)
        `;
        yield* sql`
          INSERT INTO pallets (part_id, quantity, works_order_no) VALUES (${partId}, 20, ${woNo})
        `;

        const lines = yield* despatch.listDespatchableLines({ customerCode });
        expect(lines.map((l) => [l.orderNo, l.lineNo, l.freeStock, l.readyQty])).toEqual([
          [early.orderNo, 1, 170, 100],
          [early.orderNo, 2, 170, 70],
          [early.orderNo, 3, 170, 0],
          [early.orderNo, 4, 170, 0],
          [late.orderNo, 1, 170, 20],
        ]);
        // One order asked about alone still leaves the others theirs.
        const [alone] = yield* despatch.listDespatchableLines({ orderNo: late.orderNo as never });
        expect(alone).toMatchObject({ allocatedStock: 20, readyQty: 20 });

        // The Delivery schedule leaves the same to each.
        const schedule = yield* delivery.deliverySchedule({ from: EARLY, to: LATE });
        const mine = schedule.filter((r) => r.partId === partId);
        expect(mine.map((r) => r.allocatedStock + r.freeStock)).toEqual([170, 70, 0, 0, 20]);
      }),
    );

    it.effect("is not taken by a line the supplier ships direct", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const despatch = yield* RpcTest.makeClient(DespatchRpcs);
        const { customerCode, partId, order } = yield* shop(70);
        const direct = yield* order(EARLY, [100]);
        const ours = yield* order(LATE, [100]);
        const poNo = yield* (yield* Sequences).next("purchase");
        const supplierCode = yield* fixtures.supplier();
        yield* sql`
          INSERT INTO purchase_orders (po_no, type, category, supplier_code, deliver_to,
                                       sales_order_no)
          VALUES (${poNo}, 'back_to_back', 'bought_in', ${supplierCode}, 'customer',
                  ${direct.orderNo})
        `;
        yield* sql`
          INSERT INTO purchase_order_lines (po_no, line_no, part_id, quantity, sales_order_line_id)
          VALUES (${poNo}, 1, ${partId}, 100, ${direct.lineIds[0]!})
        `;
        const lines = yield* despatch.listDespatchableLines({ customerCode });
        expect(lines.map((l) => [l.orderNo, l.readyQty])).toEqual([
          [direct.orderNo, 100],
          [ours.orderNo, 70],
        ]);
      }).pipe(Effect.orDie),
    );

    it.effect("makes only the order it covers ready to ship", () =>
      Effect.gen(function* () {
        const summary = yield* RpcTest.makeClient(SummaryRpcs);
        const { customerCode, order } = yield* shop(70);
        yield* order(LATE, [40]);
        yield* order(EARLY, [40]);
        const { stages } = yield* summary.ordersByStage({ customerCode });
        const count = (stage: OrderStage) => stages.find((s) => s.stage === stage)?.orders;
        expect(count("ready_to_ship")).toBe(1);
        expect(count("waiting_materials")).toBe(1);
      }),
    );

    it.effect("refuses a BOL that wants more, naming the item, all it wants and all there is", () =>
      Effect.gen(function* () {
        const despatch = yield* RpcTest.makeClient(DespatchRpcs);
        const { customerCode, order, onHand } = yield* shop(70);
        const { lineIds } = yield* order(EARLY, [100, 100, 100, 100]);
        const refused = yield* despatch
          .createDespatch({
            customerCode,
            lines: lineIds.map((salesOrderLineId) => ({ salesOrderLineId, quantity: 70 })),
          })
          .pipe(Effect.flip);
        expect(refused).toMatchObject({
          _tag: "InsufficientStock",
          requested: 280,
          available: 70,
        });
        expect(yield* onHand).toBe(70);

        // As much as there is ships, whichever lines it is for.
        yield* despatch.createDespatch({
          customerCode,
          lines: [
            { salesOrderLineId: lineIds[0]!, quantity: 40 },
            { salesOrderLineId: lineIds[2]!, quantity: 30 },
          ],
        });
        expect(yield* onHand).toBe(0);
      }),
    );

    it.effect("is left to the lower lines of a draft", () =>
      Effect.gen(function* () {
        const despatch = yield* RpcTest.makeClient(DespatchRpcs);
        const { customerCode, order } = yield* shop(70);
        const { lineIds } = yield* order(EARLY, [100, 100]);
        const draft = yield* despatch.createDraftDespatch({
          customerCode,
          despatchDate: EARLY,
          lines: lineIds.map((salesOrderLineId) => ({ salesOrderLineId, quantity: 50 })),
        });
        expect(draft.lines.map((l) => l.inStock)).toEqual([70, 20]);
      }),
    );
  },
);
