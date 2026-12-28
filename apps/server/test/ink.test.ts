import { expect, layer } from "@effect/vitest";
import {
  businessDate,
  countAsPails,
  InkRpcs,
  inkCovers,
  inkPails,
  inkToOrderQty,
  ProductionRpcs,
  PurchasingRpcs,
  pailsToQty,
  QueueRpcs,
  roundUpToPails,
  StockRpcs,
  ToolingRpcs,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { ProductionHandlers } from "../src/production/handlers.ts";
import { PurchasingHandlers } from "../src/purchasing/handlers.ts";
import { QueueHandlers } from "../src/queues/handlers.ts";
import { StockHandlers } from "../src/stock/handlers.ts";
import { InkHandlers } from "../src/stock/inkHandlers.ts";
import { ToolingHandlers } from "../src/tooling/handlers.ts";
import { fixtures, rolledBack, testLayer, zz } from "./support.ts";

const TestLive = testLayer(
  Layer.mergeAll(
    InkHandlers,
    PurchasingHandlers,
    StockHandlers,
    QueueHandlers,
    ProductionHandlers,
    ToolingHandlers,
  ),
);

const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));

/** An open job for an item whose spec names print plate `plateNumber`. */
const printedJob = (plateNumber: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const customerCode = yield* fixtures.customer();
    const { specVersionId } = yield* fixtures.spec(customerCode);
    yield* sql`
      UPDATE spec_versions SET print_ref = ${plateNumber} WHERE id = ${specVersionId}
    `.pipe(Effect.orDie);
    const partId = yield* fixtures.finishedPart(specVersionId, customerCode);
    const rows = yield* sql`
      INSERT INTO works_orders (wo_no, part_id, quantity, due_on)
      VALUES (next_number('sales_order'), ${partId}, 1000, current_date + 14)
      RETURNING wo_no AS id
    `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
    return { woNo: rows[0]!.id, customerCode };
  });

layer(TestLive)("ink", (it) => {
  it("covers a job with enough ink, and proposes what is short, at least a pail", () => {
    // 10 lb a job: 2 jobs need 20 lb; no amount per job: any ink covers them.
    expect(inkCovers(20, 2, 10)).toBe(true);
    expect(inkCovers(19, 2, 10)).toBe(false);
    expect(inkCovers(1, 5, 0)).toBe(true);
    expect(inkCovers(0, 1, 0)).toBe(false);
    expect(inkCovers(0, 0, 10)).toBe(true);

    const base = {
      inkType: "customer" as const,
      free: 0,
      onOrder: 0,
      minStock: 0,
      reorderLevel: 0,
      jobs: 0,
      jobQty: 0,
      orderQty: 0,
    };
    // Nothing short, nothing to order.
    expect(inkToOrderQty(base)).toBe(0);
    // Customer ink short 15 lb for two jobs, 5 lb free: 15, or the 20 lb pail when bigger.
    expect(inkToOrderQty({ ...base, free: 5, jobs: 2, jobQty: 10 })).toBe(15);
    expect(inkToOrderQty({ ...base, free: 5, jobs: 2, jobQty: 10, orderQty: 20 })).toBe(20);
    // Short with no amount per job: one unit at least.
    expect(inkToOrderQty({ ...base, jobs: 1 })).toBe(1);
    // A customer ink's minimum is ignored; a stock ink's is topped back up to.
    expect(inkToOrderQty({ ...base, minStock: 50 })).toBe(0);
    expect(inkToOrderQty({ ...base, inkType: "stock", free: 10, minStock: 50 })).toBe(40);
    // At its re-order level counts as low; the higher of minimum and re-order level is the aim.
    expect(
      inkToOrderQty({ ...base, inkType: "stock", free: 30, minStock: 20, reorderLevel: 30 }),
    ).toBe(1);
    expect(
      inkToOrderQty({
        ...base,
        inkType: "stock",
        free: 10,
        onOrder: 5,
        minStock: 40,
        jobs: 1,
        jobQty: 5,
      }),
    ).toBe(30);
    // Fractions round up to whole units.
    expect(inkToOrderQty({ ...base, free: 0.5, jobs: 1, jobQty: 2 })).toBe(2);
    // Ink in 20 litre pails is ordered in whole pails: 15 L short is one pail, 45 L three.
    expect(inkToOrderQty({ ...base, free: 5, jobs: 2, jobQty: 10, pailSize: 20 })).toBe(20);
    expect(inkToOrderQty({ ...base, jobs: 3, jobQty: 15, pailSize: 20 })).toBe(60);
    expect(inkToOrderQty({ ...base, jobs: 2, jobQty: 20, pailSize: 20 })).toBe(40);
    expect(inkToOrderQty({ ...base, jobs: 1, pailSize: 20 })).toBe(20);
    expect(inkToOrderQty({ ...base, jobs: 1, jobQty: 10, orderQty: 25, pailSize: 20 })).toBe(40);
    expect(inkToOrderQty({ ...base, jobs: 1, jobQty: 10, pailSize: 20, free: 10 })).toBe(0);
  });

  it("works out pails: litres as pails, pails as litres, and whole pails", () => {
    expect(inkPails(50, 20)).toBe(2.5);
    expect(inkPails(0, 20)).toBe(0);
    expect(inkPails(10, 3)).toBe(3.33);
    expect(inkPails(50, 0)).toBeNull();
    expect(pailsToQty(3, 20)).toBe(60);
    expect(pailsToQty(2.5, 18.9)).toBe(47.25);
    expect(roundUpToPails(41, 20)).toBe(60);
    expect(roundUpToPails(40, 20)).toBe(40);
    expect(roundUpToPails(40.0000001, 20)).toBe(40);
    expect(roundUpToPails(7, 0)).toBe(7);
    // A count as full pails and a part pail, never more than is there.
    expect(countAsPails(50, 20)).toEqual({ full: 2, part: 0.5 });
    expect(countAsPails(40, 20)).toEqual({ full: 2, part: 0 });
    expect(countAsPails(19, 20)).toEqual({ full: 0, part: 0.75 });
    expect(countAsPails(3, 20)).toEqual({ full: 0, part: 0 });
    expect(countAsPails(7, 0)).toBeNull();
  });

  it.effect("adds and changes inks, keeping the price on file for the supplier", () =>
    rolledBack(
      Effect.gen(function* () {
        const ink = yield* RpcTest.makeClient(InkRpcs);
        const supplierCode = yield* fixtures.supplier();
        const customerCode = yield* fixtures.customer();
        const colour = `ZZ Teal ${zz()}`;

        const added = yield* ink.upsertInk({
          colour,
          inkType: "customer",
          customerCode,
          supplierCode,
          price: 4.5,
          supplierRef: "ZZ-T1",
          jobQty: 10,
          orderQty: 20,
        });
        expect(added.partNo.startsWith("INK ZZ TEAL")).toBe(true);
        expect([added.inkType, added.customerCode, added.supplierCode]).toEqual([
          "customer",
          customerCode,
          supplierCode,
        ]);
        // A new ink is stocked in litres, bought in 20 litre pails.
        expect([added.price, added.priceUnitCode, added.supplierRef, added.unitCode]).toEqual([
          4.5,
          "LTR",
          "ZZ-T1",
          "LTR",
        ]);
        expect(added.pailSize).toBe(20);
        expect([added.jobQty, added.orderQty, added.physical, added.jobs]).toEqual([10, 20, 0, 0]);

        // Stocked in kilograms now, not in pails; the price on file moves with it, and can be
        // taken off.
        const changed = yield* ink.upsertInk({
          partId: added.partId,
          colour,
          inkType: "customer",
          unitCode: "KG",
          pailSize: 0,
          price: null,
        });
        expect([changed.unitCode, changed.pailSize, changed.price, changed.supplierCode]).toEqual([
          "KG",
          0,
          null,
          supplierCode,
        ]);
        // A pail size left out is kept.
        const kept = yield* ink.upsertInk({
          partId: added.partId,
          colour,
          inkType: "customer",
          pailSize: 15,
        });
        expect(
          (yield* ink.upsertInk({ partId: kept.partId, colour, inkType: "customer" })).pailSize,
        ).toBe(15);
        // An ink added in pounds is not bought in pails unless a pail size is given.
        const pounds = yield* ink.upsertInk({
          colour: `ZZ Pounds ${zz()}`,
          inkType: "stock",
          unitCode: "LB",
        });
        expect([pounds.unitCode, pounds.pailSize]).toEqual(["LB", 0]);

        // Stock ink has no customer; an unknown supplier and a price without costs are refused.
        expect(
          (yield* ink
            .upsertInk({ colour: `ZZ ${zz()}`, inkType: "stock", customerCode })
            .pipe(Effect.flip))._tag,
        ).toBe("ValidationFailed");
        expect(
          (yield* ink
            .upsertInk({ colour: `ZZ ${zz()}`, inkType: "stock", supplierCode: zz("S") })
            .pipe(Effect.flip))._tag,
        ).toBe("UnknownReference");
      }),
    ),
  );

  it.effect("links plate colours to inks, so a job knows its inks, and orders and books them", () =>
    rolledBack(
      Effect.gen(function* () {
        const ink = yield* RpcTest.makeClient(InkRpcs);
        const tooling = yield* RpcTest.makeClient(ToolingRpcs);
        const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
        const production = yield* RpcTest.makeClient(ProductionRpcs);
        const queues = yield* RpcTest.makeClient(QueueRpcs);
        const supplierCode = yield* fixtures.supplier();
        const teal = `ZZ Teal ${zz()}`;
        const plum = `ZZ Plum ${zz()}`;
        const plateNumber = zz("P");

        const before = yield* queues.workQueues({ asOf: businessDate() });
        const tealInk = yield* ink.upsertInk({
          colour: teal,
          inkType: "customer",
          supplierCode,
          price: 4.5,
          jobQty: 10,
          orderQty: 20,
        });
        const plate = yield* tooling.createTooling({
          kind: "plate",
          number: plateNumber,
          colours: [teal, plum],
        });

        // Teal linked, plum not yet.
        const linked = yield* ink.setPlateInks({
          toolingId: plate.id,
          links: [{ colour: teal, partId: tealInk.partId }],
        });
        expect(linked.colours.map((c) => [c.colour, c.partId])).toEqual([
          [teal, tealInk.partId],
          [plum, null],
        ]);
        expect((yield* ink.listPlateInks({ toolingId: plate.id })).colours[0]!.inkColour).toBe(
          teal,
        );
        // A colour the plate does not have is refused.
        expect(
          (yield* ink
            .setPlateInks({
              toolingId: plate.id,
              links: [{ colour: "ZZ Not on plate", partId: tealInk.partId }],
            })
            .pipe(Effect.flip))._tag,
        ).toBe("ValidationFailed");

        // A job for an item on the plate needs the teal, and there is none: Ink to order.
        const { woNo } = yield* printedJob(plateNumber.toLowerCase());
        const job = yield* ink.jobInks({ woNo });
        expect([job.plateNumber, job.plateFound, job.unlinkedColours]).toEqual([
          plateNumber,
          true,
          [plum],
        ]);
        expect(job.inks.map((i) => [i.colour, i.plateColour, i.state])).toEqual([
          [teal, teal, "to_order"],
        ]);
        const [board] = yield* queues.jobBoardStatus({ asOf: businessDate(), woNo });
        expect(board!.ink.map((i) => [i.colour, i.state])).toEqual([[teal, "to_order"]]);
        const listed = (yield* ink.listInks({})).find((i) => i.partId === tealInk.partId)!;
        expect([listed.jobs, listed.demand, listed.shortForJobs, listed.plates]).toEqual([
          1,
          10,
          true,
          [plateNumber],
        ]);
        const counted = yield* queues.workQueues({ asOf: businessDate() });
        expect(counted.inkToOrder! - before.inkToOrder!).toBe(1);

        // Ink to order: the job's 10 L, raised as one 20 L pail at the price on file.
        const proposal = (yield* ink.inkToOrder()).find((p) => p.supplierCode === supplierCode)!;
        expect(
          proposal.lines.map((l) => [l.partId, l.shortForJobs, l.quantity, l.pailSize]),
        ).toEqual([[tealInk.partId, true, 20, 20]]);
        expect(proposal.lines[0]!.jobs.map((j) => j.woNo)).toEqual([woNo]);
        const po = yield* ink.raiseInkOrder({
          supplierCode,
          lines: [{ partId: tealInk.partId, quantity: 20 }],
        });
        expect(po.type).toBe("sundry");
        expect(po.lines.map((l) => [l.partId, l.quantity, l.price, l.unitCode])).toEqual([
          [tealInk.partId, 20, 4.5, "LTR"],
        ]);
        // On order in litres: renaming the unit would make it 20 of something else.
        const renamed = yield* ink
          .upsertInk({ partId: tealInk.partId, colour: teal, inkType: "customer", unitCode: "KG" })
          .pipe(Effect.flip);
        expect(renamed).toMatchObject({
          _tag: "ValidationFailed",
          message: expect.stringContaining("is on order"),
        });
        // Something that is not an ink is not found as one.
        const box = yield* printedJob(zz("P"));
        const [boxPart] = yield* (yield* SqlClient.SqlClient)`
          SELECT part_id AS id FROM works_orders WHERE wo_no = ${box.woNo}
        `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
        expect(
          (yield* ink
            .raiseInkOrder({ supplierCode, lines: [{ partId: boxPart!.id, quantity: 1 }] })
            .pipe(Effect.flip))._tag,
        ).toBe("NotFound");

        // On order covers the job: it waits for the PO, and nothing is left to order.
        expect((yield* ink.jobInks({ woNo })).inks[0]!.state).toBe("on_order");
        expect(
          (yield* ink.inkToOrder()).find((p) => p.supplierCode === supplierCode),
        ).toBeUndefined();
        expect((yield* queues.workQueues({ asOf: businessDate() })).inkToOrder).toBe(
          before.inkToOrder,
        );

        // Received: in stock.
        yield* purchasing.receiveGoods({
          poNo: po.poNo,
          lines: [{ poLineId: po.lines[0]!.id, quantity: 20 }],
        });
        expect((yield* ink.jobInks({ woNo })).inks[0]!.state).toBe("in");

        // 6 L used on the job: off stock, and the job no longer needs it.
        yield* production.issueMaterial({ woNo, partId: tealInk.partId, quantity: 6 });
        const booked = (yield* ink.jobInks({ woNo })).inks[0]!;
        expect([booked.state, booked.bookedQty]).toEqual(["booked", 6]);
        const after = (yield* ink.listInks({})).find((i) => i.partId === tealInk.partId)!;
        expect([after.physical, after.jobs, after.usedLast90]).toEqual([14, 0, 6]);
        const [cleared] = yield* queues.jobBoardStatus({ asOf: businessDate(), woNo });
        expect(cleared!.ink).toEqual([]);
      }),
    ),
  );

  it.effect("puts stock ink below its minimum on Ink to order and the dashboard", () =>
    rolledBack(
      Effect.gen(function* () {
        const ink = yield* RpcTest.makeClient(InkRpcs);
        const queues = yield* RpcTest.makeClient(QueueRpcs);
        const supplierCode = yield* fixtures.supplier();
        const before = yield* queues.workQueues({ asOf: businessDate() });
        const black = yield* ink.upsertInk({
          colour: `ZZ Black ${zz()}`,
          inkType: "stock",
          supplierCode,
          unitCode: "LTR",
          minStock: 50,
          orderQty: 25,
        });
        expect(black.belowMin).toBe(true);
        expect(black.shortForJobs).toBe(false);
        const after = yield* queues.workQueues({ asOf: businessDate() });
        expect(after.inkBelowMinimum! - before.inkBelowMinimum!).toBe(1);
        const line = (yield* ink.inkToOrder())
          .find((p) => p.supplierCode === supplierCode)!
          .lines.find((l) => l.partId === black.partId)!;
        // 50 L back up to the minimum is three 20 L pails.
        expect([line.belowMin, line.quantity]).toEqual([true, 60]);
      }),
    ),
  );

  it.effect("counts ink on the shelf: on hand replaced, the order follows, history kept", () =>
    rolledBack(
      Effect.gen(function* () {
        const ink = yield* RpcTest.makeClient(InkRpcs);
        const stock = yield* RpcTest.makeClient(StockRpcs);
        const supplierCode = yield* fixtures.supplier();
        const black = yield* ink.upsertInk({
          colour: `ZZ Black ${zz()}`,
          inkType: "stock",
          supplierCode,
          price: 3,
          minStock: 30,
        });
        expect([black.physical, black.lastCountedAt, black.belowMin]).toEqual([0, null, true]);

        // Counted 40 L where RL One had none: on hand is 40, on a new pallet at the price on
        // file, and nothing is to order any more.
        const up = yield* ink.countInk({ partId: black.partId, quantity: 40, was: 0 });
        expect([up.physical, up.belowMin]).toEqual([40, false]);
        expect(up.lastCountedAt).not.toBeNull();
        const toOrder = (partId: number) =>
          ink
            .inkToOrder()
            .pipe(Effect.map((ps) => ps.flatMap((p) => p.lines).find((l) => l.partId === partId)));
        expect(yield* toOrder(black.partId)).toBeUndefined();

        // Counted again at 10 L: 30 L comes off, and the order proposes two pails back up to
        // the 30 L minimum, with on hand beside it.
        const down = yield* ink.countInk({
          partId: black.partId,
          quantity: 10,
          was: 40,
          note: "Pail found empty",
        });
        expect(down.physical).toBe(10);
        const line = (yield* toOrder(black.partId))!;
        expect([line.physical, line.free, line.quantity]).toEqual([10, 10, 20]);
        expect(line.lastCountedAt).not.toBeNull();

        // The stock history has both counts with the old and new amounts.
        const moves = yield* stock.listStockMovements({ partId: black.partId });
        expect(moves.map((m) => [m.type, m.quantityDelta, m.stockAfter, m.reference])).toEqual([
          ["adjustment", -30, 10, "Ink count"],
          ["adjustment", 40, 40, "Ink count"],
        ]);
        expect(moves[0]!.reasonText).toBe(
          "Ink count: was 40 LTR, counted 10 LTR. Pail found empty",
        );
        expect(moves[1]!.unitCost).toBe(3);

        // A count typed against an on hand that has since moved is refused.
        const stale = yield* ink
          .countInk({ partId: black.partId, quantity: 5, was: 40 })
          .pipe(Effect.flip);
        expect(stale._tag).toBe("InvalidState");
        // A count that finds what was there moves no stock, but is still the last count.
        const same = yield* ink.countInk({ partId: black.partId, quantity: 10, was: 10 });
        expect(same.physical).toBe(10);
        expect((yield* stock.listStockMovements({ partId: black.partId })).length).toBe(2);
        const sql = yield* SqlClient.SqlClient;
        const counts = yield* sql`
          SELECT old_qty::float8 AS old, new_qty::float8 AS new FROM ink_counts
          WHERE part_id = ${black.partId} ORDER BY id
        `.pipe(Effect.orDie);
        expect(counts).toEqual([
          { old: 0, new: 40 },
          { old: 40, new: 10 },
          { old: 10, new: 10 },
        ]);
        // Not an ink: not found.
        expect(
          (yield* ink.countInk({ partId: 2_000_000_000, quantity: 1, was: 0 }).pipe(Effect.flip))
            ._tag,
        ).toBe("NotFound");
      }),
    ),
  );

  it.effect("an ink with no supplier takes the one it is first ordered from", () =>
    rolledBack(
      Effect.gen(function* () {
        const ink = yield* RpcTest.makeClient(InkRpcs);
        const supplierCode = yield* fixtures.supplier();
        const red = yield* ink.upsertInk({
          colour: `ZZ Red ${zz()}`,
          inkType: "stock",
          minStock: 20,
        });
        const none = (yield* ink.inkToOrder()).find((p) => p.supplierCode === null)!;
        expect(none.lines.some((l) => l.partId === red.partId)).toBe(true);
        // Three pails where two were suggested: the PO has 60 L.
        const po = yield* ink.raiseInkOrder({
          supplierCode,
          lines: [{ partId: red.partId, quantity: 60 }],
        });
        expect(po.lines.map((l) => [l.quantity, l.unitCode])).toEqual([[60, "LTR"]]);
        const after = (yield* ink.listInks({})).find((i) => i.partId === red.partId)!;
        expect([after.supplierCode, after.onOrder, after.belowMin]).toEqual([
          supplierCode,
          60,
          false,
        ]);
      }),
    ),
  );
});
