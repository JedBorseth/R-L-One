import { expect, layer } from "@effect/vitest";
import { SpecRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { SpecHandlers } from "../src/specs/handlers.ts";
import { fixtures, testLayer } from "./support.ts";

const client = RpcTest.makeClient(SpecRpcs);

/** An item on its first version with 500 free in stock on two pallets and 100 held for a job. */
const stockedItem = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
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
  it.effect("shows each version's stock and brings the free stock across on approval", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const sql = yield* SqlClient.SqlClient;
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
      const early = yield* rpc
        .moveSpecVersionStock({ specNo: item.specNo, fromVersionNo: 1, toVersionNo: 2 })
        .pipe(Effect.flip);
      expect(early).toMatchObject({ _tag: "InvalidState" });
      expect(early.message).toContain("approve it before stock is moved to it");
      const notApproving = yield* rpc
        .setSpecStatus({ specNo: item.specNo, status: "unapproved", transferStock: true })
        .pipe(Effect.flip);
      expect(notApproving._tag).toBe("ValidationFailed");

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

      // A version holding stock is in use: it cannot be reopened and changed.
      const reopen = yield* rpc
        .setSpecStatus({ specNo: item.specNo, status: "unapproved" })
        .pipe(Effect.flip);
      expect(reopen._tag).toBe("InvalidState");

      // Nothing free is left on the first version, and a version does not move to itself.
      const none = yield* rpc
        .moveSpecVersionStock({ specNo: item.specNo, fromVersionNo: 1, toVersionNo: 2 })
        .pipe(Effect.flip);
      expect(none).toMatchObject({ _tag: "ValidationFailed" });
      expect(none.message).toContain("has no free stock to move");
      const same = yield* rpc
        .moveSpecVersionStock({ specNo: item.specNo, fromVersionNo: 2, toVersionNo: 2 })
        .pipe(Effect.flip);
      expect(same._tag).toBe("ValidationFailed");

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
    }),
  );

  it.effect("leaves stock where it is unless asked, and moves it later from the item", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const item = yield* stockedItem;
      yield* rpc.raiseSpecVersion({ specNo: item.specNo, versionReason: "ZZ print" });
      const approved = yield* rpc.setSpecStatus({ specNo: item.specNo, status: "approved" });
      expect(approved.versions).toMatchObject([
        { stock: 600, freeStock: 500 },
        { partId: null, stock: 0 },
      ]);
      // No stock moved, so no part: the version has not been used and can still be reopened.
      yield* rpc.setSpecStatus({ specNo: item.specNo, status: "unapproved" });
      yield* rpc.setSpecStatus({ specNo: item.specNo, status: "approved" });

      const moved = yield* rpc.moveSpecVersionStock({
        specNo: item.specNo,
        fromVersionNo: 1,
        toVersionNo: 2,
      });
      expect(moved.versions).toMatchObject([
        { stock: 100, freeStock: 0 },
        { stock: 500, freeStock: 500 },
      ]);
      const missing = yield* rpc
        .moveSpecVersionStock({ specNo: item.specNo, fromVersionNo: 3, toVersionNo: 2 })
        .pipe(Effect.flip);
      expect(missing._tag).toBe("NotFound");
    }),
  );

  it.effect("freezes a version that takes stock after only a sample of it was made", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const sql = yield* SqlClient.SqlClient;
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
      const reopen = yield* rpc
        .setSpecStatus({ specNo: item.specNo, status: "unapproved" })
        .pipe(Effect.flip);
      expect(reopen._tag).toBe("InvalidState");
    }),
  );

  it.effect("moves no stock on an archived item", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const sql = yield* SqlClient.SqlClient;
      const item = yield* stockedItem;
      yield* rpc.raiseSpecVersion({ specNo: item.specNo, versionReason: "ZZ glue" });
      yield* rpc.setSpecStatus({ specNo: item.specNo, status: "approved" });
      yield* sql`UPDATE specs SET archived = true WHERE item_no = ${item.specNo}`;
      const refused = yield* rpc
        .moveSpecVersionStock({ specNo: item.specNo, fromVersionNo: 1, toVersionNo: 2 })
        .pipe(Effect.flip);
      expect(refused).toMatchObject({ _tag: "InvalidState", message: "The item is archived" });
    }),
  );
});
