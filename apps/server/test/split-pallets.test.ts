import { expect, layer } from "@effect/vitest";
import {
  CloseOutRpcs,
  type IsoDate,
  ProductionRpcs,
  SalesOrderRpcs,
  StockPallet,
  StockReportRpcs,
  StockRpcs,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { CloseOutHandlers } from "../src/production/closeOutHandlers.ts";
import { ProductionHandlers } from "../src/production/handlers.ts";
import { SalesOrderHandlers } from "../src/sales/handlers.ts";
import { StockLedger } from "../src/shared/index.ts";
import { StockHandlers, StockReportHandlers } from "../src/stock/handlers.ts";
import { fixtures, testLayer, zz } from "./support.ts";

/**
 * Splitting a finished pallet only puts some of its boxes on another pallet: they are still the
 * same job's stock, booked in on the same day, at the same cost.
 */

/** 1,000 boxes made on a customer order's job and booked to stock on one pallet. */
const madeToStock = Effect.gen(function* () {
  const orders = yield* RpcTest.makeClient(SalesOrderRpcs);
  const jobs = yield* RpcTest.makeClient(ProductionRpcs);
  const stock = yield* RpcTest.makeClient(StockRpcs);
  const customerCode = yield* fixtures.customer();
  const spec = yield* fixtures.spec(customerCode, { machines: [yield* fixtures.machine()] });
  const { line } = yield* orders.createOrderFromSpec({
    specNo: spec.specNo,
    quantity: 1000,
    dueOn: "2033-03-04" as IsoDate,
  });
  const woNo = line.worksOrderNo!;
  const receipt = yield* jobs.bookToStock({ woNo, quantity: 1000 });
  const site = yield* fixtures.referenceCode("location", zz("L"), { customerCode });
  const physical = stock.getPart({ id: line.partId! }).pipe(Effect.map((p) => p.physical));
  return {
    orders,
    jobs,
    stock,
    customerCode,
    lineId: line.id,
    partId: line.partId!,
    woNo,
    receipt,
    palletId: receipt.palletIds[0]!,
    site,
    physical,
    /** Moves `quantity` of it to the customer's site. */
    move: (quantity: number) =>
      stock.transferCustomerLocationStock({
        customerCode,
        lines: [{ partId: line.partId!, fromLocationCode: "WHSE", toLocationCode: site, quantity }],
      }),
  };
});

layer(
  testLayer(
    Layer.mergeAll(
      SalesOrderHandlers,
      ProductionHandlers,
      CloseOutHandlers,
      StockHandlers,
      StockReportHandlers,
    ),
  ),
)("stock on a split pallet", (it) => {
  it.effect("a pallet moved to another location keeps its job, quantity and cost", () =>
    Effect.gen(function* () {
      const j = yield* madeToStock;
      const before = (yield* j.stock.getPart({ id: j.partId })).pallets[0]!;
      const bay = yield* fixtures.referenceCode("location", zz("B"));
      const moved = yield* j.stock.movePallet({ palletId: j.palletId, locationCode: bay });
      expect(moved).toEqual(new StockPallet({ ...before, locationCode: bay }));
      expect(yield* j.physical).toBe(1000);
      // Pressed again, it is there already: no second move in the history.
      yield* j.stock.movePallet({ palletId: j.palletId, locationCode: bay });
      const moves = (yield* j.stock.listStockMovements({ partId: j.partId })).filter((m) =>
        m.type.startsWith("transfer"),
      );
      expect(moves.map((m) => m.quantityDelta).sort((a, b) => a - b)).toEqual([-1000, 1000]);
      // Another customer's site is refused, and so is board, which has no location.
      const theirs = yield* fixtures.referenceCode("location", zz("L"), {
        customerCode: yield* fixtures.customer(),
      });
      const refused = yield* j.stock
        .movePallet({ palletId: j.palletId, locationCode: theirs })
        .pipe(Effect.flip);
      expect(refused._tag).toBe("ValidationFailed");
      const board = yield* fixtures.boardPart();
      const lot = yield* (yield* StockLedger).receive({
        type: "adjustment",
        partId: board.partId,
        quantity: 10,
        unitCost: 1,
        reference: "ZZ test board",
      });
      const sheets = yield* j.stock
        .movePallet({ palletId: lot, locationCode: bay })
        .pipe(Effect.flip);
      expect(sheets._tag).toBe("InvalidState");
    }),
  );

  it.effect("each pallet's load tag says its own place among all its job's", () =>
    Effect.gen(function* () {
      const { stock, palletId } = yield* madeToStock;
      const split = yield* stock.splitPallet({ palletId, quantity: 400 });
      const place = (id: number) =>
        stock.listLoadTags({ palletIds: [id] }).pipe(Effect.map(([tag]) => tag?.jobPallet));
      // Printed one at a time, as after a split: never two "1 of 1" or two "2 of 2".
      expect(yield* place(palletId)).toEqual({ no: 1, of: 2 });
      expect(yield* place(split.to.id)).toEqual({ no: 2, of: 2 });
    }),
  );

  it.effect("a cancelled order's stock written off to waste is all written off", () =>
    Effect.gen(function* () {
      const cancelled = (
        divide: (j: Effect.Success<typeof madeToStock>) => Effect.Effect<unknown, unknown>,
      ) =>
        Effect.gen(function* () {
          const j = yield* madeToStock;
          yield* divide(j).pipe(Effect.orDie);
          const preview = yield* j.orders.previewOrderLineAmendment({ lineId: j.lineId });
          yield* j.orders.cancelOrderLine({ lineId: j.lineId, madeStock: "waste" });
          const { totalValue } = yield* j.stock.stockValuation({ partId: j.partId });
          return { made: preview.jobMadeQty, inStock: yield* j.physical, value: totalValue };
        });
      const allGone = { made: 1000, inStock: 0, value: 0 };
      expect(yield* cancelled(() => Effect.void)).toEqual(allGone);
      expect(
        yield* cancelled((j) => j.stock.splitPallet({ palletId: j.palletId, quantity: 400 })),
      ).toEqual(allGone);
      expect(yield* cancelled((j) => j.move(400))).toEqual(allGone);
    }),
  );

  it.effect("a receipt can be amended down to what is still in stock on its split pallets", () =>
    Effect.gen(function* () {
      const j = yield* madeToStock;
      yield* j.stock.splitPallet({ palletId: j.palletId, quantity: 700 });
      const refused = yield* j.jobs
        .amendJobReceipt({ receiptId: j.receipt.id, quantity: 500, reason: "ZZ miscount" })
        .pipe(
          Effect.as(null),
          Effect.catch((error) => Effect.succeed(error.message)),
        );
      expect({ refused, physical: yield* j.physical }).toEqual({ refused: null, physical: 500 });
    }),
  );

  it.effect("reconciling a job can bring its count down across split pallets", () =>
    Effect.gen(function* () {
      const j = yield* madeToStock;
      const closeOuts = yield* RpcTest.makeClient(CloseOutRpcs);
      const job = yield* j.jobs.getWorksOrder({ woNo: j.woNo });
      yield* j.jobs.bookProduction({
        operationId: job.operations[0]!.id,
        goodQty: 1000,
        operatorCode: yield* fixtures.referenceCode("operator", "ZZOP1"),
        completeOperation: false,
      });
      yield* j.stock.splitPallet({ palletId: j.palletId, quantity: 700 });
      const refused = yield* closeOuts
        .closeOutJob({
          woNo: j.woNo,
          boardPartId: null,
          sheets: 0,
          goodQty: 500,
          scrapQty: 0,
          pallets: 2,
          lastOffInitials: "ZZ",
          reason: "ZZ recount",
        })
        .pipe(
          Effect.as(null),
          Effect.catch((error) =>
            Effect.succeed("message" in error ? error.message : String(error)),
          ),
        );
      expect({ refused, physical: yield* j.physical }).toEqual({ refused: null, physical: 500 });
    }),
  );

  it.effect("a stock job still has all it made on hand", () =>
    Effect.gen(function* () {
      const j = yield* madeToStock;
      const stockJob = yield* j.jobs.createStockWorksOrder({
        partId: j.partId,
        quantity: 1000,
        dueOn: "2033-03-04" as IsoDate,
      });
      const receipt = yield* j.jobs.bookToStock({ woNo: stockJob.woNo, quantity: 1000 });
      expect((yield* j.jobs.getWorksOrder({ woNo: stockJob.woNo })).onHandQty).toBe(1000);
      yield* j.stock.splitPallet({ palletId: receipt.palletIds[0]!, quantity: 400 });
      expect((yield* j.jobs.getWorksOrder({ woNo: stockJob.woNo })).onHandQty).toBe(1000);
    }),
  );

  it.effect("stock held 200 days is still 200 days old once split or part moved", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const reports = yield* RpcTest.makeClient(StockReportRpcs);
      /** Customer stock retention: what is held over 90 days, and the jobs it came from. */
      const retained = (customerCode: string) =>
        reports.customerStockRetention({ customerCode }).pipe(
          Effect.map((pallets) => ({
            quantity: pallets.reduce((sum, p) => sum + p.quantity, 0),
            value: pallets.reduce((sum, p) => sum + p.value, 0),
            ages: [...new Set(pallets.map((p) => p.ageDays))],
            jobs: [...new Set(pallets.map((p) => p.worksOrderNo))],
          })),
        );
      const old = Effect.gen(function* () {
        const j = yield* madeToStock;
        yield* sql`
          UPDATE pallets SET created_at = now() - interval '200 days' WHERE id = ${j.palletId}
        `.pipe(Effect.orDie);
        return { ...j, before: yield* retained(j.customerCode) };
      });

      const split = yield* old;
      expect(split.before).toMatchObject({ quantity: 1000, jobs: [split.woNo] });
      expect(split.before.value).toBeGreaterThan(0);
      yield* split.stock.splitPallet({ palletId: split.palletId, quantity: 400 });
      const afterSplit = yield* retained(split.customerCode);

      const moved = yield* old;
      yield* moved.move(400);
      const afterMove = yield* retained(moved.customerCode);
      expect({ afterSplit, afterMove }).toEqual({
        afterSplit: split.before,
        afterMove: moved.before,
      });
    }),
  );

  it.effect.prop(
    "movements add up to what every pallet holds, and where, whatever is split, moved and used",
    [
      Schema.Array(
        Schema.Struct({
          step: Schema.Literals(["split", "move", "use"]),
          quantity: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 600 })),
          pick: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 9 })),
        }),
      ).check(Schema.isMinLength(3), Schema.isMaxLength(8)),
    ],
    ([steps]) =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const ledger = yield* StockLedger;
        const j = yield* madeToStock;
        let used = 0;
        for (const { step, quantity, pick } of steps) {
          const { pallets } = yield* j.stock.getPart({ id: j.partId });
          const pallet = pallets[pick % Math.max(pallets.length, 1)];
          if (!pallet) break;
          if (step === "split" && quantity < pallet.quantity) {
            yield* j.stock.splitPallet({ palletId: pallet.id, quantity });
          } else if (step === "move") {
            const here = pallets.filter((p) => p.locationCode === "WHSE");
            const available = here.reduce((sum, p) => sum + p.quantity, 0);
            if (available > 0) yield* j.move(Math.min(quantity, available));
          } else if (step === "use") {
            const taken = Math.min(quantity, pallet.quantity);
            yield* ledger.take({
              type: "adjustment",
              palletId: pallet.id,
              quantity: taken,
              reference: "ZZ",
            });
            used += taken;
          }
        }
        const rows = yield* sql<{ held: number; moved: number; movedHere: number }>`
          SELECT pl.quantity::float8 AS held,
                 sum(m.quantity_delta)::float8 AS moved,
                 sum(m.quantity_delta)
                   FILTER (WHERE m.location_code = pl.location_code)::float8 AS "movedHere"
          FROM pallets pl JOIN stock_movements m ON m.pallet_id = pl.id
          WHERE pl.part_id = ${j.partId}
          GROUP BY pl.id
        `;
        expect(rows.map((r) => [r.moved, r.movedHere])).toEqual(rows.map((r) => [r.held, r.held]));
        expect(yield* j.physical).toBe(1000 - used);
        const preview = yield* j.orders.previewOrderLineAmendment({ lineId: j.lineId });
        expect(preview.jobMadeQty).toBe(1000 - used);
      }),
    { arbitrary: { runs: 12, maxShrinks: 20 }, timeout: 60_000 },
  );
});
