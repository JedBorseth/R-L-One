import { expect, layer } from "@effect/vitest";
import { ATTACHMENT_MAX_BYTES, AttachmentRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { AttachmentHandlers } from "../src/attachments/handlers.ts";
import { Sequences } from "../src/shared/index.ts";
import { asRoles, fixtures, testLayer, testUser } from "./support.ts";

/** Files on records (docs/attachments.md): upload, list, download, rename, note, delete. */

const TestLive = testLayer(AttachmentHandlers);

const pdf = new TextEncoder().encode("%PDF-1.4 ZZ test drawing");
const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const dxf = new TextEncoder().encode("0\nSECTION\n2\nENTITIES\n0\nENDSEC\n0\nEOF\n");

/** A sales order for the customer; returns its number. */
const salesOrder = (customerCode: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const orderNo = yield* (yield* Sequences).next("sales_order");
    yield* sql`
      INSERT INTO sales_orders (order_no, customer_code, customer_po)
      VALUES (${orderNo}, ${customerCode}, 'PO-ZZ1')
    `.pipe(Effect.orDie);
    return orderNo;
  });

/** A purchase order to the supplier; returns its number. */
const purchaseOrder = (supplierCode: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const poNo = yield* (yield* Sequences).next("purchase");
    yield* sql`
      INSERT INTO purchase_orders (po_no, type, category, supplier_code)
      VALUES (${poNo}, 'sundry', 'sundries', ${supplierCode})
    `.pipe(Effect.orDie);
    return poNo;
  });

layer(TestLive)("attachments", (it) => {
  it.effect("uploads, lists, downloads, renames, notes and deletes a file on a customer", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(AttachmentRpcs);
      const code = yield* fixtures.customer();

      expect(yield* client.listAttachments({ kind: "customer", key: code })).toEqual([]);
      const first = yield* client.uploadAttachment({
        kind: "customer",
        // Keys are matched as staff type them, upper case or not.
        key: code.toLowerCase(),
        fileName: "C:\\Users\\zz\\Customer PO.pdf",
        note: "  Blanket PO  ",
        data: pdf,
      });
      expect(first).toMatchObject({
        kind: "customer",
        key: code,
        fileName: "Customer PO.pdf",
        contentType: "application/pdf",
        sizeBytes: pdf.byteLength,
        note: "Blanket PO",
        uploadedBy: testUser.name,
        updatedBy: null,
        updatedAt: null,
      });
      const second = yield* client.uploadAttachment({
        kind: "customer",
        key: code,
        fileName: "logo.PNG",
        data: png,
      });
      expect(second.contentType).toBe("image/png");

      // Newest first, without the content.
      const listed = yield* client.listAttachments({ kind: "customer", key: code });
      expect(listed.map((a) => a.id)).toEqual([second.id, first.id]);
      expect(listed[0]).not.toHaveProperty("data");

      const file = yield* client.getAttachment({ id: first.id });
      expect(Array.from(file.data)).toEqual(Array.from(pdf));
      expect(file.fileName).toBe("Customer PO.pdf");

      const renamed = yield* client.updateAttachment({
        id: first.id,
        fileName: "PO 4471.pdf",
        note: "Signed copy",
      });
      expect(renamed).toMatchObject({
        fileName: "PO 4471.pdf",
        note: "Signed copy",
        updatedBy: testUser.name,
      });
      expect(renamed.updatedAt).toBeInstanceOf(Date);
      // A rename keeps the file's type: a PDF can't become a picture.
      const wrongEnding = yield* client
        .updateAttachment({ id: first.id, fileName: "PO 4471.png" })
        .pipe(Effect.flip);
      expect(wrongEnding._tag).toBe("ValidationFailed");

      yield* client.deleteAttachment({ id: first.id });
      const left = yield* client.listAttachments({ kind: "customer", key: code });
      expect(left.map((a) => a.id)).toEqual([second.id]);
      expect((yield* client.getAttachment({ id: first.id }).pipe(Effect.flip))._tag).toBe(
        "NotFound",
      );
      expect((yield* client.deleteAttachment({ id: first.id }).pipe(Effect.flip))._tag).toBe(
        "NotFound",
      );
    }),
  );

  it.effect("keeps each record's files apart, on every kind of record", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(AttachmentRpcs);
      const customerCode = yield* fixtures.customer();
      const supplierCode = yield* fixtures.supplier();
      const { specNo } = yield* fixtures.spec(customerCode);
      const orderNo = yield* salesOrder(customerCode);
      const poNo = yield* purchaseOrder(supplierCode);
      const records = [
        { kind: "supplier", key: supplierCode },
        { kind: "spec", key: specNo },
        { kind: "salesOrder", key: String(orderNo) },
        { kind: "purchaseOrder", key: String(poNo) },
      ] as const;
      for (const record of records) {
        yield* client.uploadAttachment({ ...record, fileName: `${record.kind}.dxf`, data: dxf });
      }
      for (const record of records) {
        const files = yield* client.listAttachments(record);
        expect(files.map((f) => [f.kind, f.key, f.fileName, f.contentType])).toEqual([
          [record.kind, record.key, `${record.kind}.dxf`, "image/vnd.dxf"],
        ]);
      }
      // The customer's own files are not its orders' or items'.
      expect(yield* client.listAttachments({ kind: "customer", key: customerCode })).toEqual([]);
    }),
  );

  it.effect("refuses records that don't exist", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(AttachmentRpcs);
      for (const record of [
        { kind: "customer", key: "ZZNOSUCH" },
        { kind: "quote", key: "999999999" },
        { kind: "job", key: "999999999" },
        { kind: "despatch", key: "999999999" },
        { kind: "salesOrder", key: "not-a-number" },
      ] as const) {
        const listed = yield* client.listAttachments(record).pipe(Effect.flip);
        expect(listed._tag).toBe("NotFound");
        const uploaded = yield* client
          .uploadAttachment({ ...record, fileName: "x.pdf", data: pdf })
          .pipe(Effect.flip);
        expect(uploaded._tag).toBe("NotFound");
      }
    }),
  );

  it.effect("accepts only known kinds of file, not empty, not too big, and what they say", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(AttachmentRpcs);
      const key = yield* fixtures.customer();
      const upload = (fileName: string, data: Uint8Array) =>
        client.uploadAttachment({ kind: "customer", key, fileName, data }).pipe(
          Effect.flip,
          Effect.map((e) => e._tag),
        );
      expect(yield* upload("setup.exe", pdf)).toBe("ValidationFailed");
      expect(yield* upload("no-extension", pdf)).toBe("ValidationFailed");
      expect(yield* upload("empty.pdf", new Uint8Array())).toBe("ValidationFailed");
      // A picture or PDF shows in the browser, so it must really be one.
      expect(yield* upload("drawing.pdf", png)).toBe("ValidationFailed");
      expect(yield* upload("photo.jpg", pdf)).toBe("ValidationFailed");
      const big = new Uint8Array(ATTACHMENT_MAX_BYTES + 1);
      big.set(pdf);
      expect(yield* upload("big.pdf", big)).toBe("ValidationFailed");
      expect(yield* client.listAttachments({ kind: "customer", key })).toEqual([]);

      // Artwork types a browser reports no type for are kept as named.
      const art = yield* client.uploadAttachment({
        kind: "customer",
        key,
        fileName: "dieline.ARD",
        data: dxf,
      });
      expect(art.contentType).toBe("application/vnd.artioscad");
    }),
  );

  it.effect("checks the record kind's permissions", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(AttachmentRpcs);
      const customerCode = yield* fixtures.customer();
      const { specNo } = yield* fixtures.spec(customerCode);
      const onCustomer = yield* client.uploadAttachment({
        kind: "customer",
        key: customerCode,
        fileName: "po.pdf",
        data: pdf,
      });
      const onSpec = yield* client.uploadAttachment({
        kind: "spec",
        key: specNo,
        fileName: "artwork.pdf",
        data: pdf,
      });

      // The shop floor reads an item's artwork, but not a customer's paperwork.
      const floor = asRoles(["shopfloor"]);
      expect(yield* client.listAttachments({ kind: "spec", key: specNo }).pipe(floor)).toHaveLength(
        1,
      );
      const file = yield* client.getAttachment({ id: onSpec.id }).pipe(floor);
      expect(file.data.byteLength).toBe(pdf.byteLength);
      const refused = yield* client
        .listAttachments({ kind: "customer", key: customerCode })
        .pipe(floor, Effect.flip);
      expect(refused).toMatchObject({ _tag: "Forbidden", permission: "sales.view" });
      expect(
        (yield* client.getAttachment({ id: onCustomer.id }).pipe(floor, Effect.flip))._tag,
      ).toBe("Forbidden");
      // ... and changes nothing.
      for (const call of [
        client.uploadAttachment({ kind: "spec", key: specNo, fileName: "x.pdf", data: pdf }),
        client.updateAttachment({ id: onSpec.id, note: "ZZ" }),
        client.deleteAttachment({ id: onSpec.id }),
      ]) {
        const error = yield* call.pipe(floor, Effect.flip);
        expect(error).toMatchObject({ _tag: "Forbidden", permission: "estimating.edit" });
      }

      // Read-only staff see both and change neither.
      const readonly = asRoles(["readonly"]);
      expect(
        yield* client.listAttachments({ kind: "customer", key: customerCode }).pipe(readonly),
      ).toHaveLength(1);
      const noDelete = yield* client
        .deleteAttachment({ id: onCustomer.id })
        .pipe(readonly, Effect.flip);
      expect(noDelete).toMatchObject({ _tag: "Forbidden", permission: "sales.edit" });
      expect(yield* client.listAttachments({ kind: "customer", key: customerCode })).toHaveLength(
        1,
      );
    }),
  );
});
