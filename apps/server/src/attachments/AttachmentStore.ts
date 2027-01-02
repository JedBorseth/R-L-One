import {
  ATTACHMENT_KIND_ACCESS,
  ATTACHMENT_MAX_BYTES,
  Attachment,
  AttachmentKind,
  attachmentFileType,
  CurrentUser,
  canEditAttachments,
  canUploadAttachments,
  canViewAttachments,
  canViewOriginalQuotes,
  DRAWING_KINDS,
  Forbidden,
  ORIGINAL_QUOTE_VIEW,
  type Permission,
  type UpdateAttachmentPayload,
  type UploadAttachmentParams,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import {
  type FileBody,
  FileStorage,
  newStorageKey,
  purgeDueFiles,
  readAll,
  type StoredFile,
  storedFile,
} from "../files/FileStorage.ts";
import { looksLike, SIGNATURE_BYTES } from "../files/fileTypes.ts";
import { type CallerVia, nameActor } from "../history/session.ts";
import { actorId } from "../shared/Actor.ts";
import { checkedBy } from "../shared/atOnce.ts";
import { invalid, notFound } from "../shared/refusals.ts";
import { rowsAs, rowsOf } from "../shared/rows.ts";
import { oneOr } from "../shared/sqlParts.ts";
import { copiedFromSql, copyFilesSql, drawingStatusSql } from "./drawingSql.ts";

const readAttachments = rowsAs(Attachment);
const readFiles = rowsOf({
  ...Attachment.fields,
  storageKey: Schema.NullOr(Schema.String),
  content: Schema.NullOr(Schema.Uint8Array),
});
const readKeys = rowsOf({ value: Schema.Union([Schema.String, Schema.Int]) });
const readCounts = rowsOf({ count: Schema.Int });
const readKinds = rowsOf({ kind: AttachmentKind, originalQuote: Schema.Boolean });
const readIds = rowsOf({ id: Schema.Int });

const approval = (userId: string | null) => ({
  approved_by: userId,
  approved_at: userId === null ? null : new Date(),
});

/**
 * How a kind of record is named in `attachments`, and found by the key staff know it by: a number,
 * or `text` in capitals.
 */
const recordIn = (column: string, table: string, by = "id", { value = by, text = false } = {}) => ({
  column,
  numbered: !text,
  lookup: `SELECT ${value} AS value FROM ${table} WHERE ${by} = ${text ? "upper($1)" : "$1"}`,
});

const RECORDS: { readonly [Kind in AttachmentKind]: ReturnType<typeof recordIn> } = {
  customer: recordIn("customer_code", "customers", "code", { text: true }),
  quote: recordIn("quote_id", "quotes", "quote_no", { value: "id" }),
  spec: recordIn("spec_id", "specs", "item_no", { value: "id", text: true }),
  salesOrder: recordIn("order_no", "sales_orders", "order_no"),
  job: recordIn("wo_no", "works_orders", "wo_no"),
  purchaseOrder: recordIn("po_no", "purchase_orders", "po_no"),
  supplier: recordIn("supplier_code", "suppliers", "code", { text: true }),
  despatch: recordIn("despatch_no", "despatch_notes", "despatch_no"),
  tooling: recordIn("tooling_id", "tooling"),
  complaint: recordIn("complaint_id", "complaints"),
  supplierInvoice: recordIn("purchase_invoice_id", "purchase_invoices"),
  goodsReceipt: recordIn("grn_no", "goods_receipts", "grn_no"),
  supplierReturn: recordIn("supplier_return_id", "supplier_returns"),
  customerReturn: recordIn("customer_return_id", "customer_returns"),
  trip: recordIn("trip_no", "trips", "trip_no"),
  crmTask: recordIn("crm_task_id", "crm_tasks"),
  quoteRequest: recordIn("quote_request_id", "quote_requests"),
  designRequest: recordIn("design_request_id", "design_requests"),
  supplierRequest: recordIn("supplier_request_no", "supplier_requests", "request_no"),
};

const lookupKey = (kind: AttachmentKind, key: string): string | number | null => {
  const trimmed = key.trim();
  if (!RECORDS[kind].numbered) return trimmed;
  return /^[1-9][0-9]{0,8}$/.test(trimmed) ? Number(trimmed) : null;
};

/** The kind of record a row belongs to, from whichever of its record columns is set. */
const KIND_SQL = `CASE ${Object.entries(RECORDS)
  .map(([kind, { column }]) => `WHEN a.${column} IS NOT NULL THEN '${kind}'`)
  .join(" ")} END`;

/** The key its page names the record by: the column itself, but for a quote's id or an item's. */
const KEY_SQL = `COALESCE(q.quote_no::text, s.item_no, ${Object.values(RECORDS)
  .filter(({ column }) => column !== "quote_id" && column !== "spec_id")
  .map(({ column }) => `a.${column}::text`)
  .join(", ")})`;

const COLUMNS = `
  a.id, ${KIND_SQL} AS kind,
  ${KEY_SQL} AS key,
  a.file_name AS "fileName", a.content_type AS "contentType", a.size_bytes AS "sizeBytes",
  a.note, up.name AS "uploadedBy", a.uploaded_at AS "uploadedAt",
  ed.name AS "updatedBy", a.updated_at AS "updatedAt",
  a.drawing, a.revision, a.approved_at AS "approvedAt", ap.name AS "approvedBy",
  ${drawingStatusSql("a")} AS "drawingStatus", a.po_line_id AS "poLineId",
  ${copiedFromSql("a")} AS "copiedFrom",
  a.original_quote AS "originalQuote", a.source_path AS "sourcePath",
  EXISTS (SELECT 1 FROM floor_problems fp WHERE fp.wo_no = a.wo_no AND fp.attachment_id = a.id)
    AS "problemPhoto"`;

const FROM = `
  attachments a
  LEFT JOIN quotes q ON q.id = a.quote_id
  LEFT JOIN specs s ON s.id = a.spec_id
  LEFT JOIN auth_user up ON up.id = a.uploaded_by
  LEFT JOIN auth_user ed ON ed.id = a.updated_by
  LEFT JOIN auth_user ap ON ap.id = a.approved_by`;

const cleanName = (fileName: string) =>
  fileName
    .replace(/^.*[\\/]/, "")
    // biome-ignore lint/suspicious/noControlCharactersInRegex: stripping them is the point
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .trim();

const MAY = { view: canViewAttachments, edit: canEditAttachments, upload: canUploadAttachments };

const megabytes = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

/** The largest file kept in its row, where there is no object storage (the demo seed). */
const ROW_MAX_BYTES = 10 * 1024 * 1024;

export interface AttachmentUpload extends UploadAttachmentParams {
  readonly size: number;
  readonly body: FileBody;
  /** Where `pnpm import:quote-files` copied an original quote file from; never from a browser. */
  readonly sourcePath?: string;
  /**
   * For an upload over plain HTTP, which `Authentication` doesn't wrap: whether an AI sent the
   * file.
   */
  readonly via?: CallerVia;
}

export interface OpenedAttachment {
  readonly file: Attachment;
  readonly content: StoredFile;
}

/**
 * Files attached to records (docs/attachments.md). Every call checks the signed-in user holds the
 * record kind's permissions (`ATTACHMENT_KIND_ACCESS`).
 */
export class AttachmentStore extends Context.Service<AttachmentStore>()(
  "rl-one/attachments/AttachmentStore",
  {
    make: Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      /**
       * An original quote file needs `ORIGINAL_QUOTE_VIEW` too, and `edit` to add one: the shop
       * floor's upload-only right never reaches them.
       */
      const allowed = Effect.fn("AttachmentStore.allowed")(function* (
        kind: AttachmentKind,
        action: "view" | "edit" | "upload",
        originalQuote = false,
      ) {
        const user = yield* CurrentUser;
        const can = (p: Permission) => user.can(p);
        const effective = originalQuote && action === "upload" ? "edit" : action;
        if (MAY[effective](kind, can) && (!originalQuote || canViewOriginalQuotes(can))) return;
        const access = ATTACHMENT_KIND_ACCESS[kind];
        const needed = [
          ...(effective === "view" ? access.view : [...access.view, access.edit]),
          ...(originalQuote ? ORIGINAL_QUOTE_VIEW : []),
        ];
        return yield* new Forbidden({ permission: needed.find((p) => !can(p)) ?? access.edit });
      });

      /** The value the record's column holds for `key`, or `NotFound`. */
      const record = Effect.fn("AttachmentStore.record")(function* (
        kind: AttachmentKind,
        key: string,
      ) {
        const { column, lookup } = RECORDS[kind];
        const missing = notFound(ATTACHMENT_KIND_ACCESS[kind].label, key);
        const param = lookupKey(kind, key);
        if (param === null) return yield* missing;
        const { value } = yield* sql.unsafe(lookup, [param]).pipe(readKeys, oneOr(missing));
        return { column, value };
      });

      const drawingAllowed = Effect.fnUntraced(function* (
        kind: AttachmentKind,
        originalQuote = false,
      ) {
        if (!DRAWING_KINDS.includes(kind)) {
          return yield* invalid(
            `Files on a ${ATTACHMENT_KIND_ACCESS[kind].label} can't be marked as a CAD or artwork`,
          );
        }
        if (originalQuote) {
          return yield* invalid("An original quote file can't be marked as a CAD or artwork");
        }
      });

      /** Refuses a PO line that is not on the purchase order `poNo` the file is on. */
      const lineOnPo = Effect.fn("AttachmentStore.lineOnPo")(function* (
        kind: AttachmentKind,
        poNo: string | number,
        poLineId: number,
      ) {
        const refuse = invalid("That line is not on this purchase order");
        if (kind !== "purchaseOrder") return yield* refuse;
        const line = yield* sql`
          SELECT po_no AS "poNo" FROM purchase_order_lines WHERE id = ${poLineId}
        `.pipe(rowsOf({ poNo: Schema.Int }), oneOr(refuse));
        if (line.poNo !== Number(poNo)) return yield* refuse;
      });

      const seesOriginals = CurrentUser.useSync((user) =>
        canViewOriginalQuotes((p) => user.can(p)),
      );

      const read = (id: number) =>
        sql`SELECT ${sql.literal(COLUMNS)} FROM ${sql.literal(FROM)} WHERE a.id = ${id}`.pipe(
          readAttachments,
        );

      const authorise = Effect.fn("AttachmentStore.authorise")(function* (
        id: number,
        action: "view" | "edit",
      ) {
        const row = yield* sql`
          SELECT ${sql.literal(KIND_SQL)} AS kind, a.original_quote AS "originalQuote"
          FROM attachments a WHERE a.id = ${id}
        `.pipe(readKinds, oneOr(notFound("File", id)));
        // Someone who may not see an original quote file is told it isn't there.
        if (row.originalQuote && !(yield* seesOriginals)) return yield* notFound("File", id);
        yield* allowed(row.kind, action, row.originalQuote);
      });

      const list = Effect.fn("AttachmentStore.list")(function* (kind: AttachmentKind, key: string) {
        yield* allowed(kind, "view");
        const { column, lookup } = RECORDS[kind];
        return yield* sql
          .unsafe(
            `SELECT ${COLUMNS} FROM ${FROM}
             WHERE a.${column} = (SELECT r.value FROM (${lookup}) r)
               ${(yield* seesOriginals) ? "" : "AND NOT a.original_quote"}
             ORDER BY a.uploaded_at DESC, a.id DESC`,
            [lookupKey(kind, key)],
          )
          .pipe(readAttachments, checkedBy(record(kind, key)));
      });

      /**
       * A record's files, and an item's linked documents. The caller checks the user may see them.
       */
      const countDocuments = Effect.fn("AttachmentStore.countDocuments")(function* (
        kind: AttachmentKind,
        key: string,
        originalQuotes = false,
      ) {
        const { column, lookup } = RECORDS[kind];
        const param = lookupKey(kind, key);
        if (param === null) return 0;
        const linked =
          kind === "spec"
            ? "(SELECT count(*) FROM spec_documents d WHERE d.spec_id = r.value)"
            : "0";
        // One statement with the lookup: every record page reads this. No record, no row.
        const [row] = yield* sql
          .unsafe(
            `SELECT ((SELECT count(*) FROM attachments a WHERE a.${column} = r.value
                       ${originalQuotes ? "" : "AND NOT a.original_quote"})
                     + ${linked})::int AS count
             FROM (${lookup}) r`,
            [param],
          )
          .pipe(readCounts);
        return row?.count ?? 0;
      });

      const upload = Effect.fn("AttachmentStore.upload")(function* (input: AttachmentUpload) {
        const originalQuote = input.originalQuote === "true" || input.sourcePath !== undefined;
        if (originalQuote && input.kind !== "spec" && input.kind !== "quote") {
          return yield* invalid("Only an item or a quote keeps original quote files");
        }
        yield* allowed(input.kind, "upload", originalQuote);
        const storage = Option.getOrUndefined(yield* Effect.serviceOption(FileStorage));
        const fileName = cleanName(input.fileName);
        const type = attachmentFileType(fileName);
        if (fileName === "" || !type) {
          return yield* invalid(
            `${fileName || "The file"} is not a kind of file RL One keeps: use a PDF, a picture, an office document, artwork (DXF, AI, EPS, SVG, ArtiosCAD) or a ZIP`,
          );
        }
        const size = input.size;
        if (size === 0) return yield* invalid("The file is empty");
        const limit = storage ? ATTACHMENT_MAX_BYTES : ROW_MAX_BYTES;
        if (size > limit) {
          return yield* invalid(
            `${fileName} is ${megabytes(size)}; a file can be at most ${megabytes(limit)}`,
          );
        }
        const { column, value } = yield* record(input.kind, input.key);
        const drawing = input.drawing ?? null;
        if (drawing !== null) yield* drawingAllowed(input.kind, originalQuote);
        const poLineId = input.poLineId === undefined ? null : Number(input.poLineId);
        if (poLineId !== null) yield* lineOnPo(input.kind, value, poLineId);
        const approvedBy = drawing !== null && input.approved === "1" ? yield* actorId : null;
        const notWhatItSays = invalid(`${fileName} is not the kind of file its name says it is`);

        // Where the content goes: a new object in storage, or the row itself.
        let stored: { readonly storage_key: string } | { readonly content: Uint8Array };
        if (storage) {
          const key = newStorageKey("attachments");
          yield* storage.put(key, input.body, size);
          const start = yield* storage.head(key, SIGNATURE_BYTES);
          if (!looksLike(type.contentType, start)) {
            yield* storage.remove([key]);
            return yield* notWhatItSays;
          }
          stored = { storage_key: key };
        } else {
          const content =
            input.body instanceof Uint8Array
              ? input.body
              : yield* readAll({ size, body: input.body });
          if (content.byteLength !== size) {
            return yield* invalid(`${fileName} did not arrive whole`);
          }
          if (!looksLike(type.contentType, content)) return yield* notWhatItSays;
          stored = { content };
        }

        const uploadedBy = yield* actorId;
        const insert = sql`
          INSERT INTO attachments ${sql.insert({
            [column]: value,
            file_name: fileName,
            content_type: type.contentType,
            size_bytes: size,
            ...stored,
            note: input.note?.trim() ?? "",
            uploaded_by: uploadedBy,
            drawing,
            revision: drawing === null ? "" : (input.revision?.trim() ?? ""),
            ...approval(approvedBy),
            po_line_id: poLineId,
            original_quote: originalQuote,
            source_path: input.sourcePath ?? null,
          })}
          RETURNING id
        `;
        const user = yield* CurrentUser;
        // Only the row's own transaction: the file has already gone to storage.
        const [row] = yield* (
          input.via === undefined
            ? insert
            : nameActor(sql, user, input.via).pipe(Effect.andThen(insert), sql.withTransaction)
        ).pipe(
          Effect.orDie,
          // A file nothing names is deleted at once.
          Effect.onError(() =>
            storage && "storage_key" in stored ? storage.remove([stored.storage_key]) : Effect.void,
          ),
        );
        const [saved] = yield* read((row as { id: number }).id);
        yield* purgeDueFiles(sql);
        return saved!;
      });

      const open = Effect.fn("AttachmentStore.open")(function* (id: number) {
        yield* authorise(id, "view");
        const missing = notFound("File", id);
        const found = yield* sql`
          SELECT ${sql.literal(COLUMNS)}, a.storage_key AS "storageKey", a.content
          FROM ${sql.literal(FROM)}
          WHERE a.id = ${id}
        `.pipe(readFiles, oneOr(missing));
        const { storageKey, content, ...file } = found;
        if (content !== null) return { file, content: storedFile(content) };
        const storage = Option.getOrUndefined(yield* Effect.serviceOption(FileStorage));
        if (!storage || storageKey === null) return yield* missing;
        const stored = yield* storage.get(storageKey);
        if (!stored) return yield* missing;
        return { file, content: stored };
      });

      const update = Effect.fn("AttachmentStore.update")(function* (
        input: UpdateAttachmentPayload,
      ) {
        yield* authorise(input.id, "edit");
        const current = yield* read(input.id).pipe(oneOr(notFound("File", input.id)));
        const patch: Record<string, unknown> = {};
        if (input.fileName !== undefined) {
          const fileName = cleanName(input.fileName);
          const type = attachmentFileType(fileName);
          if (fileName === "" || type?.contentType !== current.contentType) {
            const ending = /\.[^.]+$/.exec(current.fileName)?.[0] ?? "";
            return yield* invalid(
              `Keep the file's ending (${ending || current.contentType}) when renaming it`,
            );
          }
          patch.file_name = fileName;
        }
        if (input.note !== undefined) patch.note = input.note.trim();
        const { drawing = current.drawing } = input;
        if (input.drawing !== undefined) {
          patch.drawing = input.drawing;
          if (input.drawing === null) Object.assign(patch, { revision: "", ...approval(null) });
          else yield* drawingAllowed(current.kind, current.originalQuote);
        }
        if (input.revision !== undefined && drawing !== null)
          patch.revision = input.revision.trim();
        if (input.approved !== undefined) {
          if (drawing === null && input.approved) {
            return yield* invalid("Mark the file as a CAD or artwork before approving it");
          }
          Object.assign(patch, approval(input.approved ? yield* actorId : null));
        }
        if (input.poLineId !== undefined) {
          // The file is on one record, so a PO's file is keyed by its PO number.
          if (input.poLineId !== null) yield* lineOnPo(current.kind, current.key, input.poLineId);
          patch.po_line_id = input.poLineId;
        }
        if (Object.keys(patch).length > 0) {
          const updatedBy = yield* actorId;
          yield* sql`
            UPDATE attachments
            SET ${sql.update({ ...patch, updated_by: updatedBy })}, updated_at = now()
            WHERE id = ${input.id}
          `.pipe(Effect.orDie);
        }
        const [saved] = yield* read(input.id);
        return saved!;
      });

      const remove = Effect.fn("AttachmentStore.remove")(function* (id: number) {
        yield* authorise(id, "edit");
        // The trigger queues its content to be deleted from storage in 30 days.
        yield* sql`DELETE FROM attachments WHERE id = ${id}`.pipe(Effect.orDie);
        yield* purgeDueFiles(sql);
      });

      const copy = Effect.fn("AttachmentStore.copy")(function* (input: {
        readonly kind: AttachmentKind;
        readonly key: string;
        readonly ids: ReadonlyArray<number>;
        readonly poLineId?: number | undefined;
      }) {
        yield* allowed(input.kind, "edit");
        const { column, value } = yield* record(input.kind, input.key);
        if (input.poLineId !== undefined) yield* lineOnPo(input.kind, value, input.poLineId);
        const ids = [...new Set(input.ids)];
        // Every file copied must be one the user may see.
        const sources = yield* sql`
          SELECT ${sql.literal(KIND_SQL)} AS kind, a.drawing
          FROM attachments a WHERE a.id IN ${sql.in(ids)}
        `.pipe(rowsOf({ kind: AttachmentKind, drawing: Schema.NullOr(Schema.String) }));
        if (sources.length !== ids.length) return yield* notFound("File", ids.join(", "));
        for (const kind of new Set(sources.map((s) => s.kind))) yield* allowed(kind, "view");
        if (sources.some((s) => s.drawing !== null)) yield* drawingAllowed(input.kind);
        const copied = yield* sql
          .unsafe(
            copyFilesSql(
              column,
              column.endsWith("_code") ? "text" : "int",
              "a.id IN (SELECT value::int FROM jsonb_array_elements_text($3::jsonb))",
            ),
            [value, input.poLineId ?? null, JSON.stringify(ids)],
          )
          .pipe(readIds);
        return (yield* Effect.forEach(copied, ({ id }) => read(id))).flat();
      });

      return { list, countDocuments, upload, open, update, remove, copy };
    }),
  },
) {
  static readonly layer = Layer.effect(AttachmentStore, AttachmentStore.make);
}
