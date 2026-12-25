import { expect, layer } from "@effect/vitest";
import {
  DeliveryScheduleRpcs,
  DespatchRpcs,
  type IsoDate,
  ReferenceRpcs,
  StockRpcs,
  SummaryRpcs,
  TripRpcs,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { DespatchHandlers } from "../src/despatch/handlers.ts";
import { ReferenceHandlers } from "../src/reference/handlers.ts";
import { StockHandlers } from "../src/stock/handlers.ts";
import { SummaryHandlers } from "../src/summaries/handlers.ts";
import { ScheduleHandlers } from "../src/transport/scheduleHandlers.ts";
import { TripHandlers } from "../src/transport/tripHandlers.ts";
import { fixtures, rolledBack, testLayer, zz } from "./support.ts";

/** A customer with a finished part; returns both. */
const customerWithPart = (areaCode?: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const customerCode = yield* fixtures.customer(zz("C"));
    if (areaCode) {
      yield* sql`UPDATE customers SET area_code = ${areaCode} WHERE code = ${customerCode}`.pipe(
        Effect.orDie,
      );
    }
    const { specVersionId } = yield* fixtures.spec(customerCode);
    const partId = yield* fixtures.finishedPart(specVersionId, customerCode);
    return { customerCode, partId };
  });

/** An open works order for a part; returns its number. */
const worksOrder = (partId: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ woNo: number }>`
      INSERT INTO works_orders (wo_no, part_id, quantity, due_on)
      VALUES (next_number('sales_order'), ${partId}, 100, current_date + 14)
      RETURNING wo_no AS "woNo"
    `.pipe(Effect.orDie);
    return rows[0]!.woNo;
  });

const physicalAt = (
  lines: ReadonlyArray<{ readonly locationCode: string; readonly physical: number }>,
) => Object.fromEntries(lines.map((l) => [l.locationCode, l.physical]));

layer(
  testLayer(
    Layer.mergeAll(
      StockHandlers,
      DespatchHandlers,
      ReferenceHandlers,
      ScheduleHandlers,
      SummaryHandlers,
      TripHandlers,
    ),
  ),
)("customer location stock", (it) => {
  it.effect("makes a location a customer location only for a customer that exists", () =>
    Effect.gen(function* () {
      const reference = yield* RpcTest.makeClient(ReferenceRpcs);
      const customerCode = yield* fixtures.customer(zz("C"));
      const code = zz("L");
      const saved = yield* reference.upsertReferenceCode({
        kind: "location",
        code,
        description: "At the customer",
        attributes: { customerCode },
      });
      expect(saved.attributes).toEqual({ customerCode });
      const unknown = yield* reference
        .upsertReferenceCode({ kind: "location", code, attributes: { customerCode: "ZZNOBODY" } })
        .pipe(Effect.flip);
      expect(unknown).toMatchObject({ _tag: "ValidationFailed" });
      const misspelt = yield* reference
        .upsertReferenceCode({ kind: "location", code, attributes: { customer: customerCode } })
        .pipe(Effect.flip);
      expect(misspelt).toMatchObject({ _tag: "ValidationFailed" });
    }),
  );

  it.effect("moves a customer's stock to and from its location, whole pallets and part", () =>
    Effect.gen(function* () {
      const stock = yield* RpcTest.makeClient(StockRpcs);
      const area = yield* fixtures.referenceCode("area", zz("A"));
      const { customerCode, partId } = yield* customerWithPart(area);
      const site = yield* fixtures.referenceCode("location", zz("L"), { customerCode });
      const job = yield* worksOrder(partId);
      yield* stock.adjustStock({ partId, quantityDelta: 10, reasonText: "found" });
      yield* stock.adjustStock({ partId, quantityDelta: 15, reasonText: "found" });
      yield* stock.adjustStock({
        partId,
        quantityDelta: 7,
        reasonText: "found",
        worksOrderNo: job,
      });
      const before = yield* stock.stockValuation({ partId });

      // 12: the first free pallet whole, and 2 split off the second.
      const after = yield* stock.transferCustomerLocationStock({
        customerCode,
        lines: [{ partId, fromLocationCode: "WHSE", toLocationCode: site, quantity: 12 }],
      });
      expect(physicalAt(after)).toEqual({ WHSE: 20, [site]: 12 });
      const atSite = after.find((l) => l.locationCode === site)!;
      expect(atSite).toMatchObject({
        customerCode,
        areaCode: area,
        locationCustomerCode: customerCode,
        pallets: 2,
        free: 12,
        allocated: 0,
        description: "Test RSC",
      });
      expect(after.find((l) => l.locationCode === "WHSE")).toMatchObject({
        locationCustomerCode: null,
        allocated: 7,
      });
      // Still RL's stock: the valuation does not change.
      expect((yield* stock.stockValuation({ partId })).totalValue).toBe(before.totalValue);
      const moves = yield* stock.listStockMovements({ partId, type: "transfer_in" });
      expect(moves.map((m) => m.quantityDelta).sort()).toEqual([10, 2]);

      // 25 more takes the free pallets, then the job's, which keeps its job.
      const all = yield* stock.transferCustomerLocationStock({
        customerCode,
        lines: [{ partId, fromLocationCode: "WHSE", toLocationCode: site, quantity: 20 }],
      });
      expect(physicalAt(all)).toEqual({ [site]: 32 });
      expect(all[0]).toMatchObject({ allocated: 7, free: 25 });

      // And back again.
      const back = yield* stock.transferCustomerLocationStock({
        customerCode,
        lines: [{ partId, fromLocationCode: site, toLocationCode: "WHSE", quantity: 5 }],
      });
      expect(physicalAt(back)).toEqual({ WHSE: 5, [site]: 27 });

      // The report filters by customer, area and location range, and customer locations.
      const report = yield* stock.customerLocationStock({ customerCode });
      expect(physicalAt(report)).toEqual({ WHSE: 5, [site]: 27 });
      const onlySites = yield* stock.customerLocationStock({
        customerCode,
        customerLocationsOnly: true,
      });
      expect(onlySites.map((l) => l.locationCode)).toEqual([site]);
      const inArea = yield* stock.customerLocationStock({ areaFrom: area, areaTo: area });
      expect(new Set(inArea.map((l) => l.customerCode))).toEqual(new Set([customerCode]));
      const ranged = yield* stock.customerLocationStock({
        customerCode,
        locationFrom: site.toLowerCase(),
        locationTo: site,
      });
      expect(ranged.map((l) => l.locationCode)).toEqual([site]);

      // Located stock shows the bins, the customer location named as one.
      const located = yield* stock.locatedStock({ locationCode: site });
      expect(located).toHaveLength(1);
      expect(located[0]).toMatchObject({
        partId,
        locationCustomerCode: customerCode,
        physical: 27,
        kind: "finished",
      });
      expect(yield* stock.locatedStock({ locationCode: site, stockClass: "material" })).toEqual([]);
      // It filters by the part's customer and by part number, like the By part view.
      const partNo = located[0]?.partNo ?? "";
      expect(
        yield* stock.locatedStock({ locationCode: site, customerCode, search: partNo }),
      ).toHaveLength(1);
      expect(yield* stock.locatedStock({ locationCode: site, customerCode: zz("C") })).toEqual([]);
      expect(yield* stock.locatedStock({ locationCode: site, search: zz("NOPART") })).toEqual([]);
    }),
  );

  it.effect("refuses a transfer that does not fit, and changes nothing", () =>
    Effect.gen(function* () {
      const stock = yield* RpcTest.makeClient(StockRpcs);
      const { customerCode, partId } = yield* customerWithPart();
      const other = yield* customerWithPart();
      const site = yield* fixtures.referenceCode("location", zz("L"), { customerCode });
      const otherSite = yield* fixtures.referenceCode("location", zz("L"), {
        customerCode: other.customerCode,
      });
      yield* stock.adjustStock({ partId, quantityDelta: 10, reasonText: "found" });
      yield* stock.adjustStock({ partId: other.partId, quantityDelta: 10, reasonText: "found" });

      const fail = (lines: Parameters<typeof stock.transferCustomerLocationStock>[0]["lines"]) =>
        stock.transferCustomerLocationStock({ customerCode, lines }).pipe(Effect.flip);
      const move = { partId, fromLocationCode: "WHSE", toLocationCode: site, quantity: 4 };

      expect(yield* fail([{ ...move, toLocationCode: otherSite }])).toMatchObject({
        _tag: "ValidationFailed",
      });
      expect(yield* fail([{ ...move, partId: other.partId }])).toMatchObject({
        _tag: "ValidationFailed",
      });
      expect(yield* fail([{ ...move, toLocationCode: "WHSE" }])).toMatchObject({
        _tag: "ValidationFailed",
      });
      expect(yield* fail([{ ...move, toLocationCode: "ZZNOWHERE" }])).toMatchObject({
        _tag: "UnknownReference",
      });
      // The first line fits, the second asks for more than there is: neither moves.
      expect(yield* fail([move, { ...move, quantity: 7 }])).toMatchObject({
        _tag: "InsufficientStock",
      });
      expect(physicalAt(yield* stock.customerLocationStock({ customerCode }))).toEqual({
        WHSE: 10,
      });
      const missing = yield* stock
        .transferCustomerLocationStock({ customerCode: "ZZNOBODY", lines: [move] })
        .pipe(Effect.flip);
      expect(missing).toMatchObject({ _tag: "NotFound" });

      // Transfer Spec Stock cannot put another customer's part at a customer location.
      const [pallet] = yield* stock.listPallets({ partId: other.partId });
      const { partId: sibling } = yield* Effect.gen(function* () {
        const { specVersionId } = yield* fixtures.spec(other.customerCode);
        return { partId: yield* fixtures.finishedPart(specVersionId, other.customerCode) };
      });
      const refused = yield* stock
        .transferStock({
          palletId: pallet!.id,
          quantity: 1,
          toPartId: sibling,
          locationCode: site,
        })
        .pipe(Effect.flip);
      expect(refused._tag).toBe("ValidationFailed");
    }),
  );

  it.effect("leaves stock at a customer location out of despatch picking", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const stock = yield* RpcTest.makeClient(StockRpcs);
      const despatch = yield* RpcTest.makeClient(DespatchRpcs);
      const { customerCode, partId } = yield* customerWithPart();
      const site = yield* fixtures.referenceCode("location", zz("L"), { customerCode });
      const [order] = yield* sql<{ orderNo: number }>`
          INSERT INTO sales_orders (order_no, customer_code, customer_po)
          VALUES (next_number('sales_order'), ${customerCode}, 'PO-ZZ1')
          RETURNING order_no AS "orderNo"
        `.pipe(Effect.orDie);
      yield* sql`
          INSERT INTO sales_order_lines (order_no, line_no, part_id, order_type, quantity, price,
                                         price_unit_code, cost_price, due_on)
          VALUES (${order!.orderNo}, 1, ${partId}, 'sales_only', 100, 1, 'EAC', 0.5, current_date)
        `.pipe(Effect.orDie);
      yield* stock.adjustStock({ partId, quantityDelta: 30, reasonText: "found" });
      yield* stock.adjustStock({ partId, quantityDelta: 40, reasonText: "found" });
      yield* stock.transferCustomerLocationStock({
        customerCode,
        lines: [{ partId, fromLocationCode: "WHSE", toLocationCode: site, quantity: 40 }],
      });

      const [line] = yield* despatch.listDespatchableLines({ customerCode });
      expect(line).toMatchObject({ freeStock: 30 });
    }),
  );

  it.effect("plans no delivery from stock already at the customer", () =>
    rolledBack(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const stock = yield* RpcTest.makeClient(StockRpcs);
        const schedule = yield* RpcTest.makeClient(DeliveryScheduleRpcs);
        const summaries = yield* RpcTest.makeClient(SummaryRpcs);
        const trips = yield* RpcTest.makeClient(TripRpcs);
        const { customerCode, partId } = yield* customerWithPart();
        const site = yield* fixtures.referenceCode("location", zz("L"), { customerCode });
        const due = "2090-01-05" as IsoDate;
        yield* sql`INSERT INTO sales_orders (order_no, customer_code)
                     VALUES (next_number('sales_order'), ${customerCode})`;
        const [line] = yield* sql<{ id: number }>`
            INSERT INTO sales_order_lines (order_no, line_no, part_id, order_type, quantity, price,
                                           price_unit_code, due_on)
            SELECT order_no, 1, ${partId}, 'sales_and_works', 50, 1, 'EAC', ${due}::date
            FROM sales_orders WHERE customer_code = ${customerCode}
            RETURNING id
          `;
        const truckCode = zz("T");
        yield* sql`INSERT INTO trucks (code, name, floor_spots, max_weight_lb)
                     VALUES (${truckCode}, 'ZZ Truck', 12, 20000)`;
        const { tripNo } = yield* trips.createTrip({ tripDate: due, truckCode });
        yield* trips.planOrderLines({ tripNo, salesOrderLineIds: [line!.id] });
        yield* stock.adjustStock({ partId, quantityDelta: 50, reasonText: "found" });

        const figures = Effect.gen(function* () {
          const rows = yield* schedule.deliverySchedule({ from: due, to: due });
          const row = rows.find((r) => r.salesOrderLineId === line!.id)!;
          const { stages } = yield* summaries.ordersByStage({ customerCode });
          const sheet = yield* trips.getTripSheet({ tripNo });
          return {
            free: row.freeStock,
            covered: row.covered,
            readyToShip: stages.find((s) => s.stage === "ready_to_ship")!.orders,
            toPick: sheet.items[0]!.pallets.length,
          };
        });
        expect(yield* figures).toEqual({ free: 50, covered: true, readyToShip: 1, toPick: 1 });
        yield* stock.transferCustomerLocationStock({
          customerCode,
          lines: [{ partId, fromLocationCode: "WHSE", toLocationCode: site, quantity: 50 }],
        });
        expect(yield* figures).toEqual({ free: 0, covered: false, readyToShip: 0, toPick: 0 });
      }),
    ),
  );
});
