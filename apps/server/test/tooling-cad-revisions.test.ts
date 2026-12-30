import { expect, layer } from "@effect/vitest";
import { AttachmentRpcs, PurchasingRpcs, ToolingRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { AttachmentHandlers } from "../src/attachments/handlers.ts";
import { PurchasingHandlers } from "../src/purchasing/handlers.ts";
import { ToolingHandlers } from "../src/tooling/handlers.ts";
import { fixtures, testLayer, testUser, zz } from "./support.ts";

/**
 * Tooling POs carry the approved CAD from ordering to the die record (Trello card 114): each CAD
 * has a revision and one is current and approved; the item's CAD goes on the PO without
 * uploading it again; the send records which revision went; receiving checks the die against
 * it, keeps where it is shelved, and puts the PO's files on the die.
 */

const TestLive = testLayer(Layer.mergeAll(AttachmentHandlers, PurchasingHandlers, ToolingHandlers));

const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));

/** A CAD kept in its row on item `specId`, approved `approvedDaysAgo` days ago (or not). */
const itemCad = (specId: number, revision: string, approvedDaysAgo: number | null) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql`
      INSERT INTO attachments (spec_id, file_name, content_type, size_bytes, content, drawing,
                               revision, uploaded_by, uploaded_at, approved_at, approved_by)
      VALUES (${specId}, ${`ZZ die rev ${revision}.dxf`}, 'image/vnd.dxf', 4,
              ${new Uint8Array([48, 10, 69, 79])}, 'cad', ${revision}, ${testUser.id},
              now() - interval '30 days',
              ${approvedDaysAgo === null ? null : new Date(Date.now() - approvedDaysAgo * 86_400_000)},
              ${approvedDaysAgo === null ? null : testUser.id})
      RETURNING id
    `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
    return rows[0]!.id;
  });

layer(TestLive)("tooling CAD revisions", (it) => {
  it.effect(
    "the item's current CAD goes on the PO and the die; the send and the receipt record it",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const files = yield* RpcTest.makeClient(AttachmentRpcs);
        const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
        const tooling = yield* RpcTest.makeClient(ToolingRpcs);
        const supplier = yield* fixtures.supplier();
        const customer = yield* fixtures.customer();
        const spec = yield* fixtures.spec(customer);
        yield* sql`
          UPDATE spec_versions SET number_out_deckle = 2, number_out_chop = 3,
                 die_width_16ths = 640, die_length_16ths = 768
          WHERE spec_id = ${spec.specId}
        `.pipe(Effect.orDie);

        // Two revisions on the item: B, approved later, is current; A is old.
        const revA = yield* itemCad(spec.specId, "A", 10);
        const revB = yield* itemCad(spec.specId, "B", 2);
        const onItem = yield* files.listAttachments({ kind: "spec", key: spec.specNo });
        expect(onItem.find((f) => f.id === revA)).toMatchObject({ drawingStatus: "old" });
        expect(onItem.find((f) => f.id === revB)).toMatchObject({
          drawing: "cad",
          revision: "B",
          drawingStatus: "current",
          approvedBy: testUser.name,
        });

        // The die PO starts with what the item knows: number up and die size.
        const po = yield* purchasing.createPurchaseOrder({
          type: "tooling",
          supplierCode: supplier as never,
          lines: [{ quantity: 1, tooling: { kind: "die", specNos: [spec.specNo] } }],
        });
        const line = po.lines[0]!;
        expect(line.tooling).toMatchObject({
          numberUp: 6,
          width16ths: 640,
          length16ths: 768,
          drawing: null,
        });

        // The item's CAD goes on the PO for line 1 without uploading it again, once.
        const copied = yield* files.copyAttachments({
          kind: "purchaseOrder",
          key: String(po.poNo),
          ids: [revB],
          poLineId: line.id,
        });
        expect(copied).toEqual([
          expect.objectContaining({
            revision: "B",
            drawingStatus: "current",
            poLineId: line.id,
            copiedFrom: `item ${spec.specNo}`,
          }),
        ]);
        const again = yield* files.copyAttachments({
          kind: "purchaseOrder",
          key: String(po.poNo),
          ids: [revB],
          poLineId: line.id,
        });
        expect(again).toEqual([]);
        const withCad = yield* purchasing.getPurchaseOrder({ poNo: po.poNo });
        expect(withCad.lines[0]!.tooling?.drawing).toMatchObject({ revision: "B" });
        // The PO lines list, and one line by itself, read the drawing's approval date too.
        const [listed] = yield* purchasing.listPurchaseOrderLines({ poNo: po.poNo });
        const acknowledged = yield* purchasing.setPurchaseOrderLineAcknowledged({
          id: line.id,
          acknowledged: true,
        });
        for (const read of [listed!, acknowledged])
          expect(read.tooling?.drawing).toMatchObject({
            revision: "B",
            approvedAt: withCad.lines[0]!.tooling!.drawing!.approvedAt,
          });

        // An unapproved drawing waits; approving it makes it current and B old.
        const draft = copied[0]!;
        const unapproved = yield* files.updateAttachment({ id: draft.id, approved: false });
        expect(unapproved.drawingStatus).toBe("not_approved");
        expect(
          (yield* purchasing.getPurchaseOrder({ poNo: po.poNo })).lines[0]!.tooling?.drawing,
        ).toBeNull();
        const approved = yield* files.updateAttachment({ id: draft.id, approved: true });
        expect(approved).toMatchObject({ drawingStatus: "current", approvedBy: testUser.name });

        // The send keeps which revision went.
        const sent = yield* purchasing.recordPurchaseOrderSent({ poNo: po.poNo, method: "email" });
        expect(sent.sends.at(-1)?.files).toEqual([
          expect.objectContaining({ fileName: "ZZ die rev B.dxf", revision: "B", lineNo: 1 }),
        ]);

        // Received without a match: still in, shelved, numbered at the dock, flagged for repair.
        const number = zz("D");
        yield* purchasing.receiveGoods({
          poNo: po.poNo,
          lines: [
            {
              poLineId: line.id,
              quantity: 1,
              tooling: {
                number,
                location: "ZZ Shelf 7",
                matches: false,
                note: "Hand hole missing",
              },
            },
          ],
        });
        const [die] = yield* tooling.listTooling({ kind: "die", search: number });
        expect(die).toMatchObject({
          number,
          location: "ZZ Shelf 7",
          numberUp: 6,
          width16ths: 640,
          length16ths: 768,
          specNos: [spec.specNo],
        });
        expect(die!.repair?.note).toContain("Does not match the CAD");
        expect(die!.repair?.note).toContain("Hand hole missing");
        expect(die!.purchases[0]).toMatchObject({ matches: false, checkNote: "Hand hole missing" });
        const onDie = yield* files.listAttachments({ kind: "tooling", key: String(die!.id) });
        expect(onDie).toEqual([
          expect.objectContaining({
            revision: "B",
            drawingStatus: "current",
            copiedFrom: `PO ${po.poNo}`,
          }),
        ]);
      }),
  );

  it.effect("a die needs its shelf and the CAD check to be received", () =>
    Effect.gen(function* () {
      const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
      const supplier = yield* fixtures.supplier();
      const po = yield* purchasing.createPurchaseOrder({
        type: "tooling",
        supplierCode: supplier as never,
        lines: [{ quantity: 1, tooling: { kind: "die", number: zz("D") } }],
      });
      const poLineId = po.lines[0]!.id;
      const noShelf = yield* purchasing
        .receiveGoods({
          poNo: po.poNo,
          lines: [{ poLineId, quantity: 1, tooling: { matches: true } }],
        })
        .pipe(Effect.flip);
      expect(noShelf).toMatchObject({ _tag: "ValidationFailed" });
      const noCheck = yield* purchasing
        .receiveGoods({ poNo: po.poNo, lines: [{ poLineId, quantity: 1 }] })
        .pipe(Effect.flip);
      expect(noCheck).toMatchObject({ _tag: "ValidationFailed" });
    }),
  );
});
