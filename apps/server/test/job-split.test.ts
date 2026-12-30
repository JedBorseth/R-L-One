import { expect, layer } from "@effect/vitest";
import {
  DespatchRpcs,
  type IsoDate,
  kgToLb,
  lbToKg,
  ProductionRpcs,
  SalesOrderRpcs,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { DespatchHandlers } from "../src/despatch/handlers.ts";
import { ProductionHandlers } from "../src/production/handlers.ts";
import { SalesOrderHandlers } from "../src/sales/handlers.ts";
import { asRoles, fixtures, testLayer } from "./support.ts";

const day = (s: string) => s as IsoDate;

/** An order for 1,000 of a spec that needs no board, its job routed over two machines. */
const setup = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const orders = yield* RpcTest.makeClient(SalesOrderRpcs);
  const production = yield* RpcTest.makeClient(ProductionRpcs);
  const despatch = yield* RpcTest.makeClient(DespatchRpcs);
  const customerCode = yield* fixtures.customer();
  const machines = [yield* fixtures.machine(), yield* fixtures.machine()];
  const spec = yield* fixtures.spec(customerCode, { machines });
  const { order, line } = yield* orders.createOrderFromSpec({
    specNo: spec.specNo,
    quantity: 1000,
    dueOn: day("2033-12-24"),
  });
  return { sql, orders, production, despatch, spec, order, line, woNo: line.worksOrderNo! };
});

layer(testLayer(Layer.mergeAll(SalesOrderHandlers, ProductionHandlers, DespatchHandlers)))(
  "splitting and merging jobs",
  (it) => {
    it.effect("splits a job over the same order line, and ships what both make", () =>
      Effect.gen(function* () {
        const { orders, production, despatch, order, line, woNo } = yield* setup;
        yield* production.markJobSheetPrinted({ woNo });
        const second = yield* production.splitWorksOrder({
          woNo,
          quantity: 400,
          dueOn: day("2033-12-30"),
        });
        const first = yield* production.getWorksOrder({ woNo });
        expect(first).toMatchObject({ quantity: 600, splitJobs: [second.woNo], splitFrom: null });
        // The printed sheet says 1,000.
        expect(first.jobSheetPrintedAt).toBeNull();
        expect(first.jobSheetVoidNote).toContain(`split off to job ${second.woNo}`);
        expect(second).toMatchObject({
          quantity: 400,
          dueOn: "2033-12-30",
          splitFrom: woNo,
          orderNo: order.orderNo,
          salesOrderLineId: line.id,
        });
        // The same steps, each for its own share.
        expect(second.operations.map((o) => [o.machineCode, o.plannedQty])).toEqual(
          first.operations.map((o) => [o.machineCode, 400]),
        );
        expect(first.operations.map((o) => o.plannedQty)).toEqual([600, 600]);
        const listed = yield* production.listOrderLineJobs({
          orderNo: order.orderNo,
          asOf: day("2033-12-01"),
        });
        expect(listed.map((j) => [j.woNo, j.splitFrom])).toEqual([
          [woNo, null],
          [second.woNo, woNo],
        ]);

        // The line's quantity can't move a split job on its own.
        const refused = yield* Effect.flip(
          orders.amendOrderLine({ lineId: line.id, quantity: 1200 }),
        );
        expect(refused._tag === "InvalidState" && refused.message).toContain("is split");

        yield* production.bookToStock({ woNo, quantity: 600 });
        yield* production.bookToStock({ woNo: second.woNo, quantity: 400 });
        const [ready] = yield* despatch.listDespatchableLines({ orderNo: order.orderNo });
        expect(ready).toMatchObject({ worksOrderNo: woNo, allocatedStock: 1000, freeStock: 0 });
        yield* despatch.createDespatch({
          customerCode: order.customerCode,
          lines: [{ salesOrderLineId: line.id, quantity: 1000 }],
        });
        expect((yield* orders.getSalesOrder({ orderNo: order.orderNo })).status).toBe("complete");
      }),
    );

    it.effect("merges a line's jobs back into its first", () =>
      Effect.gen(function* () {
        const { production, woNo } = yield* setup;
        const a = yield* production.splitWorksOrder({ woNo, quantity: 300 });
        // Split again: it still belongs to the line's first job.
        const b = yield* production.splitWorksOrder({ woNo: a.woNo, quantity: 100 });
        expect(b.splitFrom).toBe(woNo);
        expect((yield* production.mergeableJobs({ woNo: b.woNo })).map((j) => j.woNo)).toEqual([
          woNo,
          a.woNo,
        ]);
        // The line's first job can't go while others make part of it.
        expect((yield* Effect.flip(production.cancelWorksOrder({ woNo })))._tag).toBe(
          "InvalidState",
        );

        const kept = yield* production.mergeWorksOrders({
          woNo: b.woNo,
          otherWoNos: [woNo, a.woNo],
        });
        expect(kept).toMatchObject({ woNo, quantity: 1000, splitJobs: [] });
        expect(kept.operations.map((o) => o.plannedQty)).toEqual([1000, 1000]);
        const gone = yield* production.getWorksOrder({ woNo: b.woNo });
        expect(gone).toMatchObject({ status: "cancelled", mergedInto: woNo });
      }),
    );

    it.effect("merges stock jobs of one item, not those of different orders", () =>
      Effect.gen(function* () {
        const { orders, production, spec, woNo } = yield* setup;
        const other = yield* orders.createOrderFromSpec({
          specNo: spec.specNo,
          quantity: 50,
          dueOn: day("2033-12-24"),
        });
        const refused = yield* Effect.flip(
          production.mergeWorksOrders({ woNo, otherWoNos: [other.line.worksOrderNo!] }),
        );
        expect(refused._tag === "ValidationFailed" && refused.message).toContain(
          "not for the same order line",
        );
        const { partId } = yield* production.getWorksOrder({ woNo });
        const x = yield* production.createStockWorksOrder({
          partId,
          quantity: 200,
          dueOn: day("2033-12-20"),
        });
        const y = yield* production.createStockWorksOrder({
          partId,
          quantity: 100,
          dueOn: day("2033-12-10"),
        });
        const kept = yield* production.mergeWorksOrders({ woNo: x.woNo, otherWoNos: [y.woNo] });
        expect(kept).toMatchObject({ woNo: x.woNo, quantity: 300, dueOn: "2033-12-10" });
      }),
    );

    it.effect("refuses a job that has started, and one split to nothing", () =>
      Effect.gen(function* () {
        const { production, woNo } = yield* setup;
        expect(
          (yield* Effect.flip(production.splitWorksOrder({ woNo, quantity: 1000 })))._tag,
        ).toBe("ValidationFailed");
        const viewer = yield* Effect.flip(
          production.splitWorksOrder({ woNo, quantity: 10 }).pipe(asRoles(["sales"])),
        );
        expect(viewer._tag).toBe("Forbidden");
        yield* production.bookToStock({ woNo, quantity: 10 });
        const started = yield* Effect.flip(production.splitWorksOrder({ woNo, quantity: 100 }));
        expect(started._tag === "InvalidState" && started.message).toContain("has started");
      }),
    );

    it.effect("a cancelled line takes its split jobs with it", () =>
      Effect.gen(function* () {
        const { orders, production, line, woNo } = yield* setup;
        const idle = yield* production.splitWorksOrder({ woNo, quantity: 300 });
        const started = yield* production.splitWorksOrder({ woNo, quantity: 200 });
        yield* production.bookToStock({ woNo: started.woNo, quantity: 200 });
        // The boxes the split job made are the line's: it asks where they go.
        expect((yield* Effect.flip(orders.cancelOrderLine({ lineId: line.id })))._tag).toBe(
          "ValidationFailed",
        );
        yield* orders.cancelOrderLine({ lineId: line.id, madeStock: "stock" });
        const status = (no: number) =>
          production.getWorksOrder({ woNo: no }).pipe(Effect.map((j) => j.status));
        expect([
          yield* status(woNo),
          yield* status(idle.woNo),
          yield* status(started.woNo),
        ]).toEqual(["cancelled", "cancelled", "complete"]);
      }),
    );

    it("reads a pallet weight typed in pounds back as typed", () => {
      for (const lb of [45, 49.6, 38.25, 0]) expect(kgToLb(lbToKg(lb))).toBe(lb);
    });
  },
);
