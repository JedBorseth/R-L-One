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
  NotFound,
  ORIGINAL_QUOTE_VIEW,
  type UpdateAttachmentPayload,
  type UploadAttachmentParams,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import {
  type FileBody,
  FileStorage,
  newStorageKey,
  purgeDueFiles,
  readAll,
  type StoredFile,
} from "../files/FileStorage.ts";
import { type CallerVia, nameActor } from "../history/session.ts";
import { actorId } from "../shared/Actor.ts";
import { copiedFromSql, copyFilesSql, drawingStatusSql } from "./drawingSql.ts";

const decodeAttachments = Schema.decodeUnknownEffect(Schema.Array(Attachment));
const decodeFiles = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      ...Attachment.fields,
      storageKey: Schema.NullOr(Schema.String),
      content: Schema.NullOr(Schema.Uint8Array),
    }),
  ),
);
const decodeKeys = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ value: Schema.Union([Schema.String, Schema.Int]) })),
);
const decodeCounts = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ count: Schema.Int })));
const decodeKinds = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ kind: AttachmentKind, originalQuote: Schema.Boolean })),
);
const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));
const decodeDrawingRows = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      kind: AttachmentKind,
      drawing: Schema.NullOr(Schema.String),
      poNo: Schema.NullOr(Schema.Int),
    }),
  ),
);
const decodeLineOwners = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ poNo: Schema.Int })),
);

/**
 * Where each kind of record is named in `attachments`, and how to find the record from the
 * key staff know it by. `lookup` returns the value stored in the column; its parameter is
 * the key (as a number for the numbered kinds).
 */
const RECORDS: {
  readonly [Kind in AttachmentKind]: {
    readonly column: string;
    readonly numbered: boolean;
    readonly lookup: string;
  };
} = {
  customer: {
    column: "customer_code",
    numbered: false,
    lookup: "SELECT code AS value FROM customers WHERE code = upper($1)",
  },
  quote: {
    column: "quote_id",
    numbered: true,
    lookup: "SELECT id AS value FROM quotes WHERE quote_no = $1",
  },
  spec: {
    column: "spec_id",
    numbered: false,
    lookup: "SELECT id AS value FROM specs WHERE item_no = upper($1)",
  },
  salesOrder: {
    column: "order_no",
    numbered: true,
    lookup: "SELECT order_no AS value FROM sales_orders WHERE order_no = $1",
  },
  job: {
    column: "wo_no",
    numbered: true,
    lookup: "SELECT wo_no AS value FROM works_orders WHERE wo_no = $1",
  },
  purchaseOrder: {
    column: "po_no",
    numbered: true,
    lookup: "SELECT po_no AS value FROM purchase_orders WHERE po_no = $1",
  },
  supplier: {
    column: "supplier_code",
    numbered: false,
    lookup: "SELECT code AS value FROM suppliers WHERE code = upper($1)",
  },
  despatch: {
    column: "despatch_no",
    numbered: true,
    lookup: "SELECT despatch_no AS value FROM despatch_notes WHERE despatch_no = $1",
  },
  tooling: {
    column: "tooling_id",
    numbered: true,
    lookup: "SELECT id AS value FROM tooling WHERE id = $1",
  },
  complaint: {
    column: "complaint_id",
    numbered: true,
    lookup: "SELECT id AS value FROM complaints WHERE id = $1",
  },
  supplierInvoice: {
    column: "purchase_invoice_id",
    numbered: true,
    lookup: "SELECT id AS value FROM purchase_invoices WHERE id = $1",
  },
  goodsReceipt: {
    column: "grn_no",
    numbered: true,
    lookup: "SELECT grn_no AS value FROM goods_receipts WHERE grn_no = $1",
  },
  supplierReturn: {
    column: "supplier_return_id",
    numbered: true,
    lookup: "SELECT id AS value FROM supplier_returns WHERE id = $1",
  },
  customerReturn: {
    column: "customer_return_id",
    numbered: true,
    lookup: "SELECT id AS value FROM customer_returns WHERE id = $1",
  },
  trip: {
    column: "trip_no",
    numbered: true,
    lookup: "SELECT trip_no AS value FROM trips WHERE trip_no = $1",
  },
  crmTask: {
    column: "crm_task_id",
    numbered: true,
    lookup: "SELECT id AS value FROM crm_tasks WHERE id = $1",
  },
  quoteRequest: {
    column: "quote_request_id",
    numbered: true,
    lookup: "SELECT id AS value FROM quote_requests WHERE id = $1",
  },
  designRequest: {
    column: "design_request_id",
    numbered: true,
    lookup: "SELECT id AS value FROM design_requests WHERE id = $1",
  },
  supplierRequest: {
    column: "supplier_request_no",
    numbered: true,
    lookup: "SELECT request_no AS value FROM supplier_requests WHERE request_no = $1",
  },
};

/** What `kind`'s `lookup` takes for `key`, or null when no record can have that key. */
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

/** The first bytes of the files a browser shows in place, so a renamed file is refused. */
const looksLike = (contentType: string, data: Uint8Array): boolean => {
  const starts = (...bytes: ReadonlyArray<number>) => bytes.every((b, i) => data[i] === b);
  switch (contentType) {
    case "application/pdf":
      return starts(0x25, 0x50, 0x44, 0x46); // %PDF
    case "image/jpeg":
      return starts(0xff, 0xd8, 0xff);
    case "image/png":
      return starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
    case "image/gif":
      return starts(0x47, 0x49, 0x46, 0x38); // GIF8
    case "image/webp":
      // RIFF....WEBP
      return (
        starts(0x52, 0x49, 0x46, 0x46) &&
        data[8] === 0x57 &&
        data[9] === 0x45 &&
        data[10] === 0x42 &&
        data[11] === 0x50
      );
    default:
      return true;
  }
};

/** A file name as stored: no folders, no control characters, no padding. */
const cleanName = (fileName: string) =>
  fileName
    .replace(/^.*[\\/]/, "")
    // biome-ignore lint/suspicious/noControlCharactersInRegex: stripping them is the point
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .trim();

const megabytes = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

/**
 * The largest file kept in its row, where there is no object storage (the demo seed): the
 * limit from before the bucket.
 */
const ROW_MAX_BYTES = 10 * 1024 * 1024;

/** How many of a file's first bytes `looksLike` reads. */
const SIGNATURE_BYTES = 12;

/** A new file: where it goes and what it is called, and its content (exactly `size` bytes). */
export interface AttachmentUpload extends UploadAttachmentParams {
  readonly size: number;
  readonly body: FileBody;
  /**
   * Where the bulk run of original quote files copied it from (`pnpm import:quote-files`);
   * never from a browser. Makes it an original quote file.
   */
  readonly sourcePath?: string;
  /**
   * Set for an upload over plain HTTP, which `Authentication` doesn't wrap: the file is saved
   * in the user's name for the record of changes, saying whether an AI sent it for them.
   */
  readonly via?: CallerVia;
}

/** A file to send to the browser: what it is, and its content. */
export interface OpenedAttachment {
  readonly file: Attachment;
  readonly content: StoredFile;
}

/** A file kept in its row, as a stream like one from storage. */
const fromRow = (content: Uint8Array): StoredFile => ({
  size: content.byteLength,
  body: new Blob([content as Uint8Array<ArrayBuffer>]).stream(),
});

/**
 * Files attached to records (docs/attachments.md). Every call checks the signed-in user holds
 * the record kind's permissions (`ATTACHMENT_KIND_ACCESS`), and fails with `Forbidden` if
 * not. Only `open` reads a file's content. The content goes to `FileStorage` (the R2
 * bucket); without one, as in the demo seed, it is kept in the row, up to 10 MB.
 */
export class AttachmentStore extends Context.Service<
  AttachmentStore,
  {
    readonly list: (
      kind: AttachmentKind,
      key: string,
    ) => Effect.Effect<ReadonlyArray<Attachment>, NotFound | Forbidden, CurrentUser>;
    /**
     * How many documents a record has: its files, and an item's linked documents. 0 when there
     * is no such record. The caller checks the user may see the kind's files.
     */
    readonly countDocuments: (
      kind: AttachmentKind,
      key: string,
      /** Count an item's original quote files: the user may see them. */
      originalQuotes?: boolean,
    ) => Effect.Effect<number>;
    readonly upload: (
      input: AttachmentUpload,
    ) => Effect.Effect<Attachment, NotFound | ValidationFailed | Forbidden, CurrentUser>;
    readonly open: (
      id: number,
    ) => Effect.Effect<OpenedAttachment, NotFound | Forbidden, CurrentUser>;
    readonly update: (
      input: UpdateAttachmentPayload,
    ) => Effect.Effect<Attachment, NotFound | ValidationFailed | Forbidden, CurrentUser>;
    readonly remove: (id: number) => Effect.Effect<void, NotFound | Forbidden, CurrentUser>;
    readonly copy: (input: {
      readonly kind: AttachmentKind;
      readonly key: string;
      readonly ids: ReadonlyArray<number>;
      readonly poLineId?: number | undefined;
    }) => Effect.Effect<
      ReadonlyArray<Attachment>,
      NotFound | ValidationFailed | Forbidden,
      CurrentUser
    >;
  }
>()("rl-one/attachments/AttachmentStore") {
  static readonly layer = Layer.effect(
    AttachmentStore,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      /**
       * Fails with `Forbidden`, naming the first permission missing, unless the user may. An
       * original quote file needs `ORIGINAL_QUOTE_VIEW` too, and `edit` to add one (the shop
       * floor's upload-only right never reaches them).
       */
      const allowed = Effect.fn("AttachmentStore.allowed")(function* (
        kind: AttachmentKind,
        action: "view" | "edit" | "upload",
        originalQuote = false,
      ) {
        const user = yield* CurrentUser;
        const can = (p: Parameters<typeof user.can>[0]) => user.can(p);
        const effective = originalQuote && action === "upload" ? "edit" : action;
        const ok =
          (effective === "view"
            ? canViewAttachments(kind, can)
            : effective === "upload"
              ? canUploadAttachments(kind, can)
              : canEditAttachments(kind, can)) &&
          (!originalQuote || canViewOriginalQuotes(can));
        if (ok) return;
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
        const spec = RECORDS[kind];
        const notFound = new NotFound({ entity: ATTACHMENT_KIND_ACCESS[kind].label, key });
        const param = lookupKey(kind, key);
        if (param === null) return yield* notFound;
        const [row] = yield* sql
          .unsafe(spec.lookup, [param])
          .pipe(Effect.flatMap(decodeKeys), Effect.orDie);
        if (!row) return yield* notFound;
        return { column: spec.column, value: row.value };
      });

      /** Refuses a drawing on a kind of record that keeps none. */
      const drawingAllowed = (kind: AttachmentKind) =>
        DRAWING_KINDS.includes(kind)
          ? Effect.void
          : Effect.fail(
              new ValidationFailed({
                message: `Files on a ${ATTACHMENT_KIND_ACCESS[kind].label} can't be marked as a CAD or artwork`,
              }),
            );

      /** Refuses a PO line that is not on the purchase order `poNo` the file is on. */
      const lineOnPo = Effect.fn("AttachmentStore.lineOnPo")(function* (
        kind: AttachmentKind,
        poNo: string | number | null,
        poLineId: number,
      ) {
        const refuse = new ValidationFailed({ message: "That line is not on this purchase order" });
        if (kind !== "purchaseOrder" || poNo === null) return yield* refuse;
        const [line] = yield* sql`
          SELECT po_no AS "poNo" FROM purchase_order_lines WHERE id = ${poLineId}
        `.pipe(Effect.flatMap(decodeLineOwners), Effect.orDie);
        if (!line || line.poNo !== Number(poNo)) return yield* refuse;
      });

      const read = (id: number) =>
        sql`SELECT ${sql.literal(COLUMNS)} FROM ${sql.literal(FROM)} WHERE a.id = ${id}`.pipe(
          Effect.flatMap(decodeAttachments),
          Effect.orDie,
        );

      /** The row's kind, after checking the user may `action` it. */
      const authorise = Effect.fn("AttachmentStore.authorise")(function* (
        id: number,
        action: "view" | "edit",
      ) {
        const [row] = yield* sql`
          SELECT ${sql.literal(KIND_SQL)} AS kind, a.original_quote AS "originalQuote"
          FROM attachments a WHERE a.id = ${id}
        `.pipe(Effect.flatMap(decodeKinds), Effect.orDie);
        if (!row) return yield* new NotFound({ entity: "File", key: String(id) });
        // Someone who may not see an original quote file is told it isn't there.
        const user = yield* CurrentUser;
        if (row.originalQuote && !canViewOriginalQuotes((p) => user.can(p))) {
          return yield* new NotFound({ entity: "File", key: String(id) });
        }
        yield* allowed(row.kind, action, row.originalQuote);
      });

      const list = Effect.fn("AttachmentStore.list")(function* (kind: AttachmentKind, key: string) {
        yield* allowed(kind, "view");
        const { column, value } = yield* record(kind, key);
        const user = yield* CurrentUser;
        const originals = canViewOriginalQuotes((p) => user.can(p));
        return yield* sql`
          SELECT ${sql.literal(COLUMNS)} FROM ${sql.literal(FROM)}
          WHERE ${sql.literal(`a.${column}`)} = ${value}
            AND ${originals ? sql`true` : sql`NOT a.original_quote`}
          ORDER BY a.uploaded_at DESC, a.id DESC
        `.pipe(Effect.flatMap(decodeAttachments), Effect.orDie);
      });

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
          .pipe(Effect.flatMap(decodeCounts), Effect.orDie);
        return row?.count ?? 0;
      });

      const upload = Effect.fn("AttachmentStore.upload")(function* (input: AttachmentUpload) {
        const originalQuote = input.originalQuote === "true" || input.sourcePath !== undefined;
        if (originalQuote && input.kind !== "spec" && input.kind !== "quote") {
          return yield* new ValidationFailed({
            message: "Only an item or a quote keeps original quote files",
          });
        }
        yield* allowed(input.kind, "upload", originalQuote);
        const storage = yield* Effect.serviceOption(FileStorage);
        const fileName = cleanName(input.fileName);
        const type = attachmentFileType(fileName);
        if (fileName === "" || !type) {
          return yield* new ValidationFailed({
            message: `${fileName || "The file"} is not a kind of file RL One keeps: use a PDF, a picture, an office document, artwork (DXF, AI, EPS, SVG, ArtiosCAD) or a ZIP`,
          });
        }
        const size = input.size;
        if (size === 0) return yield* new ValidationFailed({ message: "The file is empty" });
        const limit = storage._tag === "Some" ? ATTACHMENT_MAX_BYTES : ROW_MAX_BYTES;
        if (size > limit) {
          return yield* new ValidationFailed({
            message: `${fileName} is ${megabytes(size)}; a file can be at most ${megabytes(limit)}`,
          });
        }
        const { column, value } = yield* record(input.kind, input.key);
        const drawing = input.drawing ?? null;
        if (drawing !== null) yield* drawingAllowed(input.kind);
        if (drawing !== null && originalQuote) {
          return yield* new ValidationFailed({
            message: "An original quote file can't be marked as a CAD or artwork",
          });
        }
        const poLineId = input.poLineId === undefined ? null : Number(input.poLineId);
        if (poLineId !== null) yield* lineOnPo(input.kind, value, poLineId);
        const approvedBy = drawing !== null && input.approved === "1" ? yield* actorId : null;
        const notWhatItSays = new ValidationFailed({
          message: `${fileName} is not the kind of file its name says it is`,
        });

        // Where the content goes: a new object in storage, or the row itself.
        let stored: { readonly storage_key: string } | { readonly content: Uint8Array };
        if (storage._tag === "Some") {
          const key = newStorageKey("attachments");
          yield* storage.value.put(key, input.body, size);
          const start = yield* storage.value.head(key, SIGNATURE_BYTES);
          if (!looksLike(type.contentType, start)) {
            yield* storage.value.remove([key]);
            return yield* notWhatItSays;
          }
          stored = { storage_key: key };
        } else {
          const content =
            input.body instanceof Uint8Array
              ? input.body
              : yield* readAll({ size, body: input.body });
          if (content.byteLength !== size) {
            return yield* new ValidationFailed({ message: `${fileName} did not arrive whole` });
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
            approved_by: approvedBy,
            approved_at: approvedBy === null ? null : new Date(),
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
            storage._tag === "Some" && "storage_key" in stored
              ? storage.value.remove([stored.storage_key])
              : Effect.void,
          ),
        );
        const [saved] = yield* read((row as { id: number }).id);
        yield* purgeDueFiles(sql);
        return saved!;
      });

      const open = Effect.fn("AttachmentStore.open")(function* (id: number) {
        yield* authorise(id, "view");
        const [found] = yield* sql`
          SELECT ${sql.literal(COLUMNS)}, a.storage_key AS "storageKey", a.content
          FROM ${sql.literal(FROM)}
          WHERE a.id = ${id}
        `.pipe(Effect.flatMap(decodeFiles), Effect.orDie);
        const missing = new NotFound({ entity: "File", key: String(id) });
        if (!found) return yield* missing;
        const { storageKey, content, ...file } = found;
        if (content !== null) return { file, content: fromRow(content) };
        const storage = yield* Effect.serviceOption(FileStorage);
        if (storage._tag === "None" || storageKey === null) return yield* missing;
        const stored = yield* storage.value.get(storageKey);
        if (!stored) return yield* missing;
        return { file, content: stored };
      });

      const update = Effect.fn("AttachmentStore.update")(function* (
        input: UpdateAttachmentPayload,
      ) {
        yield* authorise(input.id, "edit");
        const [current] = yield* read(input.id);
        if (!current) return yield* new NotFound({ entity: "File", key: String(input.id) });
        const patch: Record<string, unknown> = {};
        if (input.fileName !== undefined) {
          const fileName = cleanName(input.fileName);
          const type = attachmentFileType(fileName);
          if (fileName === "" || type?.contentType !== current.contentType) {
            const ending = /\.[^.]+$/.exec(current.fileName)?.[0] ?? "";
            return yield* new ValidationFailed({
              message: `Keep the file's ending (${ending || current.contentType}) when renaming it`,
            });
          }
          patch.file_name = fileName;
        }
        if (input.note !== undefined) patch.note = input.note.trim();
        const [row] = yield* sql`
          SELECT ${sql.literal(KIND_SQL)} AS kind, a.drawing, a.po_no AS "poNo"
          FROM attachments a WHERE a.id = ${input.id}
        `.pipe(Effect.flatMap(decodeDrawingRows), Effect.orDie);
        const drawing = input.drawing === undefined ? (row?.drawing ?? null) : input.drawing;
        if (input.drawing !== undefined) {
          if (input.drawing !== null) yield* drawingAllowed(current.kind);
          if (input.drawing !== null && current.originalQuote) {
            return yield* new ValidationFailed({
              message: "An original quote file can't be marked as a CAD or artwork",
            });
          }
          patch.drawing = input.drawing;
          if (input.drawing === null) {
            patch.revision = "";
            patch.approved_at = null;
            patch.approved_by = null;
          }
        }
        if (input.revision !== undefined && drawing !== null)
          patch.revision = input.revision.trim();
        if (input.approved !== undefined) {
          if (drawing === null && input.approved) {
            return yield* new ValidationFailed({
              message: "Mark the file as a CAD or artwork before approving it",
            });
          }
          if (input.approved) {
            patch.approved_at = new Date();
            patch.approved_by = yield* actorId;
          } else {
            patch.approved_at = null;
            patch.approved_by = null;
          }
        }
        if (input.poLineId !== undefined) {
          if (input.poLineId !== null)
            yield* lineOnPo(current.kind, row?.poNo ?? null, input.poLineId);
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
          SELECT ${sql.literal(KIND_SQL)} AS kind, a.drawing, a.po_no AS "poNo"
          FROM attachments a WHERE a.id IN ${sql.in(ids)}
        `.pipe(Effect.flatMap(decodeDrawingRows), Effect.orDie);
        if (sources.length !== ids.length) {
          return yield* new NotFound({ entity: "File", key: ids.join(", ") });
        }
        for (const kind of new Set(sources.map((s) => s.kind))) yield* allowed(kind, "view");
        if (!DRAWING_KINDS.includes(input.kind) && sources.some((s) => s.drawing !== null)) {
          yield* drawingAllowed(input.kind);
        }
        const copied = yield* sql
          .unsafe(
            copyFilesSql(
              column,
              column.endsWith("_code") ? "text" : "int",
              "a.id IN (SELECT value::int FROM jsonb_array_elements_text($3::jsonb))",
            ),
            [value, input.poLineId ?? null, JSON.stringify(ids)],
          )
          .pipe(Effect.flatMap(decodeIds), Effect.orDie);
        const saved: Array<Attachment> = [];
        for (const { id } of copied) {
          const [file] = yield* read(id);
          if (file) saved.push(file);
        }
        return saved;
      });

      return AttachmentStore.of({ list, countDocuments, upload, open, update, remove, copy });
    }),
  );
}
