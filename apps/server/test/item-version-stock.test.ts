import { expect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { SpecHandlers } from "../src/specs/handlers.ts";
import { fixtures, layer, refusedAs, rpc, sql, testLayer } from "./support.ts";

/** An item on its first version with 500 free in stock on two pallets and 100 held for a job. */
const stockedItem = Effect.gen(function* () {
  const customerCode = yield* fixtures.customer();
  const spec = yield* fixtures.spec(customerCode);
  const partId = yield* fixtures.finishedPart(spec.specVersionId, customerCode);
  const [job] = yield* sql<{ woNo: number }>`
    INSERT INTO works_orders (wo_no, part_id, quantity, due_on)
    VALUES (next_number('sales_order'), ${partId}, 100, current_date + 14)
    RETURNING wo_no AS "woNo"
  `;
  yield* sql`
    INSERT INTO pallets (part_id, quantity, unit_cost, pallet_type_code, works_order_no)
    VALUES (${partId}, 300, 0.5, NULL, NULL), (${partId}, 200, 0.75, NULL, NULL),
           (${partId}, 100, 0.5, NULL, ${job!.woNo})
  `;
  return { ...spec, partId };
}).pipe(Effect.orDie);

layer(testLayer(SpecHandlers))("an item's stock by version", (it) => {
  it("shows each version's stock and brings the free stock across on approval", function* () {
    const item = yield* stockedItem;
    const stock = (detail: { versions: ReadonlyArray<{ stock: number; freeStock: number }> }) =>
      detail.versions.map((v) => [v.stock, v.freeStock]);

    const first = yield* rpc.getSpec({ specNo: item.specNo });
    expect(first.versions).toMatchObject([{ partId: item.partId, stock: 600, freeStock: 500 }]);

    // A new version starts with none, and takes none while it can still be changed.
    const raised = yield* rpc.raiseSpecVersion({ specNo: item.specNo, versionReason: "ZZ lid" });
    expect(raised.versions).toMatchObject([
      { versionNo: 1, stock: 600, freeStock: 500 },
      { versionNo: 2, partId: null, stock: 0, freeStock: 0 },
    ]);
    yield* rpc
      .moveSpecVersionStock({ specNo: item.specNo, fromVersionNo: 1, toVersionNo: 2 })
      .pipe(refusedAs("InvalidState", "approve it before stock is moved to it"));
    yield* rpc
      .setSpecStatus({ specNo: item.specNo, status: "unapproved", transferStock: true })
      .pipe(refusedAs("ValidationFailed"));

    // Approving it with the tick moves the free pallets; the one held for a job stays.
    const approved = yield* rpc.setSpecStatus({
      specNo: item.specNo,
      status: "approved",
      transferStock: true,
    });
    expect(stock(approved)).toEqual([
      [100, 0],
      [500, 500],
    ]);
    const newPartId = approved.versions[1]!.partId!;
    const pallets = yield* sql`
        SELECT quantity::float8 AS quantity, unit_cost::float8 AS "unitCost",
               location_code AS "locationCode", reference, works_order_no AS "job"
        FROM pallets WHERE part_id = ${newPartId} AND quantity > 0 ORDER BY id
      `;
    expect(pallets).toEqual([
      {
        quantity: 300,
        unitCost: 0.5,
        locationCode: "WHSE",
        reference: `FROM ${item.specNo}`,
        job: null,
      },
      {
        quantity: 200,
        unitCost: 0.75,
        locationCode: "WHSE",
        reference: `FROM ${item.specNo}`,
        job: null,
      },
    ]);
    const history = yield* sql`
        SELECT p.part_no AS "partNo", m.type, m.quantity_delta::float8 AS delta, m.reference,
               m.stock_after::float8 AS after
        FROM stock_movements m JOIN parts p ON p.id = m.part_id
        WHERE m.part_id IN (${item.partId}, ${newPartId}) ORDER BY m.id
      `;
    expect(history).toEqual([
      {
        partNo: item.specNo,
        type: "transfer_out",
        delta: -300,
        reference: `TO ${item.specNo}.1`,
        after: 300,
      },
      {
        partNo: `${item.specNo}.1`,
        type: "transfer_in",
        delta: 300,
        reference: `FROM ${item.specNo}`,
        after: 300,
      },
      {
        partNo: item.specNo,
        type: "transfer_out",
        delta: -200,
        reference: `TO ${item.specNo}.1`,
        after: 100,
      },
      {
        partNo: `${item.specNo}.1`,
        type: "transfer_in",
        delta: 200,
        reference: `FROM ${item.specNo}`,
        after: 500,
      },
    ]);

    // Nothing free is left on the first version, and a version does not move to itself.
    yield* rpc
      .moveSpecVersionStock({ specNo: item.specNo, fromVersionNo: 1, toVersionNo: 2 })
      .pipe(refusedAs("ValidationFailed", "has no free stock to move"));
    yield* rpc
      .moveSpecVersionStock({ specNo: item.specNo, fromVersionNo: 2, toVersionNo: 2 })
      .pipe(refusedAs("ValidationFailed"));

    // It can go back: the first version is approved too.
    const back = yield* rpc.moveSpecVersionStock({
      specNo: item.specNo,
      fromVersionNo: 2,
      toVersionNo: 1,
    });
    expect([back.versionNo, stock(back)]).toEqual([
      1,
      [
        [600, 500],
        [0, 0],
      ],
    ]);
  });

  it("leaves stock where it is unless asked, and moves it later from the item", function* () {
    const item = yield* stockedItem;
    yield* rpc.raiseSpecVersion({ specNo: item.specNo, versionReason: "ZZ print" });
    const approved = yield* rpc.setSpecStatus({ specNo: item.specNo, status: "approved" });
    expect(approved.versions).toMatchObject([
      { stock: 600, freeStock: 500 },
      { partId: null, stock: 0 },
    ]);

    const moved = yield* rpc.moveSpecVersionStock({
      specNo: item.specNo,
      fromVersionNo: 1,
      toVersionNo: 2,
    });
    expect(moved.versions).toMatchObject([
      { stock: 100, freeStock: 0 },
      { stock: 500, freeStock: 500 },
    ]);
    yield* rpc
      .moveSpecVersionStock({ specNo: item.specNo, fromVersionNo: 3, toVersionNo: 2 })
      .pipe(refusedAs("NotFound"));
  });

  it("freezes a version that takes stock after only a sample of it was made", function* () {
    const item = yield* stockedItem;
    yield* rpc.raiseSpecVersion({ specNo: item.specNo, versionReason: "ZZ flap" });
    // The new version's part as a sample job leaves it: used by that job and nothing else.
    const sample = yield* rpc.createSpecSample({ specNo: item.specNo, quantity: 5 });
    yield* sql`
        WITH part AS (
          INSERT INTO parts (part_no, kind, description, spec_version_id, customer_code)
          SELECT item_number(s.item_no, v.version_no), 'finished', v.description, v.id,
                 s.customer_code
          FROM spec_versions v JOIN specs s ON s.id = v.spec_id
          WHERE s.item_no = ${item.specNo} AND v.version_no = 2
          RETURNING id
        )
        INSERT INTO works_orders (wo_no, part_id, quantity, due_on, spec_sample_id)
        SELECT next_number('sales_order'), part.id, 5, current_date + 7, ${sample.id} FROM part
      `;

    // Samples alone leave it open to change.
    yield* rpc.setSpecStatus({ specNo: item.specNo, status: "approved" });
    yield* rpc.setSpecStatus({ specNo: item.specNo, status: "unapproved" });

    // Once it holds the old version's stock it is in use, like a version with an order.
    const approved = yield* rpc.setSpecStatus({
      specNo: item.specNo,
      status: "approved",
      transferStock: true,
    });
    expect(approved.versions).toMatchObject([
      { stock: 100, freeStock: 0 },
      { stock: 500, freeStock: 500 },
    ]);
    yield* rpc
      .setSpecStatus({ specNo: item.specNo, status: "unapproved" })
      .pipe(refusedAs("InvalidState"));
  });

  it("moves no stock on an archived item", function* () {
    const item = yield* stockedItem;
    yield* rpc.raiseSpecVersion({ specNo: item.specNo, versionReason: "ZZ glue" });
    yield* rpc.setSpecStatus({ specNo: item.specNo, status: "approved" });
    yield* sql`UPDATE specs SET archived = true WHERE item_no = ${item.specNo}`;
    yield* rpc
      .moveSpecVersionStock({ specNo: item.specNo, fromVersionNo: 1, toVersionNo: 2 })
      .pipe(refusedAs("InvalidState", { message: "The item is archived" }));
  });
});
