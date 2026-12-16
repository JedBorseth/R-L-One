import {
  ATTACHMENT_KIND_ACCESS,
  ATTACHMENT_MAX_BYTES,
  Attachment,
  type AttachmentFile,
  AttachmentKind,
  attachmentFileType,
  CurrentUser,
  canEditAttachments,
  canViewAttachments,
  Forbidden,
  NotFound,
  type UpdateAttachmentPayload,
  type UploadAttachmentPayload,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { actorId } from "../shared/Actor.ts";

const decodeAttachments = Schema.decodeUnknownEffect(Schema.Array(Attachment));
const decodeFiles = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ ...Attachment.fields, data: Schema.Uint8Array })),
);
const decodeKeys = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ value: Schema.Union([Schema.String, Schema.Int]) })),
);
const decodeKinds = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ kind: AttachmentKind })),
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
};

/** The kind of record a row belongs to, from whichever of its record columns is set. */
const KIND_SQL = `CASE
  WHEN a.customer_code IS NOT NULL THEN 'customer'
  WHEN a.quote_id IS NOT NULL THEN 'quote'
  WHEN a.spec_id IS NOT NULL THEN 'spec'
  WHEN a.order_no IS NOT NULL THEN 'salesOrder'
  WHEN a.wo_no IS NOT NULL THEN 'job'
  WHEN a.po_no IS NOT NULL THEN 'purchaseOrder'
  WHEN a.supplier_code IS NOT NULL THEN 'supplier'
  ELSE 'despatch' END`;

const COLUMNS = `
  a.id, ${KIND_SQL} AS kind,
  COALESCE(a.customer_code, q.quote_no::text, s.item_no, a.order_no::text, a.wo_no::text,
           a.po_no::text, a.supplier_code, a.despatch_no::text) AS key,
  a.file_name AS "fileName", a.content_type AS "contentType", a.size_bytes AS "sizeBytes",
  a.note, up.name AS "uploadedBy", a.uploaded_at AS "uploadedAt",
  ed.name AS "updatedBy", a.updated_at AS "updatedAt"`;

const FROM = `
  attachments a
  LEFT JOIN quotes q ON q.id = a.quote_id
  LEFT JOIN specs s ON s.id = a.spec_id
  LEFT JOIN auth_user up ON up.id = a.uploaded_by
  LEFT JOIN auth_user ed ON ed.id = a.updated_by`;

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
 * Files attached to records (docs/attachments.md). Every call checks the signed-in user holds
 * the record kind's permissions (`ATTACHMENT_KIND_ACCESS`), and fails with `Forbidden` if
 * not. Only `get` reads a file's content.
 */
export class AttachmentStore extends Context.Service<
  AttachmentStore,
  {
    readonly list: (
      kind: AttachmentKind,
      key: string,
    ) => Effect.Effect<ReadonlyArray<Attachment>, NotFound | Forbidden, CurrentUser>;
    readonly upload: (
      input: UploadAttachmentPayload,
    ) => Effect.Effect<Attachment, NotFound | ValidationFailed | Forbidden, CurrentUser>;
    readonly get: (id: number) => Effect.Effect<AttachmentFile, NotFound | Forbidden, CurrentUser>;
    readonly update: (
      input: UpdateAttachmentPayload,
    ) => Effect.Effect<Attachment, NotFound | ValidationFailed | Forbidden, CurrentUser>;
    readonly remove: (id: number) => Effect.Effect<void, NotFound | Forbidden, CurrentUser>;
  }
>()("rl-one/attachments/AttachmentStore") {
  static readonly layer = Layer.effect(
    AttachmentStore,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      /** Fails with `Forbidden`, naming the first permission missing, unless the user may. */
      const allowed = Effect.fn("AttachmentStore.allowed")(function* (
        kind: AttachmentKind,
        action: "view" | "edit",
      ) {
        const user = yield* CurrentUser;
        const can = (p: Parameters<typeof user.can>[0]) => user.can(p);
        const ok =
          action === "view" ? canViewAttachments(kind, can) : canEditAttachments(kind, can);
        if (ok) return;
        const access = ATTACHMENT_KIND_ACCESS[kind];
        const needed = action === "view" ? access.view : [...access.view, access.edit];
        return yield* new Forbidden({ permission: needed.find((p) => !can(p)) ?? access.edit });
      });

      /** The value the record's column holds for `key`, or `NotFound`. */
      const record = Effect.fn("AttachmentStore.record")(function* (
        kind: AttachmentKind,
        key: string,
      ) {
        const spec = RECORDS[kind];
        const notFound = new NotFound({ entity: ATTACHMENT_KIND_ACCESS[kind].label, key });
        const trimmed = key.trim();
        if (spec.numbered && !/^[1-9][0-9]{0,8}$/.test(trimmed)) return yield* notFound;
        const [row] = yield* sql
          .unsafe(spec.lookup, [spec.numbered ? Number(trimmed) : trimmed])
          .pipe(Effect.flatMap(decodeKeys), Effect.orDie);
        if (!row) return yield* notFound;
        return { column: spec.column, value: row.value };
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
          SELECT ${sql.literal(KIND_SQL)} AS kind FROM attachments a WHERE a.id = ${id}
        `.pipe(Effect.flatMap(decodeKinds), Effect.orDie);
        if (!row) return yield* new NotFound({ entity: "File", key: String(id) });
        yield* allowed(row.kind, action);
      });

      const list = Effect.fn("AttachmentStore.list")(function* (kind: AttachmentKind, key: string) {
        yield* allowed(kind, "view");
        const { column, value } = yield* record(kind, key);
        return yield* sql`
          SELECT ${sql.literal(COLUMNS)} FROM ${sql.literal(FROM)}
          WHERE ${sql.literal(`a.${column}`)} = ${value}
          ORDER BY a.uploaded_at DESC, a.id DESC
        `.pipe(Effect.flatMap(decodeAttachments), Effect.orDie);
      });

      const upload = Effect.fn("AttachmentStore.upload")(function* (
        input: UploadAttachmentPayload,
      ) {
        yield* allowed(input.kind, "edit");
        const fileName = cleanName(input.fileName);
        const type = attachmentFileType(fileName);
        if (fileName === "" || !type) {
          return yield* new ValidationFailed({
            message: `${fileName || "The file"} is not a kind of file RL One keeps: use a PDF, a picture, an office document, artwork (DXF, AI, EPS, SVG, ArtiosCAD) or a ZIP`,
          });
        }
        const size = input.data.byteLength;
        if (size === 0) return yield* new ValidationFailed({ message: "The file is empty" });
        if (size > ATTACHMENT_MAX_BYTES) {
          return yield* new ValidationFailed({
            message: `${fileName} is ${megabytes(size)}; a file can be at most ${megabytes(ATTACHMENT_MAX_BYTES)}`,
          });
        }
        if (!looksLike(type.contentType, input.data)) {
          return yield* new ValidationFailed({
            message: `${fileName} is not the kind of file its name says it is`,
          });
        }
        const { column, value } = yield* record(input.kind, input.key);
        const uploadedBy = yield* actorId;
        const [row] = yield* sql`
          INSERT INTO attachments ${sql.insert({
            [column]: value,
            file_name: fileName,
            content_type: type.contentType,
            size_bytes: size,
            content: input.data,
            note: input.note?.trim() ?? "",
            uploaded_by: uploadedBy,
          })}
          RETURNING id
        `.pipe(Effect.orDie);
        const [saved] = yield* read((row as { id: number }).id);
        return saved!;
      });

      const get = Effect.fn("AttachmentStore.get")(function* (id: number) {
        yield* authorise(id, "view");
        const [file] = yield* sql`
          SELECT ${sql.literal(COLUMNS)}, a.content AS data FROM ${sql.literal(FROM)}
          WHERE a.id = ${id}
        `.pipe(Effect.flatMap(decodeFiles), Effect.orDie);
        if (!file) return yield* new NotFound({ entity: "File", key: String(id) });
        return file;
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
        yield* sql`DELETE FROM attachments WHERE id = ${id}`.pipe(Effect.orDie);
      });

      return AttachmentStore.of({ list, upload, get, update, remove });
    }),
  );
}
