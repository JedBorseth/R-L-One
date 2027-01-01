import {
  ATTACHMENT_KINDS,
  type AttachmentKind,
  ChangeAction,
  ChangeHistoryEntry,
  ChangeHistoryPage,
  canViewAttachments,
  canViewOriginalQuotes,
  dateText,
  FieldChange,
  HISTORY_AREA_TABLES,
  HISTORY_ROOT_TABLES,
  type HistoryKind,
  inchesText,
  type ListAreaHistoryInput,
  type ListRecordHistoryInput,
  type ReferenceCodeKind,
  type StaffUser,
  shownPriceEach,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import { hiddenAttributes } from "../reference/redact.ts";
import { seesContacts, withoutContacts } from "../shared/Contacts.ts";
import { mayRead, mayReadLabel } from "./fields.ts";
import { quoteInputsChange } from "./quoteInputs.ts";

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
  "designRequest",
  "supplierRequest",
  "priceIncrease",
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
  reason: Schema.NullOr(Schema.String),
});
const decodeRows = Schema.decodeUnknownEffect(Schema.Array(Row));

const isOmitted = (value: unknown): boolean =>
  typeof value === "object" && value !== null && !Array.isArray(value) && "omitted" in value;

/** Settings kept as one JSON value, written out for a reader rather than as JSON. */
const SETTINGS_FIELDS: ReadonlySet<string> = new Set([
  "attributes",
  "value",
  "body",
  "sheet",
  "dashboards",
  "notifications",
  "price_overrides",
]);

/** `{ priceEach: 2, sizes: { b: 1 } }` → "price each: 2; sizes: (b: 1)". */
const settingsText = (value: object): string =>
  Object.entries(value)
    .map(([key, v]) => {
      const text =
        typeof v !== "object" || v === null
          ? formatHistoryValue("", v)
          : Array.isArray(v)
            ? v.map((e) => settingText(e)).join(", ")
            : settingText(v);
      const name = key.replace(/([a-z])([A-Z])/g, "$1 $2").replaceAll("_", " ");
      return `${/^[A-Z]/.test(key) ? name : name.toLowerCase()}: ${text || "none"}`;
    })
    .join("; ");
const settingText = (value: unknown): string =>
  typeof value === "object" && value !== null
    ? `(${settingsText(value)})`
    : (formatHistoryValue("", value) ?? "none");

/** Where an order line's price came from (`PriceSource`), as its screen says it. */
const PRICE_SOURCES: Readonly<Record<string, string>> = {
  break: "price break",
  band: "price band",
  manual: "typed by hand",
};
/** A status or choice kept as a code: "on_stop" reads "on stop". */
const codeWords = (field: string, value: string): string =>
  field === "price_source"
    ? (PRICE_SOURCES[value] ?? value)
    : /^[a-z]+(_[a-z]+)+$/.test(value) && !TYPED_NAMES.has(field)
      ? value.replaceAll("_", " ")
      : value;
/** Text somebody typed or a file came with, which keeps its underscores. */
const TYPED_NAMES: ReadonlySet<string> = new Set(["file_name", "source_path", "body", "note"]);

/** A recorded value written out: inches for sixteenths, Yes/No, lists joined. */
export const formatHistoryValue = (field: string, value: unknown): string | null => {
  if (value === null || value === undefined) return null;
  if (isOmitted(value)) return "(large value)";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "number") {
    if (field.endsWith("_16ths")) return `${inchesText(value / 16)}"`;
    return String(field === "price_each" ? shownPriceEach(value, 1000) : value);
  }
  if (typeof value === "string") return value === "" ? null : codeWords(field, value);
  if (Array.isArray(value)) {
    const items = value.map((v) => formatHistoryValue(field, v)).filter((v) => v !== null);
    return items.length === 0 ? null : items.join(", ");
  }
  if (
    field === "pallet_groups" &&
    typeof value === "object" &&
    "pallets" in value &&
    "quantity" in value
  ) {
    return `${value.pallets} ${value.pallets === 1 ? "pallet" : "pallets"} of ${value.quantity}`;
  }
  // The wording is on the quote itself: which one it went with, as the quote says it.
  if (
    field === "sent_terms" &&
    typeof value === "object" &&
    "version" in value &&
    "versionDate" in value
  ) {
    const changed = "changed" in value && value.changed ? ", changed for this quote" : "";
    return `Version ${value.version} of Setup's terms (${dateText(String(value.versionDate))})${changed}`;
  }
  if (SETTINGS_FIELDS.has(field)) return settingsText(value) || null;
  return JSON.stringify(value);
};

/** A recorded value with phone numbers and emails taken out of its text, however deep. */
const maskContacts = (value: unknown): unknown => {
  if (typeof value === "string") return withoutContacts(value);
  if (Array.isArray(value)) return value.map(maskContacts);
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(Object.entries(value).map(([key, v]) => [key, maskContacts(v)]));
};

/** Entries on a page when the caller doesn't say. */
const PAGE = 50;

/** Columns holding a row's id: History shows the number or name staff know it by. */
const NAMED_IDS = [
  { field: /(^|_)part_id$/, table: "parts", name: "part_no" },
  { field: /(^|_)spec_id$/, table: "specs", name: "item_no" },
  { field: /^(material_id|grade_ids)$/, table: "materials", name: "grade" },
] as const;
/** Columns saying who did something: most hold a staff member's id, some a name as typed. */
const NAMES_STAFF = /_(by|user_id)$/;
const namedIds = (field: string) => NAMED_IDS.find((n) => n.field.test(field));

/** A row's name as its table keeps it: a quantity of "6000.00" is 6,000. */
const labelText = (label: unknown): unknown =>
  typeof label === "string" && /^\d+\.\d+$/.test(label)
    ? Number(label).toLocaleString("en-CA")
    : label;

/** A code's attributes without the ones `user` may not see on its Setup screen. */
const seenAttributes = (user: StaffUser, recordId: string, value: unknown): unknown => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return value;
  const hidden = hiddenAttributes(user, recordId.split("/")[0] as ReferenceCodeKind);
  return Object.fromEntries(Object.entries(value).filter(([key]) => !hidden.includes(key)));
};

/** A record and its child rows' history, from `change_history` (written by triggers). */
export class ChangeHistoryRepo extends Context.Service<
  ChangeHistoryRepo,
  {
    readonly list: (
      user: StaffUser,
      input: ListRecordHistoryInput,
    ) => Effect.Effect<ChangeHistoryPage>;
    readonly listArea: (
      user: StaffUser,
      input: ListAreaHistoryInput,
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

      /** A page of the entries `where` finds, as `user` may read them. */
      const read = Effect.fn("ChangeHistoryRepo.read")(function* (
        user: StaffUser,
        where: Statement.Fragment,
        input: { readonly before?: number; readonly limit?: number },
      ) {
        const limit = input.limit ?? PAGE;
        const rows = yield* sql`
          SELECT h.id::float8 AS id, h.at, h.action, h.table_name AS "table",
                 h.record_id AS "recordId", h.label, h.actor AS "actorId",
                 u.name AS "actorName", h.via_ai AS "viaAi", h.changes, t.label_column AS "labelColumn",
                 -- The reason typed on an order line's amendment, saved in the same transaction.
                 CASE WHEN h.table_name = 'sales_order_lines' AND h.action = 'update' THEN (
                   SELECT nullif(btrim(a.note), '') FROM sales_order_line_amendments a
                   WHERE a.sales_order_line_id = h.record_id::int AND a.amended_at = h.at
                   ORDER BY a.id DESC LIMIT 1) END AS reason
          FROM change_history h
          LEFT JOIN change_history_tables t ON t.table_name = h.table_name
          LEFT JOIN auth_user u ON u.id = h.actor
          WHERE ${where}
            ${input.before === undefined ? sql`` : sql`AND h.id < ${input.before}`}
          ORDER BY h.id DESC
          LIMIT ${limit + 1}
        `.pipe(Effect.flatMap(decodeRows), Effect.orDie);
        const page = rows.slice(0, limit);
        // Items are kept by id: show their numbers, so a switch reads "ZZ100 → ZZ100.1".
        const names = new Map<string, string>();
        for (const { field: pattern, table, name } of NAMED_IDS) {
          const ids = new Set<number>();
          for (const row of page) {
            for (const [field, values] of Object.entries(row.changes)) {
              if (!pattern.test(field)) continue;
              for (const value of values.flat()) if (typeof value === "number") ids.add(value);
            }
          }
          if (ids.size === 0) continue;
          const found = yield* sql<{ id: number; name: string | null }>`
            SELECT id, ${sql(name)} AS name FROM ${sql(table)} WHERE ${sql.in("id", [...ids])}
          `.pipe(Effect.orDie);
          for (const row of found) if (row.name) names.set(`${table}/${row.id}`, row.name);
        }
        // Who printed, sent or approved it is kept by id: show their name, as beside the entry.
        const staffIds = new Set<string>();
        for (const row of page) {
          for (const [field, values] of Object.entries(row.changes)) {
            if (!NAMES_STAFF.test(field)) continue;
            for (const value of values) if (typeof value === "string") staffIds.add(value);
          }
        }
        const staff = new Map<string, string>();
        if (staffIds.size > 0) {
          const found = yield* sql<{ id: string; name: string }>`
            SELECT id, name FROM auth_user WHERE ${sql.in("id", [...staffIds])}
          `.pipe(Effect.orDie);
          for (const row of found) staff.set(row.id, row.name);
        }
        const named = (field: string, raw: unknown): unknown => {
          const ids = namedIds(field);
          if (ids === undefined) return raw;
          if (Array.isArray(raw)) return raw.map((v) => named(field, v));
          return names.get(`${ids.table}/${raw}`) ?? raw;
        };
        // Notes and other text lose phone numbers and emails without `contacts.view`.
        const contacts = seesContacts(user);
        const value = (field: string, raw: unknown) =>
          (NAMES_STAFF.test(field) && typeof raw === "string" ? staff.get(raw) : undefined) ??
          formatHistoryValue(field, named(field, contacts ? raw : maskContacts(raw)));
        return new ChangeHistoryPage({
          entries: page.map(
            (row) =>
              new ChangeHistoryEntry({
                id: row.id,
                at: row.at,
                action: row.action,
                table: row.table,
                recordId: row.recordId,
                label: mayReadLabel(user, row.table, row.labelColumn)
                  ? formatHistoryValue(
                      row.labelColumn ?? "",
                      labelText(contacts ? row.label : maskContacts(row.label)),
                    )
                  : null,
                actorId: row.actorId,
                actorName: row.actorName,
                viaAi: row.viaAi,
                fields: Object.keys(row.changes)
                  .sort()
                  .map((field) => {
                    let [before, after] = row.changes[field]!;
                    let hidden = !mayRead(user, row.table, field);
                    if (row.table === "reference_codes" && field === "attributes") {
                      before = seenAttributes(user, row.recordId, before);
                      after = seenAttributes(user, row.recordId, after);
                      // Only what they may not see changed: say that something did.
                      hidden ||= JSON.stringify(before) === JSON.stringify(after);
                    }
                    if (row.table === "quotes" && !hidden) {
                      if (field === "inputs" && !isOmitted(before) && !isOmitted(after)) {
                        const seen = (v: unknown) => (contacts ? v : maskContacts(v));
                        const change = quoteInputsChange(seen(before), seen(after));
                        return new FieldChange({ field, hidden, ...change });
                      }
                      // The whole costing: what it came to is in the quantity breaks.
                      if (field === "results") {
                        return new FieldChange({
                          field,
                          hidden,
                          before: null,
                          after: after === null ? null : "worked out again",
                        });
                      }
                    }
                    return new FieldChange({
                      field,
                      before: hidden ? null : value(field, before),
                      after: hidden ? null : value(field, after),
                      hidden,
                    });
                  })
                  .concat(
                    row.reason === null
                      ? []
                      : new FieldChange({
                          field: "amendment_reason",
                          hidden: false,
                          before: null,
                          after: value("amendment_reason", row.reason),
                        }),
                  ),
              }),
          ),
          nextBefore: rows.length > limit ? page[page.length - 1]!.id : null,
        });
      });

      const list = Effect.fn("ChangeHistoryRepo.list")(function* (
        user: StaffUser,
        input: ListRecordHistoryInput,
      ) {
        const root = rootId(input.kind, input.key);
        if (root === null) return new ChangeHistoryPage({ entries: [], nextBefore: null });
        return yield* read(
          user,
          sql`h.root_table = ${HISTORY_ROOT_TABLES[input.kind]} AND h.root_id = ${root}
              ${seenFiles(user, input.kind)}`,
          input,
        );
      });

      const listArea = Effect.fn("ChangeHistoryRepo.listArea")(function* (
        user: StaffUser,
        input: ListAreaHistoryInput,
      ) {
        const { tables } = HISTORY_AREA_TABLES[input.area];
        // Each table's newest by its own index: "any of these tables" would read back through
        // every other change to find a screen that is seldom changed.
        const newest = sql`h.id IN (
          SELECT c.id FROM unnest(${tables}::text[]) AS t (name)
          CROSS JOIN LATERAL (
            SELECT id FROM change_history
            WHERE table_name = t.name
              ${input.before === undefined ? sql`` : sql`AND id < ${input.before}`}
            ORDER BY id DESC LIMIT ${(input.limit ?? PAGE) + 1}
          ) c
        )`;
        return yield* read(user, newest, input);
      });

      return { list, listArea };
    }),
  );
}
