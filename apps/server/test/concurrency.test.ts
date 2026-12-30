import { expect, layer } from "@effect/vitest";
import {
  DespatchRpcs,
  type IsoDate,
  KitRpcs,
  OrderEntryRpcs,
  OutworkRpcs,
  ProductionRpcs,
  RollStockRpcs,
  SalesOrderRpcs,
  SpecRpcs,
  TripRpcs,
} from "@rl-one/domain";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { DespatchHandlers } from "../src/despatch/handlers.ts";
import { KitHandlers } from "../src/kits/handlers.ts";
import { OutworkHandlers } from "../src/outwork/handlers.ts";
import { ProductionHandlers } from "../src/production/handlers.ts";
import { PurchasingHandlers } from "../src/purchasing/handlers.ts";
import { OrderEntryHandlers, SalesOrderHandlers } from "../src/sales/handlers.ts";
import { type SequenceName, StockLedger } from "../src/shared/index.ts";
import { SpecHandlers } from "../src/specs/handlers.ts";
import { RollStockHandlers } from "../src/stock/rollStockHandlers.ts";
import { TripHandlers } from "../src/transport/tripHandlers.ts";
import { fixtures, testLayer, zz } from "./support.ts";

/**
 * Two members of staff at once. Each race runs `holder` in a transaction that takes the lock
 * the real write takes and makes its change, starts the call under test, waits until Postgres
 * reports that call blocked on the holder, and only then commits: the call must see what the
 * holder committed while it waited.
 */

const day = (s: string) => s as IsoDate;
const decodeOne = <S extends Schema.Struct.Fields>(fields: S) =>
  Schema.decodeUnknownEffect(Schema.Array(Schema.Struct(fields)));
const decodePid = decodeOne({ pid: Schema.Int });
const decodeCount = decodeOne({ n: Schema.Int });
const decodeStatus = decodeOne({ status: Schema.String });
const decodeQuantity = decodeOne({ quantity: Schema.Number });
const decodeIds = decodeOne({ id: Schema.Int });

const whileLocked = <B, E, R, R2>(
  holder: Effect.Effect<unknown, unknown, R2>,
  call: Effect.Effect<B, E, R>,
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const holding = yield* Deferred.make<number>();
    const commit = yield* Deferred.make<void>();
    const holderFiber = yield* Effect.gen(function* () {
      yield* holder;
      const [me] = yield* sql`SELECT pg_backend_pid() AS pid`.pipe(Effect.flatMap(decodePid));
      yield* Deferred.succeed(holding, me!.pid);
      yield* Deferred.await(commit);
    }).pipe(sql.withTransaction, Effect.orDie, Effect.forkChild);
    const pid = yield* Deferred.await(holding);
    const callFiber = yield* call.pipe(Effect.result, Effect.forkChild);
    let blocked = false;
    for (let attempt = 0; attempt < 500 && !blocked; attempt++) {
      const [row] = yield* sql`
        SELECT (SELECT count(*) FROM pg_stat_activity
                WHERE ${pid} = ANY(pg_blocking_pids(pid)))::int AS n
        FROM pg_sleep(0.02)
      `.pipe(Effect.flatMap(decodeCount), Effect.orDie);
      blocked = row!.n > 0;
    }
    yield* Deferred.succeed(commit, undefined);
    yield* Fiber.join(holderFiber);
    if (!blocked) return yield* Effect.die(new Error("the call never waited for the holder"));
    return yield* Fiber.join(callFiber);
  });

/** Locks a job row as issuing, booking and receiving do. */
const lockJob = (woNo: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`SELECT 1 FROM works_orders WHERE wo_no = ${woNo} FOR UPDATE`;
  });

const statusOf = (woNo: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const [row] = yield* sql`SELECT status FROM works_orders WHERE wo_no = ${woNo}`.pipe(
      Effect.flatMap(decodeStatus),
    );
    return row!.status;
  }).pipe(Effect.orDie);

/** An order line for a 500-off job over two machines and cut from a stock sheet. */
const orderedJob = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const orders = yield* RpcTest.makeClient(SalesOrderRpcs);
  const customerCode = yield* fixtures.customer();
  const m1 = yield* fixtures.machine();
  const m2 = yield* fixtures.machine();
  const spec = yield* fixtures.spec(customerCode, { machines: [m1, m2] });
  const board = yield* fixtures.boardPart();
  yield* sql`
    UPDATE spec_versions SET stock_board_part_id = ${board.partId} WHERE id = ${spec.specVersionId}
  `;
  const { line } = yield* orders.createOrderFromSpec({
    specNo: spec.specNo,
    quantity: 500,
    dueOn: day("2033-03-04"),
  });
  const woNo = line.worksOrderNo!;
  const [op] = yield* sql`
    SELECT id FROM job_operations WHERE wo_no = ${woNo} ORDER BY seq LIMIT 1
  `.pipe(Effect.flatMap(decodeIds));
  const operatorCode = yield* fixtures.referenceCode("operator", zz("O"));
  return { sql, orders, customerCode, m1, spec, board, line, woNo, opId: op!.id, operatorCode };
}).pipe(Effect.orDie);

const booking = (opId: number, operatorCode: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      INSERT INTO production_bookings (job_operation_id, good_qty, operator_code)
      VALUES (${opId}, 10, ${operatorCode})
    `;
  });

/**
 * An approved kit of one box (A) and two partitions (B), assembled by hand: the same kit as
 * kits.test.ts.
 */
const approvedKit = Effect.gen(function* () {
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
  const crewLead = yield* fixtures.referenceCode("operator", zz("O"));
  const kits = yield* RpcTest.makeClient(KitRpcs);
  yield* kits.setSpecComponents({
    specNo: kit.specNo,
    components: [
      { componentSpecNo: box.specNo, qtyPerKit: 1 },
      { componentSpecNo: partition.specNo, qtyPerKit: 2 },
    ],
  });
  yield* sql`UPDATE spec_versions SET status = 'approved' WHERE id = ${kit.specVersionId}`;
  const boxPart = yield* fixtures.finishedPart(box.specVersionId, customerCode);
  const partitionPart = yield* fixtures.finishedPart(partition.specVersionId, customerCode);
  const receive = (partId: number, quantity: number) =>
    Effect.gen(function* () {
      return yield* (yield* StockLedger).receive({
        type: "production_receipt",
        partId,
        quantity,
        unitCost: 1.2,
        reference: "test stock",
      });
    });
  const orders = yield* RpcTest.makeClient(SalesOrderRpcs);
  return { sql, kit, kits, orders, crewLead, boxPart, partitionPart, receive };
}).pipe(Effect.orDie);

const TestLive = testLayer(
  Layer.mergeAll(
    SalesOrderHandlers,
    DespatchHandlers,
    KitHandlers,
    OrderEntryHandlers,
    OutworkHandlers,
    ProductionHandlers,
    PurchasingHandlers,
    SpecHandlers,
    TripHandlers,
    RollStockHandlers,
  ),
);

layer(TestLive)("two members of staff at once", (it) => {
  it.effect("keeps an order line while the shop floor is timing its job", () =>
    Effect.gen(function* () {
      const { sql, orders, line, woNo, m1, opId, operatorCode } = yield* orderedJob;
      yield* sql`
        INSERT INTO production_timers (machine_code, job_operation_id, kind, operator_code)
        VALUES (${m1}, ${opId}, 'setup', ${operatorCode})
      `;
      const refused = yield* orders.cancelOrderLine({ lineId: line.id }).pipe(Effect.flip);
      expect(refused).toMatchObject({
        _tag: "InvalidState",
        message: expect.stringContaining("a timer is running"),
      });
      expect(yield* statusOf(woNo)).toBe("open");
    }).pipe(Effect.orDie),
  );

  it.effect("completes rather than cancels a job booked against while its line was cancelled", () =>
    Effect.gen(function* () {
      const { orders, line, woNo, opId, operatorCode } = yield* orderedJob;
      const result = yield* whileLocked(
        Effect.andThen(lockJob(woNo), booking(opId, operatorCode)),
        orders.cancelOrderLine({ lineId: line.id }),
      );
      expect(result).toMatchObject({ _tag: "Success" });
      // The booking landed first, so the job is kept with it rather than cancelled.
      expect(yield* statusOf(woNo)).toBe("complete");
    }).pipe(Effect.orDie),
  );

  it.effect("keeps a job the amendment did not know had started", () =>
    Effect.gen(function* () {
      const { sql, orders, line, woNo, opId, operatorCode } = yield* orderedJob;
      yield* whileLocked(
        Effect.andThen(lockJob(woNo), booking(opId, operatorCode)),
        orders.updateOrderLine({ lineId: line.id, quantity: 800 }),
      );
      const [job] = yield* sql`
        SELECT quantity::float8 AS quantity FROM works_orders WHERE wo_no = ${woNo}
      `.pipe(Effect.flatMap(decodeQuantity));
      expect(job!.quantity).toBe(500);
    }).pipe(Effect.orDie),
  );

  it.effect("takes back no more than was sent when two take-backs cross", () =>
    Effect.gen(function* () {
      const { sql, opId } = yield* orderedJob;
      const outwork = yield* RpcTest.makeClient(OutworkRpcs);
      const po = yield* outwork.raiseOutworkOrder({
        operationId: opId,
        outsideProcessCode: "PRINT",
        supplierCode: yield* fixtures.supplier(),
        quantity: 500,
        price: 0.2,
        dueOn: day("2033-03-10"),
      });
      const poLineId = po.lines[0]!.id;
      yield* outwork.recordOutworkSend({ poLineId, quantity: 100 });
      const result = yield* whileLocked(
        sql`SELECT 1 FROM purchase_order_lines WHERE id = ${poLineId} FOR UPDATE`.pipe(
          Effect.andThen(
            sql`INSERT INTO outwork_sends (po_line_id, quantity) VALUES (${poLineId}, -100)`,
          ),
        ),
        outwork.recordOutworkSend({ poLineId, quantity: -100 }),
      );
      expect(result).toMatchObject({ _tag: "Failure", failure: { _tag: "ValidationFailed" } });
      const [sent] = yield* sql`
        SELECT sum(quantity)::float8 AS quantity FROM outwork_sends WHERE po_line_id = ${poLineId}
      `.pipe(Effect.flatMap(decodeQuantity));
      expect(sent!.quantity).toBe(0);
    }).pipe(Effect.orDie),
  );

  it.effect("puts issued board back once when two people return it at once", () =>
    Effect.gen(function* () {
      const { sql, woNo, board } = yield* orderedJob;
      const production = yield* RpcTest.makeClient(ProductionRpcs);
      const ledger = yield* StockLedger;
      const palletId = yield* ledger.receive({
        type: "adjustment",
        partId: board.partId,
        quantity: 600,
        unitCost: 3.22,
        reference: "test board",
      });
      const [issue] = yield* production.issueMaterial({ woNo, palletId, quantity: 100 });
      // The other return locks the issue, puts the 100 back and records it.
      const result = yield* whileLocked(
        sql`SELECT 1 FROM material_issues WHERE id = ${issue!.id} FOR UPDATE`.pipe(
          Effect.andThen(
            ledger.addToPallet({
              type: "material_return",
              palletId,
              quantity: 100,
              reference: `WO ${woNo} material return`,
            }),
          ),
          Effect.andThen(sql`
            INSERT INTO material_issues (wo_no, pallet_id, part_id, quantity, reversal_of)
            VALUES (${woNo}, ${palletId}, ${board.partId}, -100, ${issue!.id})
          `),
        ),
        production.reverseMaterialIssue({ issueId: issue!.id }),
      );
      expect(result).toMatchObject({ _tag: "Failure", failure: { _tag: "InvalidState" } });
      expect((yield* ledger.lockPallet(palletId)).quantity).toBe(600);
    }).pipe(Effect.orDie),
  );

  it.effect("keeps a kit's component job that received stock while the kit was cancelled", () =>
    Effect.gen(function* () {
      const { kit, kits, orders } = yield* approvedKit;
      const { line } = yield* orders.createOrderFromSpec({
        specNo: kit.specNo,
        quantity: 100,
        price: 9,
        dueOn: day("2033-04-01"),
        useComponentStock: false,
      });
      const progress = (yield* kits.getKitProgress({ woNo: line.worksOrderNo! }))!;
      const boxJob = progress.components[0]!.jobs[0]!.woNo;
      const partitionJob = progress.components[1]!.jobs[0]!.woNo;
      const sql = yield* SqlClient.SqlClient;
      yield* whileLocked(
        Effect.andThen(
          lockJob(boxJob),
          sql`INSERT INTO job_receipts (wo_no, quantity) VALUES (${boxJob}, 10)`,
        ),
        orders.cancelOrderLine({ lineId: line.id }),
      );
      expect(yield* statusOf(line.worksOrderNo!)).toBe("cancelled");
      expect(yield* statusOf(boxJob)).toBe("open");
      expect(yield* statusOf(partitionJob)).toBe("cancelled");
    }).pipe(Effect.orDie),
  );

  it.effect("completes a kit job when two crews assemble the last kits at once", () =>
    Effect.gen(function* () {
      const { sql, kit, kits, orders, crewLead, boxPart, partitionPart, receive } =
        yield* approvedKit;
      yield* receive(boxPart, 10);
      yield* receive(partitionPart, 20);
      const { line } = yield* orders.createOrderFromSpec({
        specNo: kit.specNo,
        quantity: 10,
        price: 9,
        dueOn: day("2033-04-01"),
      });
      const kitWoNo = line.worksOrderNo!;
      yield* whileLocked(
        Effect.andThen(
          lockJob(kitWoNo),
          sql`INSERT INTO job_receipts (wo_no, quantity) VALUES (${kitWoNo}, 6)`,
        ),
        kits.assembleKits({ woNo: kitWoNo, quantity: 4, crewLeadCode: crewLead, crewSize: 2 }),
      ).pipe(Effect.flatMap(Effect.fromResult));
      expect(yield* statusOf(kitWoNo)).toBe("complete");
    }).pipe(Effect.orDie),
  );

  it.effect("makes what a kit amendment could not hold from stock taken meanwhile", () =>
    Effect.gen(function* () {
      const { sql, kit, kits, orders, boxPart, receive } = yield* approvedKit;
      yield* receive(boxPart, 300);
      const { line } = yield* orders.createOrderFromSpec({
        specNo: kit.specNo,
        quantity: 500,
        price: 9,
        dueOn: day("2033-04-01"),
      });
      const kitWoNo = line.worksOrderNo!;
      // 100 more come free; the plan holds them, but 60 go elsewhere before they are held.
      const pallet = yield* receive(boxPart, 100);
      const amended = yield* whileLocked(
        sql`SELECT 1 FROM pallets WHERE id = ${pallet} FOR UPDATE`.pipe(
          Effect.andThen(sql`UPDATE pallets SET quantity = 40 WHERE id = ${pallet}`),
        ),
        orders.amendOrderLine({ lineId: line.id, quantity: 800 }),
      ).pipe(Effect.flatMap(Effect.fromResult));
      const changes = amended.amendments[0]!.kitChanges.map((c) => [
        c.kind,
        c.quantityFrom,
        c.quantityTo,
      ]);
      expect(changes).toContainEqual(["stock", 300, 340]);
      expect(changes).toContainEqual(["new_job", 0, 60]);
      const boxes = (yield* kits.getKitProgress({ woNo: kitWoNo }))!.components[0]!;
      expect(boxes).toMatchObject({
        requiredQty: 800,
        onHandQty: 340,
        toMakeQty: 460,
        shortQty: 0,
      });
    }).pipe(Effect.orDie),
  );

  it.effect("does not reopen an item version ordered while its status was being changed", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const specs = yield* RpcTest.makeClient(SpecRpcs);
      const customerCode = yield* fixtures.customer();
      const spec = yield* fixtures.spec(customerCode);
      // Entering the first order on a version locks it as SalesOrderRepo.placeLine does and
      // makes its part.
      const result = yield* whileLocked(
        sql`
          SELECT 1 FROM specs s JOIN spec_versions v ON v.spec_id = s.id
          WHERE v.id = ${spec.specVersionId}
          FOR SHARE OF s FOR UPDATE OF v
        `.pipe(Effect.andThen(fixtures.finishedPart(spec.specVersionId, customerCode))),
        specs.setSpecStatus({ specNo: spec.specNo, status: "unapproved" }),
      );
      expect(result).toMatchObject({
        _tag: "Failure",
        failure: { _tag: "InvalidState", message: expect.stringContaining("has been ordered") },
      });
      const [version] = yield* sql`
        SELECT status FROM spec_versions WHERE id = ${spec.specVersionId}
      `.pipe(Effect.flatMap(decodeStatus));
      expect(version!.status).toBe("approved");
    }).pipe(Effect.orDie),
  );

  it.effect("enters no order on an item archived while the order was being entered", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const orders = yield* RpcTest.makeClient(SalesOrderRpcs);
      const spec = yield* fixtures.spec(yield* fixtures.customer());
      const result = yield* whileLocked(
        sql`UPDATE specs SET archived = true WHERE id = ${spec.specId}`,
        orders.createOrderFromSpec({
          specNo: spec.specNo,
          quantity: 500,
          dueOn: day("2033-03-04"),
        }),
      );
      expect(result).toMatchObject({ _tag: "Failure", failure: { _tag: "InvalidState" } });
    }).pipe(Effect.orDie),
  );

  // Two saves that take a document number and lock an item, an order line or a job in opposite
  // orders stop each other, and Postgres fails one. So whatever waits for a number has locked
  // and written nothing yet: it has no transaction number of its own.
  const waitsHoldingNothing = <A, E, R>(first: SequenceName, call: Effect.Effect<A, E, R>) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const name = zz("wait");
      const holding = yield* Deferred.make<void>();
      const commit = yield* Deferred.make<void>();
      const holder = yield* sql`
        SELECT 1 FROM number_sequences WHERE name = ${first} FOR UPDATE
      `.pipe(
        Effect.andThen(Deferred.succeed(holding, undefined)),
        Effect.andThen(Deferred.await(commit)),
        sql.withTransaction,
        Effect.orDie,
        Effect.forkChild,
      );
      yield* Deferred.await(holding);
      const saving = yield* sql`SELECT set_config('application_name', ${name}, true)`.pipe(
        Effect.andThen(call),
        sql.withTransaction,
        Effect.result,
        Effect.forkChild,
      );
      let waiting: { readonly holds: boolean } | undefined;
      for (let attempt = 0; attempt < 500 && waiting === undefined; attempt++) {
        [waiting] = yield* sql<{ holds: boolean }>`
          SELECT a.backend_xid IS NOT NULL AS holds
          FROM pg_sleep(0.02), pg_stat_activity a
          WHERE a.application_name = ${name} AND a.wait_event_type = 'Lock'
            AND a.query LIKE '%number%'
        `;
      }
      yield* Deferred.succeed(commit, undefined);
      yield* Fiber.join(holder);
      const saved = yield* Fiber.join(saving);
      expect(saved._tag).toBe("Success");
      expect(waiting).toEqual({ holds: false });
    });

  it.effect("orders a new size of roll for two buyers at once, as one part", () =>
    Effect.gen(function* () {
      const rolls = yield* RpcTest.makeClient(RollStockRpcs);
      const supplierCode = yield* fixtures.supplier();
      const grade = zz("G");
      yield* rolls.upsertRollGrade({
        code: grade,
        lbPerMsf: 125,
        widths: [{ widthIn: 42, minRolls: 0, rollLbs: 2000 }],
      });
      const truck = rolls.raiseRollStockOrder({
        supplierCode,
        lines: [{ grade, widthIn: 42, rolls: 1 }],
        pricePerTon: 800,
      });
      // The first buyer's order makes the roll's part. The second waits for it and uses that part;
      // it was refused, as a part of that number "already exists as another part".
      expect(yield* whileLocked(truck, truck)).toMatchObject({ _tag: "Success" });
      const sql = yield* SqlClient.SqlClient;
      const [bought] = yield* sql`
        SELECT count(DISTINCT l.part_id)::int AS n, count(*)::int AS lines
        FROM purchase_order_lines l JOIN purchase_orders po ON po.po_no = l.po_no
        WHERE po.supplier_code = ${supplierCode}
      `.pipe(Effect.flatMap(decodeOne({ n: Schema.Int, lines: Schema.Int })));
      expect(bought).toEqual({ n: 1, lines: 2 });
    }).pipe(Effect.orDie),
  );

  it.effect("holds nothing while a save waits for its document number", () =>
    Effect.gen(function* () {
      const { orders, customerCode, spec, line, woNo } = yield* orderedJob;
      const production = yield* RpcTest.makeClient(ProductionRpcs);
      const despatches = yield* RpcTest.makeClient(DespatchRpcs);
      const entry = yield* RpcTest.makeClient(OrderEntryRpcs);
      const newLine = { specNo: spec.specNo, quantity: 500, dueOn: day("2033-03-04") };
      yield* waitsHoldingNothing("sales_order", orders.createOrderFromSpec(newLine));
      yield* waitsHoldingNothing(
        "sales_order",
        entry.enterSalesOrder({ customerCode, lines: [newLine, newLine] }),
      );
      yield* waitsHoldingNothing(
        "job",
        entry.addSalesOrderLines({ orderNo: line.orderNo, lines: [newLine] }),
      );
      yield* waitsHoldingNothing("job", orders.amendOrderLine({ lineId: line.id, quantity: 600 }));
      yield* waitsHoldingNothing("job", production.splitWorksOrder({ woNo, quantity: 100 }));
      yield* (yield* StockLedger).receive({
        type: "adjustment",
        partId: line.partId,
        quantity: 200,
        unitCost: 1,
        reference: "ZZ test stock",
      });
      yield* waitsHoldingNothing(
        "bol",
        despatches.createDespatch({
          customerCode,
          lines: [{ salesOrderLineId: line.id, quantity: 100 }],
        }),
      );
      // Nothing to plan that day, which it says once it has the number.
      const trips = yield* RpcTest.makeClient(TripRpcs);
      yield* waitsHoldingNothing(
        "trip",
        trips.planTrips({ date: day("2098-11-03"), apply: true }).pipe(Effect.ignore),
      );
    }).pipe(Effect.orDie),
  );
});
