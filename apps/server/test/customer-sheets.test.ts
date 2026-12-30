import { expect, layer } from "@effect/vitest";
import { CustomerSheetRpcs, type IsoDate } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { CustomerSheetHandlers } from "../src/stock/customerSheetHandlers.ts";
import { fixtures, testLayer } from "./support.ts";

/** An open job for an item with no board on it, and the item's version. */
const labourJob = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const customer = yield* fixtures.customer();
  const { specVersionId } = yield* fixtures.spec(customer);
  const partId = yield* fixtures.finishedPart(specVersionId, customer);
  const [job] = yield* sql<{ woNo: number }>`
    INSERT INTO works_orders (wo_no, part_id, quantity, due_on)
    VALUES (next_number('sales_order'), ${partId}, 500, current_date + 7)
    RETURNING wo_no AS "woNo"
  `.pipe(Effect.orDie);
  return { woNo: job!.woNo, specVersionId };
});

layer(testLayer(CustomerSheetHandlers))("customer sheets", (it) => {
  it.effect("receives a customer's own sheets against the job, not into stock", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const rpc = yield* RpcTest.makeClient(CustomerSheetRpcs);
      const { woNo } = yield* labourJob;
      const stock = () =>
        sql<{ n: number }>`
          SELECT (SELECT count(*) FROM material_issues WHERE wo_no = ${woNo})::int
               + (SELECT count(*) FROM pallets WHERE works_order_no = ${woNo})::int AS n
        `.pipe(
          Effect.orDie,
          Effect.map((rows) => rows[0]!.n),
        );

      yield* rpc.receiveCustomerSheets({ woNo, sheets: 300, reference: "ZZ slip 1" });
      const two = yield* rpc.receiveCustomerSheets({ woNo, sheets: 250 });
      expect([two.labourOnly, two.sheets, two.receipts.length]).toEqual([true, 550, 2]);
      expect(two.receipts[0]!.reference).toBe("ZZ slip 1");
      expect(yield* stock()).toBe(0);

      // One entered by mistake comes off the count.
      const one = yield* rpc.removeCustomerSheets({ id: two.receipts[1]!.id });
      expect([one.sheets, one.receipts.length]).toEqual([300, 1]);
      const again = yield* rpc.removeCustomerSheets({ id: two.receipts[1]!.id }).pipe(Effect.flip);
      expect(again._tag).toBe("NotFound");
    }),
  );

  it.effect("refuses a job on our board, a finished job and a date to come", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const rpc = yield* RpcTest.makeClient(CustomerSheetRpcs);
      const { woNo, specVersionId } = yield* labourJob;
      const refused = (receivedOn?: IsoDate) =>
        rpc.receiveCustomerSheets({ woNo, sheets: 10, ...(receivedOn ? { receivedOn } : {}) }).pipe(
          Effect.flip,
          Effect.map((e) => e._tag),
        );
      expect(yield* refused("2099-01-01" as IsoDate)).toBe("ValidationFailed");

      const { partId } = yield* fixtures.boardPart();
      yield* sql`
        UPDATE spec_versions SET stock_board_part_id = ${partId} WHERE id = ${specVersionId}
      `.pipe(Effect.orDie);
      expect(yield* refused()).toBe("InvalidState");
      yield* sql`
        UPDATE spec_versions SET stock_board_part_id = NULL WHERE id = ${specVersionId}
      `.pipe(Effect.orDie);
      yield* sql`UPDATE works_orders SET status = 'complete' WHERE wo_no = ${woNo}`.pipe(
        Effect.orDie,
      );
      expect(yield* refused()).toBe("InvalidState");
      expect((yield* rpc.jobCustomerSheets({ woNo })).sheets).toBe(0);
    }),
  );
});
