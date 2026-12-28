import { expect, layer } from "@effect/vitest";
import { InkRpcs, type IsoDate, PurchasingRpcs, QueueRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { IMPORT_USER } from "../src/orderline-import/Run.ts";
import { PurchasingHandlers } from "../src/purchasing/handlers.ts";
import { QueueHandlers } from "../src/queues/handlers.ts";
import { InkHandlers } from "../src/stock/inkHandlers.ts";
import { asRoles, fixtures, testLayer, testUser, zz } from "./support.ts";

/**
 * The "To order" page (Trello card 117): a count on each tab, and one list of every PO raised
 * and not yet printed or sent, whatever it buys.
 */

const TestLive = testLayer(Layer.mergeAll(PurchasingHandlers, QueueHandlers, InkHandlers));

layer(TestLive)("to order", (it) => {
  it.effect("lists POs of every kind not sent, until each is printed or marked sent", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(PurchasingRpcs);
      const queues = yield* RpcTest.makeClient(QueueRpcs);
      const ink = yield* RpcTest.makeClient(InkRpcs);
      const sql = yield* SqlClient.SqlClient;
      const supplierCode = yield* fixtures.supplier();
      const { partId: board, materialId } = yield* fixtures.boardPart();
      yield* fixtures.supplies(supplierCode, materialId);

      const sheets = yield* client.createPurchaseOrder({
        type: "board",
        supplierCode,
        lines: [{ partId: board, quantity: 100, price: 100, dueOn: "2026-12-30" as IsoDate }],
      });
      const tape = yield* client.createPurchaseOrder({
        type: "sundry",
        supplierCode,
        lines: [{ description: "ZZ tape", quantity: 2 }],
      });
      const teal = yield* ink.upsertInk({ colour: `ZZ Teal ${zz()}`, inkType: "stock" });
      const inkPo = yield* client.createPurchaseOrder({
        type: "sundry",
        supplierCode,
        lines: [{ partId: teal.partId, quantity: 20 }],
      });
      const printed = yield* client.createPurchaseOrder({
        type: "sundry",
        supplierCode,
        lines: [{ description: "ZZ stretch wrap", quantity: 1 }],
      });
      yield* client.markPurchaseOrdersPrinted({ poNos: [printed.poNo] });
      // Brought over from the old system: sent from there, so never listed.
      const imported = yield* client.createPurchaseOrder({
        type: "sundry",
        supplierCode,
        lines: [{ description: "ZZ strapping", quantity: 1 }],
      });
      yield* sql`
        INSERT INTO auth_user (id, name, email, email_verified)
        VALUES (${IMPORT_USER.id}, ${IMPORT_USER.name}, ${IMPORT_USER.email}, false)
        ON CONFLICT (id) DO NOTHING
      `;
      yield* sql`
        UPDATE purchase_orders SET created_by = ${IMPORT_USER.id} WHERE po_no = ${imported.poNo}
      `;

      const mine = () =>
        queues
          .listPurchaseOrdersNotSent({})
          .pipe(Effect.map((rows) => rows.filter((row) => row.supplierCode === supplierCode)));
      const listed = yield* mine();
      expect(listed.map((row) => [row.poNo, row.kind, row.type])).toEqual([
        [sheets.poNo, "stock_sheets", "board"],
        [tape.poNo, "sundry", "sundry"],
        [inkPo.poNo, "ink", "sundry"],
      ]);
      expect(listed[0]).toMatchObject({
        lineCount: 1,
        earliestDueOn: "2026-12-30",
        createdByName: testUser.name,
      });
      const counts = yield* queues.toOrderCounts({});
      expect(counts.notSent).toBeGreaterThanOrEqual(3);

      // Marked as sent, or printed, it leaves the list.
      yield* client.recordPurchaseOrderSent({ poNo: tape.poNo, method: "email" });
      yield* client.markPurchaseOrdersPrinted({ poNos: [inkPo.poNo] });
      expect((yield* mine()).map((row) => row.poNo)).toEqual([sheets.poNo]);
    }),
  );

  it.effect("counts only the tabs a user could open before", () =>
    Effect.gen(function* () {
      const queues = yield* RpcTest.makeClient(QueueRpcs);
      const buyer = yield* queues.toOrderCounts({}).pipe(asRoles(["purchasing"]));
      for (const tab of [
        "board",
        "stockSheets",
        "rolls",
        "ink",
        "tooling",
        "emptyPallets",
        "notSent",
      ] as const) {
        expect(buyer[tab]).toEqual(expect.any(Number));
      }
      // The shop floor sees stock but not purchase orders or supplier prices.
      const floor = yield* queues.toOrderCounts({}).pipe(asRoles(["shopfloor"]));
      expect(floor).toMatchObject({ board: null, tooling: null, notSent: null });
      expect(floor.ink).toEqual(expect.any(Number));
      expect(floor.emptyPallets).toEqual(expect.any(Number));
      const refused = yield* queues
        .listPurchaseOrdersNotSent({})
        .pipe(asRoles(["shopfloor"]), Effect.flip);
      expect(refused._tag).toBe("Forbidden");
    }),
  );
});
