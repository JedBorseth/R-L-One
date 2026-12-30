import {
  ATTACHMENT_KINDS,
  type AttachmentKind,
  ChangeAction,
  ChangeHistoryEntry,
  ChangeHistoryPage,
  canViewAttachments,
  canViewOriginalQuotes,
  FieldChange,
  HISTORY_ROOT_TABLES,
  type HistoryKind,
  inchesText,
  type ListRecordHistoryInput,
  type StaffUser,
  shownPriceEach,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { seesContacts, withoutContacts } from "../shared/Contacts.ts";
import { mayRead } from "./fields.ts";

/** Kinds whose pages name them by a number (their own, or their row's id). */
const NUMBERED: ReadonlySet<HistoryKind> = new Set([
  "quote",
  "salesOrder",
  "job",
  "purchaseOrder",
  "despatch",
  "invoice",
  "complaint",
  "supplierInvoice",
  "goodsReceipt",
  "supplierReturn",
  "customerReturn",
  "trip",
  "crmTask",
  "part",
  "tooling",
  "quoteRequest",
]);

const Row = Schema.Struct({
  id: Schema.Number,
  at: Schema.Date,
  action: ChangeAction,
  table: Schema.String,
  recordId: Schema.String,
  label: Schema.NullOr(Schema.String),
  labelColumn: Schema.NullOr(Schema.String),
  actorId: Schema.NullOr(Schema.String),
  actorName: Schema.NullOr(Schema.String),
  viaAi: Schema.Boolean,
  changes: Schema.Record(Schema.String, Schema.Tuple([Schema.Unknown, Schema.Unknown])),
});
const decodeRows = Schema.decodeUnknownEffect(Schema.Array(Row));

const isOmitted = (value: unknown): boolean =>
  typeof value === "object" && value !== null && !Array.isArray(value) && "omitted" in value;

/** A recorded value written out: inches for sixteenths, Yes/No, lists joined. */
export const formatHistoryValue = (field: string, value: unknown): string | null => {
  if (value === null || value === undefined) return null;
  if (isOmitted(value)) return "(large value)";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "number") {
    if (field.endsWith("_16ths")) return `${inchesText(value / 16)}"`;
    return String(field === "price_each" ? shownPriceEach(value, 1000) : value);
  }
  if (typeof value === "string") return value === "" ? null : value;
  if (Array.isArray(value)) {
    const items = value.map((v) => formatHistoryValue(field, v)).filter((v) => v !== null);
    return items.length === 0 ? null : items.join(", ");
  }
  return JSON.stringify(value);
};

/** A recorded value with phone numbers and emails taken out of its text, however deep. */
const maskContacts = (value: unknown): unknown => {
  if (typeof value === "string") return withoutContacts(value);
  if (Array.isArray(value)) return value.map(maskContacts);
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(Object.entries(value).map(([key, v]) => [key, maskContacts(v)]));
};

/** Columns holding a part's id: History shows its part number. */
const PART_FIELD = /(^|_)part_id$/;

/** A record and its child rows' history, from `change_history` (written by triggers). */
export class ChangeHistoryRepo extends Context.Service<
  ChangeHistoryRepo,
  {
    readonly list: (
      user: StaffUser,
      input: ListRecordHistoryInput,
    ) => Effect.Effect<ChangeHistoryPage>;
  }
>()("rl-one/ChangeHistoryRepo") {
  static readonly layer = Layer.effect(
    ChangeHistoryRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      /** The record's id as `change_history.root_id` holds it, or null if it can't be one. */
      const rootId = (kind: HistoryKind, key: string) => {
        if (NUMBERED.has(kind)) {
          if (!/^\d{1,9}$/.test(key)) return null;
          const no = Number(key);
          if (kind === "quote") return sql`(SELECT id::text FROM quotes WHERE quote_no = ${no})`;
          if (kind === "invoice")
            return sql`(SELECT id::text FROM invoices WHERE invoice_no = ${no})`;
          return sql`${String(no)}`;
        }
        if (kind === "spec")
          return sql`(SELECT id::text FROM specs WHERE item_no = ${key.toUpperCase()})`;
        return sql`${key.toUpperCase()}`;
      };

      /**
       * Leaves out the files a user doesn't see on the record's own Files panel: all of them on
       * some kinds, and otherwise an original quote file, which they are told isn't there. A
       * deleted file says it was one as it goes; one a script deleted doesn't say, so it is
       * left out too.
       */
      const seenFiles = (user: StaffUser, kind: HistoryKind) => {
        const can = (p: Parameters<typeof user.can>[0]) => user.can(p);
        const keepsFiles = (ATTACHMENT_KINDS as ReadonlyArray<string>).includes(kind);
        if (keepsFiles && !canViewAttachments(kind as AttachmentKind, can)) {
          return sql`AND h.table_name <> 'attachments'`;
        }
        if (canViewOriginalQuotes(can)) return sql``;
        return sql`AND NOT CASE WHEN h.table_name = 'attachments' THEN
            EXISTS (SELECT 1 FROM attachments a
                    WHERE a.id = h.record_id::int AND a.original_quote)
            OR EXISTS (SELECT 1 FROM change_history d
                       WHERE d.table_name = 'attachments' AND d.record_id = h.record_id
                         AND (d.changes ? 'original_quote'
                              OR (d.action = 'delete' AND d.changes = '{}')))
          ELSE false END`;
      };

      const list = Effect.fn("ChangeHistoryRepo.list")(function* (
        user: StaffUser,
        input: ListRecordHistoryInput,
      ) {
        const limit = input.limit ?? 50;
        const root = rootId(input.kind, input.key);
        if (root === null) return new ChangeHistoryPage({ entries: [], nextBefore: null });
        const rows = yield* sql`
          SELECT h.id::float8 AS id, h.at, h.action, h.table_name AS "table",
                 h.record_id AS "recordId", h.label, h.actor AS "actorId",
                 u.name AS "actorName", h.via_ai AS "viaAi", h.changes, t.label_column AS "labelColumn"
          FROM change_history h
          LEFT JOIN change_history_tables t ON t.table_name = h.table_name
          LEFT JOIN auth_user u ON u.id = h.actor
          WHERE h.root_table = ${HISTORY_ROOT_TABLES[input.kind]} AND h.root_id = ${root}
            ${seenFiles(user, input.kind)}
            ${input.before === undefined ? sql`` : sql`AND h.id < ${input.before}`}
          ORDER BY h.id DESC
          LIMIT ${limit + 1}
        `.pipe(Effect.flatMap(decodeRows), Effect.orDie);
        const page = rows.slice(0, limit);
        // Items are kept by part id: show their numbers, so a switch reads "ZZ100 → ZZ100.1".
        const partIds = new Set<number>();
        for (const row of page) {
          for (const [field, values] of Object.entries(row.changes)) {
            if (!PART_FIELD.test(field)) continue;
            for (const value of values) if (typeof value === "number") partIds.add(value);
          }
        }
        const partNos = new Map<number, string>();
        if (partIds.size > 0) {
          const parts = yield* sql<{ id: number; partNo: string }>`
            SELECT id, part_no AS "partNo" FROM parts WHERE ${sql.in("id", [...partIds])}
          `.pipe(Effect.orDie);
          for (const part of parts) partNos.set(part.id, part.partNo);
        }
        // Notes and other text lose phone numbers and emails without `contacts.view`.
        const contacts = seesContacts(user);
        const value = (field: string, raw: unknown) =>
          PART_FIELD.test(field) && typeof raw === "number"
            ? (partNos.get(raw) ?? String(raw))
            : formatHistoryValue(field, contacts ? raw : maskContacts(raw));
        return new ChangeHistoryPage({
          entries: page.map(
            (row) =>
              new ChangeHistoryEntry({
                id: row.id,
                at: row.at,
                action: row.action,
                table: row.table,
                recordId: row.recordId,
                label:
                  row.labelColumn !== null && mayRead(user, row.table, row.labelColumn)
                    ? formatHistoryValue(
                        row.labelColumn,
                        contacts ? row.label : maskContacts(row.label),
                      )
                    : null,
                actorId: row.actorId,
                actorName: row.actorName,
                viaAi: row.viaAi,
                fields: Object.keys(row.changes)
                  .sort()
                  .map((field) => {
                    const [before, after] = row.changes[field]!;
                    const hidden = !mayRead(user, row.table, field);
                    return new FieldChange({
                      field,
                      before: hidden ? null : value(field, before),
                      after: hidden ? null : value(field, after),
                      hidden,
                    });
                  }),
              }),
          ),
          nextBefore: rows.length > limit ? page[page.length - 1]!.id : null,
        });
      });

      return { list };
    }),
  );
}
