import { expect, layer } from "@effect/vitest";
import {
  DespatchRpcs,
  type IsoDate,
  KitRpcs,
  ProductionRpcs,
  SalesOrderRpcs,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { DespatchHandlers } from "../src/despatch/handlers.ts";
import { KitHandlers } from "../src/kits/handlers.ts";
import { ProductionHandlers } from "../src/production/handlers.ts";
import { SalesOrderHandlers } from "../src/sales/handlers.ts";
import { StockLedger } from "../src/shared/index.ts";
import { fixtures, testLayer } from "./support.ts";

const day = (s: string) => s as IsoDate;
const decodePallets = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ worksOrderNo: Schema.NullOr(Schema.Int), quantity: Schema.Number })),
);

/**
 * A customer with a box (A) and a partition (B), both approved and costed by the fixture's
 * breaks (500 at 1.30 each, 1000 at 1.00 each), and a pending kit spec (K) of one A and two
 * Bs with a hand-assembly step: 30 min set-up, 250 kits an hour, a crew of 4 at 80 an hour.
 */
const kitSpecs = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const customerCode = yield* fixtures.customer();
  const box = yield* fixtures.spec(customerCode);
  const partition = yield* fixtures.spec(customerCode);
  const kit = yield* fixtures.spec(customerCode, { status: "pending" });
  const machine = yield* fixtures.machine();
  yield* sql`
    INSERT INTO spec_route_ops (spec_version_id, seq, machine_code, setup_minutes, run_speed, operators)
    VALUES (${kit.specVersionId}, 10, ${machine}, 30, 250, 4)
  `;
  const kits = yield* RpcTest.makeClient(KitRpcs);
  return { sql, customerCode, box, partition, kit, machine, kits };
}).pipe(Effect.orDie);

/** Kit K entered and approved. */
const approvedKit = Effect.gen(function* () {
  const setup = yield* kitSpecs;
  yield* setup.kits.setSpecComponents({
    specNo: setup.kit.specNo,
    components: [
      { componentSpecNo: setup.box.specNo, qtyPerKit: 1 },
      { componentSpecNo: setup.partition.specNo, qtyPerKit: 2, notes: "Long and short" },
    ],
  });
  yield* setup.sql`UPDATE spec_versions SET status = 'approved' WHERE id = ${setup.kit.specVersionId}`;
  return setup;
}).pipe(Effect.orDie);

const TestLive = testLayer(
  Layer.mergeAll(KitHandlers, SalesOrderHandlers, ProductionHandlers, DespatchHandlers),
);

layer(TestLive)("kit RPCs", (it) => {
  it.effect("enters a kit's components on its spec and costs components plus labour", () =>
    Effect.gen(function* () {
      const { sql, box, partition, kit, kits } = yield* kitSpecs;
      const entered = yield* kits.setSpecComponents({
        specNo: kit.specNo,
        components: [
          { componentSpecNo: box.specNo, qtyPerKit: 1 },
          { componentSpecNo: partition.specNo, qtyPerKit: 2, notes: "Long and short" },
        ],
      });
      expect(entered.components.map((c) => [c.seq, c.specNo, c.qtyPerKit, c.notes])).toEqual([
        [1, box.specNo, 1, ""],
        [2, partition.specNo, 2, "Long and short"],
      ]);
      // 500 kits: one box at the 500 break (1.30) and two partitions at the 1000 break
      // (2 x 1.00); labour (0.5 h + 500 / 250 h) x 4 x 80 = 800, or 1.60 a kit.
      expect(entered.costs.find((c) => c.quantity === 500)).toMatchObject({
        componentsEach: 3.3,
        labourEach: 1.6,
        totalEach: 4.9,
        uncostedSpecNos: [],
      });
      const used = yield* kits.getSpecKit({ specNo: box.specNo });
      expect(used.components).toEqual([]);
      expect(used.usedIn.map((u) => [u.specNo, u.qtyPerKit])).toEqual([[kit.specNo, 1]]);

      // Kits do not nest, and a kit is not its own component.
      const self = yield* kits
        .setSpecComponents({
          specNo: kit.specNo,
          components: [{ componentSpecNo: kit.specNo, qtyPerKit: 1 }],
        })
        .pipe(Effect.flip);
      expect(self._tag).toBe("ValidationFailed");
      yield* sql`UPDATE spec_versions SET status = 'pending' WHERE id = ${box.specVersionId}`;
      const nested = yield* kits
        .setSpecComponents({
          specNo: box.specNo,
          components: [{ componentSpecNo: partition.specNo, qtyPerKit: 1 }],
        })
        .pipe(Effect.flip);
      expect(nested._tag).toBe("ValidationFailed");

      // An approved kit is frozen like any spec.
      yield* sql`UPDATE spec_versions SET status = 'approved' WHERE id = ${kit.specVersionId}`;
      const frozen = yield* kits
        .setSpecComponents({ specNo: kit.specNo, components: [] })
        .pipe(Effect.flip);
      expect(frozen._tag).toBe("InvalidState");
    }),
  );

  it.effect("orders a kit, makes its components, assembles and despatches it as one item", () =>
    Effect.gen(function* () {
      const { sql, customerCode, box, kit, kits } = yield* approvedKit;
      const orders = yield* RpcTest.makeClient(SalesOrderRpcs);
      const production = yield* RpcTest.makeClient(ProductionRpcs);
      const ledger = yield* StockLedger;
      // 300 boxes already in stock, 100 of them held for another job.
      const boxPart = yield* fixtures.finishedPart(box.specVersionId, customerCode);
      yield* ledger.receive({
        type: "production_receipt",
        partId: boxPart,
        quantity: 300,
        unitCost: 1.2,
        reference: "test stock",
      });

      const created = yield* orders.createOrderFromSpec({
        specNo: kit.specNo,
        quantity: 500,
        price: 9,
        dueOn: day("2033-04-01"),
      });
      const kitWoNo = created.line.worksOrderNo!;
      const progress = (yield* kits.getKitProgress({ woNo: kitWoNo }))!;
      expect(progress).toMatchObject({
        woNo: kitWoNo,
        orderNo: created.order.orderNo,
        quantity: 500,
        assembledQty: 0,
        readyQty: 0,
        assemblySteps: 1,
        labourEach: 1.6,
      });
      const [boxes, partitions] = progress.components;
      // The 300 in stock are held for the kit; 200 more are made on a job of their own.
      expect(boxes).toMatchObject({
        requiredQty: 500,
        onHandQty: 300,
        toMakeQty: 200,
        shortQty: 0,
      });
      expect(boxes!.jobs.map((j) => [j.quantity, j.status, j.dueOn])).toEqual([
        [200, "open", "2033-04-01"],
      ]);
      expect(partitions).toMatchObject({ requiredQty: 1000, onHandQty: 0, toMakeQty: 1000 });
      const boxJob = boxes!.jobs[0]!.woNo;
      const partitionJob = partitions!.jobs[0]!.woNo;
      expect(boxJob).toBeGreaterThanOrEqual(1_000_000);
      const job = yield* production.getWorksOrder({ woNo: boxJob });
      expect(job.kitWoNo).toBe(kitWoNo);
      expect((yield* kits.getKitProgress({ woNo: boxJob }))!.woNo).toBe(kitWoNo);

      // Kits reach stock only by assembling them, and only from components on hand.
      const direct = yield* production
        .bookToStock({ woNo: kitWoNo, quantity: 10 })
        .pipe(Effect.flip);
      expect(direct._tag).toBe("InvalidState");
      const early = yield* kits
        .assembleKits({ woNo: kitWoNo, quantity: 10, crewSize: 2 })
        .pipe(Effect.flip);
      expect(early._tag).toBe("InsufficientStock");

      // The component jobs book to stock at their spec's cost (200 boxes: the 500 break).
      const boxReceipt = yield* production.bookToStock({ woNo: boxJob, quantity: 200 });
      expect(boxReceipt.unitCost).toBe(1.3);
      yield* production.bookToStock({ woNo: partitionJob, quantity: 1000 });
      const ready = (yield* kits.getKitProgress({ woNo: kitWoNo }))!;
      expect(ready.readyQty).toBe(500);

      const assembled = yield* kits.assembleKits({
        woNo: kitWoNo,
        quantity: 500,
        crewSize: 3,
        idempotencyKey: `kit-${kitWoNo}`,
      });
      expect(assembled.assembledQty).toBe(500);
      expect(assembled.components.map((c) => [c.usedQty, c.onHandQty])).toEqual([
        [500, 0],
        [1000, 0],
      ]);
      const again = yield* kits.assembleKits({
        woNo: kitWoNo,
        quantity: 500,
        crewSize: 3,
        idempotencyKey: `kit-${kitWoNo}`,
      });
      expect(again.assembledQty).toBe(500);
      const kitJob = yield* production.getWorksOrder({ woNo: kitWoNo });
      // A kit job is made from its components, so it needs no board issued.
      expect(kitJob.needsBoard).toBe(false);
      expect(kitJob.bookings.map((b) => [b.goodQty, b.crewSize, b.operatorCode])).toEqual([
        [500, 3, null],
      ]);
      // Components (300 x 1.20 + 200 x 1.30 + 1000 x 1.00 = 1620, or 3.24 a kit) + 1.60 labour.
      expect(kitJob.receipts.map((r) => r.unitCost)).toEqual([4.84]);

      // The kit line ships and invoices as one item.
      const despatches = yield* RpcTest.makeClient(DespatchRpcs);
      const despatch = yield* despatches.createDespatch({
        customerCode,
        lines: [{ salesOrderLineId: created.line.id, quantity: 500 }],
      });
      expect(despatch.lines.map((l) => [l.partNo, l.quantity])).toEqual([
        [created.line.partNo, 500],
      ]);
      expect((yield* kits.listOrderKits({ orderNo: created.order.orderNo })).length).toBe(1);
      const left = yield* sql`
        SELECT works_order_no AS "worksOrderNo", quantity::float8 AS quantity FROM pallets
        WHERE part_id = ${boxPart} AND quantity > 0
      `.pipe(Effect.flatMap(decodePallets));
      expect(left).toEqual([]);
    }),
  );

  it.effect("makes every component new when told not to use stock, and cancels cleanly", () =>
    Effect.gen(function* () {
      const { sql, customerCode, box, kit, kits } = yield* approvedKit;
      const orders = yield* RpcTest.makeClient(SalesOrderRpcs);
      const ledger = yield* StockLedger;
      const boxPart = yield* fixtures.finishedPart(box.specVersionId, customerCode);
      yield* ledger.receive({
        type: "production_receipt",
        partId: boxPart,
        quantity: 800,
        unitCost: 1.2,
        reference: "test stock",
      });

      const fresh = yield* orders.createOrderFromSpec({
        specNo: kit.specNo,
        quantity: 100,
        price: 9,
        dueOn: day("2033-04-01"),
        useComponentStock: false,
      });
      const freshKit = (yield* kits.getKitProgress({ woNo: fresh.line.worksOrderNo! }))!;
      expect(freshKit.components[0]).toMatchObject({ onHandQty: 0, toMakeQty: 100 });

      // Using stock splits the 800 pallet: 100 held for the kit, 700 stay free.
      const held = yield* orders.createOrderFromSpec({
        specNo: kit.specNo,
        quantity: 100,
        price: 9,
        dueOn: day("2033-04-02"),
      });
      const heldKit = (yield* kits.getKitProgress({ woNo: held.line.worksOrderNo! }))!;
      expect(heldKit.components[0]).toMatchObject({ onHandQty: 100, toMakeQty: 0 });
      expect(heldKit.components[0]!.jobs).toEqual([]);

      // Cancelling the line frees the stock and cancels the unstarted component jobs.
      yield* orders.cancelOrderLine({ lineId: held.line.id });
      yield* orders.cancelOrderLine({ lineId: fresh.line.id });
      const pallets = yield* sql`
        SELECT works_order_no AS "worksOrderNo", quantity::float8 AS quantity FROM pallets
        WHERE part_id = ${boxPart} AND quantity > 0 ORDER BY quantity
      `.pipe(Effect.flatMap(decodePallets));
      expect(pallets).toEqual([
        { worksOrderNo: null, quantity: 100 },
        { worksOrderNo: null, quantity: 700 },
      ]);
      const after = (yield* kits.getKitProgress({ woNo: fresh.line.worksOrderNo! }))!;
      expect(after.status).toBe("cancelled");
      expect(after.components.flatMap((c) => c.jobs.map((j) => j.status))).toEqual([
        "cancelled",
        "cancelled",
      ]);
    }),
  );
});
