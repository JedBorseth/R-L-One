import { expect, layer } from "@effect/vitest";
import {
  ATTACHMENT_MAX_BYTES,
  AttachmentJson,
  AttachmentRpcs,
  AttachmentUploadErrorJson,
  attachmentUploadUrl,
  attachmentUrl,
  ChangeHistoryRpcs,
  type Role,
  STAFF_USER_HEADER,
  type StaffUser,
  staffUserWithRoles,
  type UploadAttachmentParams,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { AttachmentHandlers } from "../src/attachments/handlers.ts";
import { attachmentRoutes } from "../src/attachments/routes.ts";
import { FileStorage } from "../src/files/FileStorage.ts";
import { ChangeHistoryHandlers } from "../src/history/handlers.ts";
import { Sequences } from "../src/shared/index.ts";
import { asRoles, fixtures, testLayer, testUser } from "./support.ts";

/** Files on records (docs/attachments.md): upload, list, download, rename, note, delete. */

const TestLive = testLayer(Layer.mergeAll(AttachmentHandlers, ChangeHistoryHandlers));

const decodeAttachment = Schema.decodeUnknownSync(AttachmentJson);
const decodeError = Schema.decodeUnknownSync(AttachmentUploadErrorJson);

/** `testUser` holding only `roles`. */
const withRoles = (roles: ReadonlyArray<Role>) =>
  staffUserWithRoles({ id: testUser.id, email: testUser.email, name: testUser.name }, roles);

/** Sends `request` to the file routes as `user` (none: signed out), the way the website does. */
const send = (request: Request, user: StaffUser | null = testUser) =>
  Effect.gen(function* () {
    const headers = new Headers(request.headers);
    if (user) headers.set(STAFF_USER_HEADER, JSON.stringify(user));
    const signed = new Request(request, { headers });
    const response = yield* attachmentRoutes(
      HttpServerRequest.fromWeb(signed),
      new URL(signed.url),
    );
    return HttpServerResponse.toWeb(response);
  });

const site = "http://website.test";

/** Uploads `data` as the browser does, failing with the refusal like an RPC would. */
const upload = (
  params: UploadAttachmentParams & { readonly data: Uint8Array },
  user?: StaffUser | null,
  contentLength = params.data.byteLength,
) =>
  Effect.gen(function* () {
    const { data, ...rest } = params;
    const response = yield* send(
      new Request(`${site}${attachmentUploadUrl(rest)}`, {
        method: "POST",
        body: data,
        headers: { "content-length": String(contentLength) },
      }),
      user,
    );
    const body = yield* Effect.promise(() => response.json());
    if (response.status === 201) return decodeAttachment(body);
    expect(response.status).toBeGreaterThanOrEqual(400);
    return yield* Effect.fail(decodeError(body));
  });

/** Opens file `id`: its bytes and how they are sent; a refusal fails like an RPC would. */
const open = (id: number, user?: StaffUser | null, options?: { readonly download?: boolean }) =>
  Effect.gen(function* () {
    const response = yield* send(new Request(`${site}${attachmentUrl(id, options)}`), user);
    if (response.status !== 200) {
      return yield* Effect.fail(decodeError(yield* Effect.promise(() => response.json())));
    }
    const data = new Uint8Array(yield* Effect.promise(() => response.arrayBuffer()));
    return { data, headers: response.headers };
  });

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
      const first = yield* upload({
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
      const second = yield* upload({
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

      // A PDF opens in place, as itself; asked to, or any other type, it is downloaded.
      const file = yield* open(first.id);
      expect(Array.from(file.data)).toEqual(Array.from(pdf));
      expect(file.headers.get("content-type")).toBe("application/pdf");
      expect(file.headers.get("content-disposition")).toBe(
        `inline; filename="Customer PO.pdf"; filename*=UTF-8''Customer%20PO.pdf`,
      );
      expect(file.headers.get("x-content-type-options")).toBe("nosniff");
      const saved = yield* open(first.id, testUser, { download: true });
      expect(saved.headers.get("content-type")).toBe("application/octet-stream");
      expect(saved.headers.get("content-disposition")).toMatch(/^attachment; /);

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
      expect((yield* open(first.id).pipe(Effect.flip))._tag).toBe("NotFound");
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
        yield* upload({ ...record, fileName: `${record.kind}.dxf`, data: dxf });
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
        const uploaded = yield* upload({ ...record, fileName: "x.pdf", data: pdf }).pipe(
          Effect.flip,
        );
        expect(uploaded._tag).toBe("NotFound");
      }
    }),
  );

  it.effect("accepts only known kinds of file, not empty, not too big, and what they say", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(AttachmentRpcs);
      const key = yield* fixtures.customer();
      const refused = (fileName: string, data: Uint8Array, contentLength?: number) =>
        upload({ kind: "customer", key, fileName, data }, testUser, contentLength).pipe(
          Effect.flip,
          Effect.map((e) => e._tag),
        );
      expect(yield* refused("setup.exe", pdf)).toBe("ValidationFailed");
      expect(yield* refused("no-extension", pdf)).toBe("ValidationFailed");
      expect(yield* refused("empty.pdf", new Uint8Array())).toBe("ValidationFailed");
      // A picture or PDF shows in the browser, so it must really be one.
      expect(yield* refused("drawing.pdf", png)).toBe("ValidationFailed");
      expect(yield* refused("photo.jpg", pdf)).toBe("ValidationFailed");
      // Too big is refused from the length the browser announces, before anything is read.
      expect(yield* refused("big.pdf", pdf, ATTACHMENT_MAX_BYTES + 1)).toBe("ValidationFailed");
      expect(yield* client.listAttachments({ kind: "customer", key })).toEqual([]);

      // Artwork types a browser reports no type for are kept as named.
      const art = yield* upload({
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
      const onCustomer = yield* upload({
        kind: "customer",
        key: customerCode,
        fileName: "po.pdf",
        data: pdf,
      });
      const onSpec = yield* upload({
        kind: "spec",
        key: specNo,
        fileName: "artwork.pdf",
        data: pdf,
      });

      // The shop floor reads an item's artwork, but not a customer's paperwork.
      const floor = asRoles(["shopfloor"]);
      const floorUser = withRoles(["shopfloor"]);
      expect(yield* client.listAttachments({ kind: "spec", key: specNo }).pipe(floor)).toHaveLength(
        1,
      );
      const file = yield* open(onSpec.id, floorUser);
      expect(file.data.byteLength).toBe(pdf.byteLength);
      const refused = yield* client
        .listAttachments({ kind: "customer", key: customerCode })
        .pipe(floor, Effect.flip);
      expect(refused).toMatchObject({ _tag: "Forbidden", permission: "sales.view" });
      expect((yield* open(onCustomer.id, floorUser).pipe(Effect.flip))._tag).toBe("Forbidden");
      // ... and changes nothing.
      const noUpload = yield* upload(
        { kind: "spec", key: specNo, fileName: "x.pdf", data: pdf },
        floorUser,
      ).pipe(Effect.flip);
      expect(noUpload).toMatchObject({ _tag: "Forbidden", permission: "estimating.edit" });
      for (const call of [
        client.updateAttachment({ id: onSpec.id, note: "ZZ" }),
        client.deleteAttachment({ id: onSpec.id }),
      ]) {
        const error = yield* call.pipe(floor, Effect.flip);
        expect(error).toMatchObject({ _tag: "Forbidden", permission: "estimating.edit" });
      }

      // Signed out, nothing is sent or saved.
      expect((yield* open(onSpec.id, null).pipe(Effect.flip))._tag).toBe("Unauthorized");
      const signedOut = yield* upload(
        { kind: "spec", key: specNo, fileName: "x.pdf", data: pdf },
        null,
      ).pipe(Effect.flip);
      expect(signedOut._tag).toBe("Unauthorized");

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

  it.effect("keeps an item's original quote files from staff who don't see prices", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(AttachmentRpcs);
      const customerCode = yield* fixtures.customer();
      const { specNo } = yield* fixtures.spec(customerCode);
      yield* upload({ kind: "spec", key: specNo, fileName: "artwork.pdf", data: pdf });
      const quote = yield* upload({
        kind: "spec",
        key: specNo,
        fileName: "ZZ docket.xlsx",
        originalQuote: "true",
        data: dxf,
      });
      expect(quote).toMatchObject({ originalQuote: true, sourcePath: null });

      // Quoting sees both; the shop floor and planning see only the artwork, and can't open it.
      const estimating = asRoles(["estimating"]);
      const all = yield* client.listAttachments({ kind: "spec", key: specNo }).pipe(estimating);
      expect(all.map((f) => [f.fileName, f.originalQuote])).toEqual([
        ["ZZ docket.xlsx", true],
        ["artwork.pdf", false],
      ]);
      for (const role of ["shopfloor", "production"] as const) {
        const seen = yield* client
          .listAttachments({ kind: "spec", key: specNo })
          .pipe(asRoles([role]));
        expect(seen.map((f) => f.fileName)).toEqual(["artwork.pdf"]);
        expect((yield* open(quote.id, withRoles([role])).pipe(Effect.flip))._tag).toBe("NotFound");
        const rename = yield* client
          .updateAttachment({ id: quote.id, note: "ZZ" })
          .pipe(asRoles([role]), Effect.flip);
        expect(rename._tag).toBe("NotFound");
      }
      expect((yield* open(quote.id, withRoles(["estimating"]))).data).toEqual(dxf);

      // Adding one needs the same, and editing the item: the floor's upload right isn't enough.
      const floorAdds = yield* upload(
        { kind: "spec", key: specNo, fileName: "x.pdf", originalQuote: "true", data: pdf },
        withRoles(["shopfloor"]),
      ).pipe(Effect.flip);
      expect(floorAdds._tag).toBe("Forbidden");
      const salesAdds = yield* upload(
        { kind: "spec", key: specNo, fileName: "letter.pdf", originalQuote: "true", data: pdf },
        withRoles(["sales"]),
      );
      expect(salesAdds.originalQuote).toBe(true);

      // A quote keeps them too, hidden from the same people; nothing else does.
      const sql = yield* SqlClient.SqlClient;
      const quoteNo = yield* (yield* Sequences).next("quote");
      yield* sql`
        INSERT INTO quotes (quote_no, quote_type, customer_code)
        VALUES (${quoteNo}, 'custom', ${customerCode})
      `;
      const onQuote = yield* upload({
        kind: "quote",
        key: String(quoteNo),
        fileName: "ZZ letter.pdf",
        originalQuote: "true",
        data: pdf,
      });
      expect(onQuote.originalQuote).toBe(true);
      expect((yield* open(onQuote.id, withRoles(["shopfloor"])).pipe(Effect.flip))._tag).toBe(
        "NotFound",
      );
      const onCustomer = yield* upload({
        kind: "customer",
        key: customerCode,
        fileName: "x.pdf",
        originalQuote: "true",
        data: pdf,
      }).pipe(Effect.flip);
      expect(onCustomer._tag).toBe("ValidationFailed");
    }),
  );

  it.effect("records a file in its record's History, for those who see the file", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(AttachmentRpcs);
      const history = yield* RpcTest.makeClient(ChangeHistoryRpcs);
      const customerCode = yield* fixtures.customer();
      const { specNo } = yield* fixtures.spec(customerCode);
      const item = { kind: "spec", key: specNo } as const;
      const art = yield* upload({ ...item, fileName: "art.pdf", note: "ZZ rev A", data: pdf });
      yield* client.updateAttachment({ id: art.id, fileName: "art B.pdf", note: "" });
      yield* client.deleteAttachment({ id: art.id });
      const letter = yield* upload({
        ...item,
        fileName: "ZZ letter.pdf",
        originalQuote: "true",
        data: pdf,
      });
      yield* client.updateAttachment({ id: letter.id, note: "ZZ $2 each" });

      const files = (record: { kind: "spec" | "salesOrder"; key: string }, role: Role) =>
        history.listRecordHistory(record).pipe(
          asRoles([role]),
          Effect.map((page) => page.entries.filter((e) => e.table === "attachments")),
        );
      const seen = yield* files(item, "shopfloor");
      expect(seen.map((e) => [e.action, e.label, e.actorName])).toEqual([
        ["delete", "art B.pdf", testUser.name],
        ["update", "art B.pdf", testUser.name],
        ["insert", "art.pdf", testUser.name],
      ]);
      expect(seen[1]!.fields.map((f) => [f.field, f.before, f.after])).toEqual([
        ["file_name", "art.pdf", "art B.pdf"],
        ["note", "ZZ rev A", null],
      ]);
      expect(yield* files(item, "estimating")).toHaveLength(5);
      // Deleting an original quote file doesn't give it away either.
      yield* client.deleteAttachment({ id: letter.id });
      expect(yield* files(item, "shopfloor")).toHaveLength(3);
      expect((yield* files(item, "estimating"))[0]).toMatchObject({ label: "ZZ letter.pdf" });

      // The shop floor opens an order, but not its files.
      const order = { kind: "salesOrder", key: String(yield* salesOrder(customerCode)) } as const;
      yield* upload({ ...order, fileName: "ZZ PO.pdf", data: pdf });
      expect(yield* files(order, "sales")).toHaveLength(1);
      expect(yield* files(order, "shopfloor")).toEqual([]);
    }),
  );

  it.effect("keeps content in storage, and deletes it from there 30 days after the row", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(AttachmentRpcs);
      const sql = yield* SqlClient.SqlClient;
      const storage = yield* FileStorage;
      const key = yield* fixtures.customer();
      const file = yield* upload({ kind: "customer", key, fileName: "po.pdf", data: pdf });
      const [row] = yield* sql<{ storageKey: string | null; inRow: boolean }>`
        SELECT storage_key AS "storageKey", content IS NOT NULL AS "inRow"
        FROM attachments WHERE id = ${file.id}
      `;
      expect(row).toMatchObject({
        inRow: false,
        storageKey: expect.stringMatching(/^attachments\//),
      });
      const storageKey = row!.storageKey!;
      expect(yield* storage.get(storageKey)).toMatchObject({ size: pdf.byteLength });

      // Deleting the file queues its content; it stays in storage for now.
      yield* client.deleteAttachment({ id: file.id });
      const queued = yield* sql<{ days: number }>`
        SELECT round(extract(epoch FROM purge_after - now()) / 86400)::int AS days
        FROM file_purges WHERE storage_key = ${storageKey}
      `;
      expect(queued).toEqual([{ days: 30 }]);
      expect(yield* storage.get(storageKey)).toBeDefined();

      // Once due, the next upload or delete deletes it.
      yield* sql`
        UPDATE file_purges SET purge_after = now() - interval '1 minute'
        WHERE storage_key = ${storageKey}
      `;
      const next = yield* upload({ kind: "customer", key, fileName: "next.pdf", data: pdf });
      expect(yield* storage.get(storageKey)).toBeUndefined();
      expect(yield* sql`SELECT 1 FROM file_purges WHERE storage_key = ${storageKey}`).toHaveLength(
        0,
      );

      // A deleted record takes its files with it, and their content is queued too.
      const [nextRow] = yield* sql<{ storageKey: string }>`
        SELECT storage_key AS "storageKey" FROM attachments WHERE id = ${next.id}
      `;
      yield* sql`DELETE FROM attachments WHERE customer_code = ${key}`;
      expect(
        yield* sql`SELECT 1 FROM file_purges WHERE storage_key = ${nextRow!.storageKey}`,
      ).toHaveLength(1);
    }),
  );

  it.effect("still opens a file kept in its row, from before storage", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const key = yield* fixtures.customer();
      const [row] = yield* sql<{ id: number }>`
        INSERT INTO attachments (customer_code, file_name, content_type, size_bytes, content)
        VALUES (${key}, 'old.pdf', 'application/pdf', ${pdf.byteLength}, ${pdf})
        RETURNING id
      `;
      const file = yield* open(row!.id);
      expect(Array.from(file.data)).toEqual(Array.from(pdf));
      expect(file.headers.get("content-length")).toBe(String(pdf.byteLength));
    }),
  );
});
