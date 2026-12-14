import {
  type ApprovalStatus,
  type CreateQuoteInput,
  CurrentUser,
  InvalidState,
  NotFound,
  Quote,
  type QuoteFilter,
  type QuoteNoteBlock,
  type QuoteStatus,
  QuoteSummary,
  type QuoteTypeId,
  type QuotingSettingsValue,
  type SaveQuoteInput,
  UnknownReference,
  ValidationFailed,
} from "@rl-one/domain";
import {
  type CalcResult,
  clamp,
  type PricedBreak,
  priceBreaks,
  type QuotingContext,
} from "@rl-one/domain/quoting";
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { containsPattern } from "../customers/sqlHelpers.ts";
import { QuoteCodes, References, Sequences } from "../shared/index.ts";
import { decodeJsonRows, jsonRows } from "../shared/JsonRows.ts";
import { QuoteEngines } from "./QuoteEngines.ts";
import { QuotingSetupRepo, settingsFrom } from "./QuotingSetupRepo.ts";

// ---------------------------------------------------------------------------------------
// Approval rules (docs/quoting.md, "Approval")

/** The approval settings as the rules read them: approvers lower-cased. */
export interface ApprovalRules {
  readonly required: "all" | "off";
  readonly approvers: ReadonlyArray<string>;
  readonly autoApproveUnder: number;
}

export const approvalRules = (settings: QuotingSettingsValue): ApprovalRules => ({
  required: settings.approval.required,
  approvers: settings.approval.approvers.map((e) => e.trim().toLowerCase()),
  autoApproveUnder: settings.approval.autoApproveUnder,
});

export const isApprover = (rules: ApprovalRules, email: string | null | undefined) =>
  !!email && rules.approvers.includes(email.trim().toLowerCase());

/**
 * Whether a quote is subject to approval at all: approval is required for every quote, at
 * least one approver is named, its author is not an approver, and its largest break total
 * is not under the auto-approve limit.
 */
export const approvalApplies = (
  rules: ApprovalRules,
  authorEmail: string | null,
  topTotal: number,
) =>
  rules.required === "all" &&
  rules.approvers.length > 0 &&
  !isApprover(rules, authorEmail) &&
  !(rules.autoApproveUnder > 0 && topTotal > 0 && topTotal < rules.autoApproveUnder);

/** Approval applies and has not been given, on a quote still going to the customer. */
export const needsApproval = (
  rules: ApprovalRules,
  q: {
    readonly status: QuoteStatus;
    readonly approvalStatus: ApprovalStatus;
    readonly createdByEmail: string | null;
    readonly topTotal: number;
  },
) =>
  (q.status === "draft" || q.status === "sent") &&
  q.approvalStatus !== "approved" &&
  approvalApplies(rules, q.createdByEmail, q.topTotal);

// ---------------------------------------------------------------------------------------
// Rows

const BreakRow = Schema.Struct({
  quoteId: Schema.Int,
  seq: Schema.Int,
  quantity: Schema.Number,
  unitCost: Schema.Number,
  calcUnitPrice: Schema.Number,
  unitPrice: Schema.Number,
  priceOverride: Schema.Boolean,
  total: Schema.Number,
  marginPct: Schema.Number,
  labourHours: Schema.Number,
});
type BreakRow = typeof BreakRow.Type;
const decodeBreaks = Schema.decodeUnknownEffect(Schema.Array(BreakRow));
const decodeJsonBreaks = decodeJsonRows(BreakRow);

/** A quote `q`'s breaks as a JSON column. */
const BREAKS_JSON = jsonRows(
  `SELECT qb.quote_id AS "quoteId", qb.seq, qb.quantity::float8 AS quantity,
          qb.unit_cost::float8 AS "unitCost", qb.calc_unit_price::float8 AS "calcUnitPrice",
          qb.unit_price::float8 AS "unitPrice", qb.price_override AS "priceOverride",
          qb.total::float8 AS total, qb.margin_pct::float8 AS "marginPct",
          qb.labour_hours::float8 AS "labourHours"
   FROM quote_breaks qb WHERE qb.quote_id = q.id`,
  "x.seq",
);

/** The stored quoting settings (null without a row), for `settingsFrom`. */
const SETTINGS_VALUE = "(SELECT value FROM quoting_settings WHERE id = 1)";

const QuoteSummaryRowFields = {
  id: Schema.Int,
  quoteNo: Schema.Int,
  quoteCode: Schema.NullOr(Schema.String),
  reference: Schema.String,
  quoteType: Schema.String,
  customerCode: Schema.NullOr(Schema.String),
  customerName: Schema.NullOr(Schema.String),
  title: Schema.String,
  description: Schema.String,
  quoteDate: Schema.String,
  validUntil: Schema.String,
  status: Schema.Literals(["draft", "sent", "won", "lost"]),
  approvalStatus: Schema.Literals(["none", "submitted", "approved", "changes", "rejected"]),
  specNo: Schema.NullOr(Schema.Int),
  salesOrderNo: Schema.NullOr(Schema.Int),
  createdAt: Schema.Date,
  createdBy: Schema.NullOr(Schema.String),
  createdByName: Schema.NullOr(Schema.String),
  createdByEmail: Schema.NullOr(Schema.String),
  updatedAt: Schema.Date,
};
const QuoteSummaryRowSchema = Schema.Struct(QuoteSummaryRowFields);
type QuoteSummaryRow = typeof QuoteSummaryRowSchema.Type;
const decodeJsonListRows = decodeJsonRows(
  Schema.Struct({ ...QuoteSummaryRowFields, breaks: Schema.Array(BreakRow) }),
);

const QuoteRowSchema = Schema.Struct({
  ...QuoteSummaryRowFields,
  contactId: Schema.NullOr(Schema.Int),
  validDays: Schema.Int,
  lostReasonCode: Schema.NullOr(Schema.String),
  lostNote: Schema.String,
  sentAt: Schema.NullOr(Schema.Date),
  inputs: Schema.Unknown,
  results: Schema.Unknown,
  priceOverrides: Schema.Unknown,
  customerNotes: Schema.String,
  internalNotes: Schema.String,
  notesDoc: Schema.Unknown,
  specId: Schema.NullOr(Schema.Int),
  updatedBy: Schema.NullOr(Schema.String),
});
/** A quote as stored, with its customer, spec number and author joined. */
export type QuoteRow = typeof QuoteRowSchema.Type;
const decodeQuoteRows = Schema.decodeUnknownEffect(Schema.Array(QuoteRowSchema));

const EventRow = Schema.Struct({
  id: Schema.Int,
  action: Schema.String,
  note: Schema.String,
  createdAt: Schema.Date,
  createdBy: Schema.NullOr(Schema.String),
  createdByName: Schema.NullOr(Schema.String),
});
const decodeJsonEvents = decodeJsonRows(EventRow);
const decodeQuote = Schema.decodeUnknownEffect(Quote);
const decodeSummary = Schema.decodeUnknownEffect(QuoteSummary);
const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));
const OwnerRow = Schema.Struct({ customerCode: Schema.NullOr(Schema.String) });
const decodeOwners = Schema.decodeUnknownEffect(Schema.Array(OwnerRow));
const decodeDescriptions = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ description: Schema.String })),
);

const QUOTE_SUMMARY_SELECT = `
  q.id, q.quote_no AS "quoteNo", q.quote_code AS "quoteCode", q.reference,
  q.quote_type AS "quoteType",
  q.customer_code AS "customerCode", c.name AS "customerName",
  q.title, q.description, q.quote_date::text AS "quoteDate",
  (q.quote_date + q.valid_days)::text AS "validUntil", q.status,
  q.approval_status AS "approvalStatus",
  s.spec_no AS "specNo", q.sales_order_no AS "salesOrderNo", q.created_at AS "createdAt",
  q.created_by AS "createdBy", cu.name AS "createdByName", cu.email AS "createdByEmail",
  q.updated_at AS "updatedAt"`;

const QUOTE_SELECT = `
  ${QUOTE_SUMMARY_SELECT},
  q.contact_id AS "contactId", q.valid_days AS "validDays",
  q.lost_reason_code AS "lostReasonCode", q.lost_note AS "lostNote",
  q.sent_at AS "sentAt", q.inputs, q.results,
  q.price_overrides AS "priceOverrides", q.customer_notes AS "customerNotes",
  q.internal_notes AS "internalNotes", q.notes_doc AS "notesDoc", q.spec_id AS "specId",
  q.updated_by AS "updatedBy"`;

const QUOTE_FROM = `
  quotes q
  LEFT JOIN customers c ON c.code = q.customer_code
  LEFT JOIN specs s ON s.id = q.spec_id
  LEFT JOIN auth_user cu ON cu.id = q.created_by`;

/** The most quotes a list returns (the filter has no paging). */
const LIST_LIMIT = 1000;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** JSON with object keys sorted, to compare two values. */
const stable = (v: unknown): string => {
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  if (isRecord(v)) {
    return `{${Object.keys(v)
      .sort()
      .filter((k) => v[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${stable(v[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(v === undefined ? null : v);
};

const overridesOf = (v: unknown): Record<string, number> => {
  const out: Record<string, number> = {};
  if (isRecord(v)) {
    for (const [k, x] of Object.entries(v)) {
      if (typeof x === "number" && Number.isFinite(x) && x >= 0) out[k] = x;
    }
  }
  return out;
};

const topTotalOf = (breaks: ReadonlyArray<{ readonly total: number }>) =>
  breaks.reduce((m, b) => Math.max(m, b.total), 0);

/** What a non-approver's save is compared on: inputs, manual prices, and the prices quoted. */
const priceSignature = (
  inputs: unknown,
  overrides: Record<string, number>,
  breaks: ReadonlyArray<{ readonly quantity: number; readonly unitPrice: number }>,
) =>
  stable({
    inputs,
    overrides,
    prices: breaks.map((b) => [b.quantity, b.unitPrice]),
  });

/** Allowed status moves; a converted quote stays won. */
const transitions: Record<QuoteStatus, ReadonlyArray<QuoteStatus>> = {
  draft: ["sent", "won", "lost"],
  sent: ["won", "lost", "draft"],
  lost: ["draft"],
  won: ["draft"],
};

type QuoteEventAction =
  | "created"
  | "submitted"
  | "withdrawn"
  | "approved"
  | "changes"
  | "rejected"
  | "edited_after_approval"
  | "sent"
  | "won"
  | "lost"
  | "reopened"
  | "converted"
  | "duplicated";

/** A quote locked for a write, with its stored breaks and the rules of the day. */
export interface LockedQuote {
  readonly row: QuoteRow;
  readonly breaks: ReadonlyArray<BreakRow>;
  readonly rules: ApprovalRules;
  readonly needsApproval: boolean;
}

/**
 * Quotes: numbering, pricing on the server with the engine, price breaks, statuses, approval
 * and the event history. Every write runs the engine against today's settings, rate tables
 * and price books and stores the inputs, the results and one `quote_breaks` row per column.
 */
export class QuoteRepo extends Context.Service<
  QuoteRepo,
  {
    readonly list: (
      filter: QuoteFilter,
    ) => Effect.Effect<ReadonlyArray<QuoteSummary>, never, CurrentUser>;
    readonly get: (quoteNo: number) => Effect.Effect<Quote, NotFound, CurrentUser>;
    readonly create: (
      input: CreateQuoteInput,
    ) => Effect.Effect<Quote, NotFound | UnknownReference | ValidationFailed, CurrentUser>;
    readonly save: (
      input: SaveQuoteInput,
    ) => Effect.Effect<
      Quote,
      NotFound | InvalidState | UnknownReference | ValidationFailed,
      CurrentUser
    >;
    readonly duplicate: (
      quoteNo: number,
      customerCode: string | null | undefined,
    ) => Effect.Effect<Quote, NotFound | UnknownReference, CurrentUser>;
    readonly remove: (quoteNo: number) => Effect.Effect<void, NotFound | InvalidState, CurrentUser>;
    readonly setStatus: (input: {
      readonly quoteNo: number;
      readonly status: QuoteStatus;
      readonly lostReasonCode?: string;
      readonly note?: string;
    }) => Effect.Effect<Quote, NotFound | InvalidState | UnknownReference, CurrentUser>;
    readonly submit: (
      quoteNo: number,
      note: string | undefined,
    ) => Effect.Effect<Quote, NotFound | InvalidState, CurrentUser>;
    readonly withdraw: (
      quoteNo: number,
      note: string | undefined,
    ) => Effect.Effect<Quote, NotFound | InvalidState, CurrentUser>;
    readonly decide: (
      quoteNo: number,
      decision: "approved" | "changes" | "rejected",
      note: string | undefined,
    ) => Effect.Effect<Quote, NotFound | InvalidState, CurrentUser>;

    // For ConvertQuote: run inside the caller's transaction.
    /** Reads and locks a quote with its breaks and today's approval rules. */
    readonly lock: (quoteNo: number) => Effect.Effect<LockedQuote, NotFound>;
    /** Records a conversion: won (if not already), the spec and order, and the events. */
    readonly recordConverted: (
      row: QuoteRow,
      result: { readonly specId: number; readonly specNo: number; readonly orderNo: number | null },
    ) => Effect.Effect<void, never, CurrentUser>;
    /** The engine's context for today's setup. */
    readonly context: () => Effect.Effect<QuotingContext>;
  }
>()("rl-one/quoting/QuoteRepo") {
  static readonly layer = Layer.effect(
    QuoteRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const sequences = yield* Sequences;
      const references = yield* References;
      const engines = yield* QuoteEngines;
      const quoteCodes = yield* QuoteCodes;
      const setup = yield* QuotingSetupRepo;

      const transaction = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        sql.withTransaction(effect).pipe(Effect.catchTag("SqlError", Effect.die));

      const select = sql.literal(QUOTE_SELECT);
      const summarySelect = sql.literal(QUOTE_SUMMARY_SELECT);
      const from = sql.literal(QUOTE_FROM);

      const rulesNow = Effect.map(setup.settings(), approvalRules);

      // -- Reading ----------------------------------------------------------------------

      const breaksOf = (ids: ReadonlyArray<number>) =>
        ids.length === 0
          ? Effect.succeed([] as ReadonlyArray<BreakRow>)
          : sql`
              SELECT quote_id AS "quoteId", seq, quantity::float8 AS quantity,
                     unit_cost::float8 AS "unitCost", calc_unit_price::float8 AS "calcUnitPrice",
                     unit_price::float8 AS "unitPrice", price_override AS "priceOverride",
                     total::float8 AS total, margin_pct::float8 AS "marginPct",
                     labour_hours::float8 AS "labourHours"
              FROM quote_breaks WHERE ${sql.in("quote_id", ids)}
              ORDER BY quote_id, seq
            `.pipe(Effect.flatMap(decodeBreaks), Effect.orDie);

      const summaryFields = (
        row: QuoteSummaryRow,
        breaks: ReadonlyArray<BreakRow>,
        rules: ApprovalRules,
      ) => {
        const topTotal = topTotalOf(breaks);
        return {
          quoteNo: row.quoteNo,
          quoteCode: row.quoteCode,
          reference: row.reference,
          quoteType: row.quoteType,
          customerCode: row.customerCode,
          customerName: row.customerName,
          title: row.title,
          description: row.description,
          quoteDate: row.quoteDate,
          validUntil: row.validUntil,
          status: row.status,
          approvalStatus: row.approvalStatus,
          needsApproval: needsApproval(rules, { ...row, topTotal }),
          breaks: breaks.map(({ quoteId, ...b }) => b),
          topTotal,
          minMarginPct: breaks.length === 0 ? null : Math.min(...breaks.map((b) => b.marginPct)),
          specNo: row.specNo,
          salesOrderNo: row.salesOrderNo,
          createdAt: row.createdAt,
          createdBy: row.createdBy,
          createdByName: row.createdByName,
          updatedAt: row.updatedAt,
        };
      };

      const findRow = Effect.fn("QuoteRepo.findRow")(function* (quoteNo: number, lock = false) {
        const [row] = yield* sql`
          SELECT ${select} FROM ${from} WHERE q.quote_no = ${quoteNo}
          ${lock ? sql`FOR UPDATE OF q` : sql``}
        `.pipe(Effect.flatMap(decodeQuoteRows), Effect.orDie);
        if (!row) return yield* new NotFound({ entity: "Quote", key: String(quoteNo) });
        return row;
      });

      /** The quote with its breaks, events and today's approval rules, in one statement. */
      const get = Effect.fn("QuoteRepo.get")(function* (quoteNo: number) {
        const user = yield* CurrentUser;
        const [found] = yield* sql`
          SELECT ${select}, ${sql.literal(SETTINGS_VALUE)} AS "settingsValue",
                 ${sql.literal(BREAKS_JSON)} AS breaks,
                 ${sql.literal(
                   jsonRows(
                     `SELECT e.id, e.action, e.note, e.created_at AS "createdAt",
                             e.created_by AS "createdBy", u.name AS "createdByName"
                      FROM quote_events e LEFT JOIN auth_user u ON u.id = e.created_by
                      WHERE e.quote_id = q.id`,
                     "x.id",
                   ),
                 )} AS events
          FROM ${from} WHERE q.quote_no = ${quoteNo}
        `.pipe(Effect.orDie);
        if (!found) return yield* new NotFound({ entity: "Quote", key: String(quoteNo) });
        const [row] = yield* decodeQuoteRows([found]).pipe(Effect.orDie);
        const rules = approvalRules(yield* settingsFrom(found.settingsValue));
        const breaks = yield* decodeJsonBreaks(found.breaks);
        const events = yield* decodeJsonEvents(found.events);
        const summary = summaryFields(row!, breaks, rules);
        return yield* decodeQuote({
          ...summary,
          contactId: row!.contactId,
          validDays: row!.validDays,
          lostReasonCode: row!.lostReasonCode,
          lostNote: row!.lostNote,
          sentAt: row!.sentAt,
          inputs: row!.inputs,
          results: row!.results,
          priceOverrides: overridesOf(row!.priceOverrides),
          customerNotes: row!.customerNotes,
          internalNotes: row!.internalNotes,
          notesDoc: Array.isArray(row!.notesDoc) ? row!.notesDoc : [],
          events,
          canApprove: summary.needsApproval && isApprover(rules, user.email),
          updatedBy: row!.updatedBy,
        }).pipe(Effect.orDie);
      });

      /** Quotes with their breaks and today's approval rules, in one statement. */
      const list = Effect.fn("QuoteRepo.list")(function* (filter: QuoteFilter) {
        const user = yield* CurrentUser;
        const search = filter.search?.trim();
        // A quote number as typed: CPP0001, 0001 or 1 (the letters are optional).
        const number = search ? /^([A-Za-z]{3})?(\d{1,9})$/.exec(search) : null;
        const exact = number
          ? sql`(q.quote_no = ${Number(number[2])}${
              number[1] ? sql` AND q.quote_code = ${number[1].toUpperCase()}` : sql``
            })`
          : sql`false`;
        const where = sql.and([
          sql`true`,
          filter.status === undefined ? sql`true` : sql`q.status = ${filter.status}`,
          filter.approvalStatus === undefined
            ? sql`true`
            : sql`q.approval_status = ${filter.approvalStatus}`,
          filter.customerCode === undefined
            ? sql`true`
            : sql`q.customer_code = ${filter.customerCode}`,
          filter.quoteType === undefined ? sql`true` : sql`q.quote_type = ${filter.quoteType}`,
          filter.mine ? sql`q.created_by = ${user.id}` : sql`true`,
          filter.awaitingMyApproval
            ? sql`q.approval_status = 'submitted' AND q.status IN ('draft', 'sent')`
            : sql`true`,
          filter.from === undefined ? sql`true` : sql`q.quote_date >= ${filter.from}::date`,
          filter.to === undefined ? sql`true` : sql`q.quote_date <= ${filter.to}::date`,
          !search
            ? sql`true`
            : sql`(${exact}
                   OR q.reference ILIKE ${`${search.replace(/[\\%_]/g, "\\$&")}%`}
                   OR q.title ILIKE ${containsPattern(search)}
                   OR q.description ILIKE ${containsPattern(search)}
                   OR q.customer_code ILIKE ${containsPattern(search)}
                   OR c.name ILIKE ${containsPattern(search)})`,
        ]);
        const order = sql`${number ? sql`${exact} DESC,` : sql``} q.id DESC`;
        const [found] = yield* sql`
          SELECT ${sql.literal(SETTINGS_VALUE)} AS "settingsValue",
                 coalesce((SELECT json_agg(x ORDER BY x.ord) FROM (
                   SELECT ${summarySelect}, ${sql.literal(BREAKS_JSON)} AS breaks,
                          row_number() OVER (ORDER BY ${order}) AS ord
                   FROM ${from} WHERE ${where}
                   ORDER BY ${order} LIMIT ${LIST_LIMIT}
                 ) x), '[]'::json) AS rows
        `.pipe(Effect.orDie);
        const rules = approvalRules(yield* settingsFrom(found!.settingsValue));
        if (filter.awaitingMyApproval && !isApprover(rules, user.email)) return [];
        const rows = yield* decodeJsonListRows(found!.rows);
        const out: Array<QuoteSummary> = [];
        for (const row of rows) {
          const fields = summaryFields(row, row.breaks, rules);
          // Still waiting on an approver: approval must apply under today's rules.
          if (filter.awaitingMyApproval && !fields.needsApproval) continue;
          out.push(yield* decodeSummary(fields).pipe(Effect.orDie));
        }
        return out;
      });

      // -- Writing helpers --------------------------------------------------------------

      const event = (quoteId: number, action: QuoteEventAction, note = "") =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;
          yield* sql`
            INSERT INTO quote_events (quote_id, action, note, created_by)
            VALUES (${quoteId}, ${action}, ${note}, ${user.id})
          `.pipe(Effect.orDie);
        });

      const touch = (quoteId: number, patch: Record<string, unknown> = {}) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;
          yield* sql`
            UPDATE quotes SET ${sql.update({ ...patch, updated_by: user.id })}, updated_at = now()
            WHERE id = ${quoteId}
          `.pipe(Effect.orDie);
        });

      /** Customer exists (UnknownReference), contact exists and is the customer's. */
      const checkParty = Effect.fn("QuoteRepo.checkParty")(function* (
        customerCode: string | null,
        contactId: number | null,
      ) {
        if (customerCode !== null) {
          const rows = yield* sql`SELECT 1 FROM customers WHERE code = ${customerCode}`.pipe(
            Effect.orDie,
          );
          if (rows.length === 0) {
            return yield* new UnknownReference({ field: "customerCode", value: customerCode });
          }
        }
        if (contactId !== null) {
          const [owner] = yield* sql`
            SELECT customer_code AS "customerCode" FROM contacts WHERE id = ${contactId}
          `.pipe(Effect.flatMap(decodeOwners), Effect.orDie);
          if (!owner) {
            return yield* new UnknownReference({ field: "contactId", value: String(contactId) });
          }
          if (customerCode === null) {
            return yield* new ValidationFailed({ message: "Pick the customer before the contact" });
          }
          if (owner.customerCode !== customerCode) {
            return yield* new ValidationFailed({
              message: `Contact ${contactId} is not one of ${customerCode}'s`,
            });
          }
        }
      });

      const contactBelongs = (contactId: number, customerCode: string | null) =>
        customerCode === null
          ? Effect.succeed(false)
          : sql`SELECT 1 FROM contacts WHERE id = ${contactId} AND customer_code = ${customerCode}`.pipe(
              Effect.map((rows) => rows.length > 0),
              Effect.orDie,
            );

      /** Runs the engine and stores the inputs, results, description and breaks. */
      const price = Effect.fn("QuoteRepo.price")(function* (
        quoteId: number,
        quoteType: QuoteTypeId,
        rawInputs: unknown,
        overrides: Record<string, number>,
        ctx: QuotingContext,
      ) {
        const run = engines.run(quoteType, rawInputs, ctx);
        const breaks = priceBreaks(run.result, overrides);
        const description = [run.description.title, run.description.boardLabel]
          .filter((s): s is string => !!s)
          .join(" · ");
        yield* sql`
          UPDATE quotes
          SET inputs = ${JSON.stringify(run.inputs)}::jsonb,
              results = ${JSON.stringify(run.result)}::jsonb,
              price_overrides = ${JSON.stringify(overrides)}::jsonb,
              description = ${description}
          WHERE id = ${quoteId}
        `.pipe(Effect.orDie);
        yield* sql`DELETE FROM quote_breaks WHERE quote_id = ${quoteId}`.pipe(Effect.orDie);
        const rows: Array<Record<string, unknown>> = breaks.map((b: PricedBreak) => ({
          quote_id: quoteId,
          seq: b.seq,
          quantity: b.quantity,
          unit_cost: b.unitCost,
          calc_unit_price: b.calcUnitPrice,
          unit_price: b.unitPrice,
          price_override: b.priceOverride,
          total: b.total,
          margin_pct: clamp(b.marginPct, -999999.99, 999999.99),
          labour_hours: b.labourHours,
        }));
        if (Arr.isReadonlyArrayNonEmpty(rows)) {
          yield* sql`INSERT INTO quote_breaks ${sql.insert(rows)}`.pipe(Effect.orDie);
        }
        return { inputs: run.inputs, result: run.result as CalcResult, breaks };
      });

      const insertQuote = Effect.fn("QuoteRepo.insertQuote")(function* (fields: {
        readonly quoteType: QuoteTypeId;
        readonly customerCode: string | null;
        readonly contactId: number | null;
        readonly title: string;
        readonly validDays: number;
        readonly customerNotes?: string;
        readonly internalNotes?: string;
        readonly notesDoc?: ReadonlyArray<QuoteNoteBlock>;
      }) {
        const user = yield* CurrentUser;
        // The shared sequence, past any number a quote from before quote codes holds.
        let quoteNo = yield* sequences.next("quote");
        while (
          (yield* sql`SELECT 1 FROM quotes WHERE quote_no = ${quoteNo}`.pipe(Effect.orDie)).length >
          0
        ) {
          quoteNo = yield* sequences.next("quote");
        }
        const quoteCode = yield* quoteCodes.forQuote(fields.customerCode);
        const [row] = yield* sql`
          INSERT INTO quotes ${sql.insert({
            quote_no: quoteNo,
            quote_code: quoteCode,
            quote_type: fields.quoteType,
            customer_code: fields.customerCode,
            contact_id: fields.contactId,
            title: fields.title,
            valid_days: fields.validDays,
            customer_notes: fields.customerNotes ?? "",
            internal_notes: fields.internalNotes ?? "",
            notes_doc: JSON.stringify(fields.notesDoc ?? []),
            created_by: user.id,
            updated_by: user.id,
          })}
          RETURNING id
        `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
        return { id: row!.id, quoteNo };
      });

      const quoteKey = (row: QuoteRow) => row.reference;

      /** A draft's letters follow its customer; a quote from before quote codes has none. */
      const stampCode = (row: QuoteRow, customerCode: string | null) =>
        Effect.gen(function* () {
          if (row.quoteCode === null) return {};
          const code = yield* quoteCodes.forQuote(customerCode);
          return code === row.quoteCode ? {} : { quote_code: code };
        });

      const lock = Effect.fn("QuoteRepo.lock")(function* (quoteNo: number) {
        const row = yield* findRow(quoteNo, true);
        const breaks = yield* breaksOf([row.id]);
        const rules = yield* rulesNow;
        return {
          row,
          breaks,
          rules,
          needsApproval: needsApproval(rules, { ...row, topTotal: topTotalOf(breaks) }),
        } satisfies LockedQuote;
      });

      /** Refuses a change by anyone but an approver while the quote waits for approval. */
      const refuseWhileSubmitted = (locked: LockedQuote, email: string, doing: string) =>
        locked.row.approvalStatus === "submitted" &&
        locked.needsApproval &&
        !isApprover(locked.rules, email)
          ? Effect.fail(
              new InvalidState({
                entity: "Quote",
                key: quoteKey(locked.row),
                message: `The quote is waiting for approval; only an approver can ${doing} it now`,
              }),
            )
          : Effect.void;

      const context = Effect.fn("QuoteRepo.context")(function* () {
        return (yield* setup.context()).ctx;
      });

      // -- Writing ----------------------------------------------------------------------

      const create = Effect.fn("QuoteRepo.create")(function* (input: CreateQuoteInput) {
        const quoteNo = yield* transaction(
          Effect.gen(function* () {
            const customerCode = input.customerCode ?? null;
            const contactId = input.contactId ?? null;
            yield* checkParty(customerCode, contactId);
            const { ctx } = yield* setup.context();
            const created = yield* insertQuote({
              quoteType: input.quoteType,
              customerCode,
              contactId,
              title: input.title ?? "",
              validDays: ctx.settings.defaultValidDays,
            });
            const raw =
              input.inputs === undefined
                ? (() => {
                    try {
                      return engines.engine(input.quoteType).defaults(ctx);
                    } catch {
                      return undefined;
                    }
                  })()
                : input.inputs;
            yield* price(created.id, input.quoteType, raw, {}, ctx);
            yield* event(created.id, "created");
            return created.quoteNo;
          }),
        );
        return yield* get(quoteNo).pipe(Effect.orDie);
      });

      const save = Effect.fn("QuoteRepo.save")(function* (input: SaveQuoteInput) {
        yield* transaction(
          Effect.gen(function* () {
            const user = yield* CurrentUser;
            const locked = yield* lock(input.quoteNo);
            const { row } = locked;
            if (row.status === "won" || row.status === "lost") {
              return yield* new InvalidState({
                entity: "Quote",
                key: quoteKey(row),
                message: `The quote is ${row.status}; reopen it to change it`,
              });
            }
            yield* refuseWhileSubmitted(locked, user.email, "change");

            const customerCode =
              input.customerCode === undefined ? row.customerCode : input.customerCode;
            let contactId = input.contactId === undefined ? row.contactId : input.contactId;
            if (
              input.contactId === undefined &&
              contactId !== null &&
              customerCode !== row.customerCode &&
              !(yield* contactBelongs(contactId, customerCode))
            ) {
              contactId = null;
            }
            yield* checkParty(customerCode, contactId);

            const { ctx } = yield* setup.context();
            const overrides =
              input.priceOverrides === undefined
                ? overridesOf(row.priceOverrides)
                : overridesOf(input.priceOverrides);
            const priced = yield* price(
              row.id,
              row.quoteType as QuoteTypeId,
              input.inputs === undefined ? row.inputs : input.inputs,
              overrides,
              ctx,
            );

            const patch: Record<string, unknown> = {
              customer_code: customerCode,
              contact_id: contactId,
              ...(row.status === "draft" ? yield* stampCode(row, customerCode) : {}),
            };
            if (input.title !== undefined) patch.title = input.title;
            if (input.quoteDate !== undefined) patch.quote_date = input.quoteDate;
            if (input.validDays !== undefined) patch.valid_days = input.validDays;
            if (input.customerNotes !== undefined) patch.customer_notes = input.customerNotes;
            if (input.internalNotes !== undefined) patch.internal_notes = input.internalNotes;
            if (input.notesDoc !== undefined) patch.notes_doc = JSON.stringify(input.notesDoc);

            // A non-approver's change to customer, inputs or prices after approval clears it.
            const changed =
              customerCode !== row.customerCode ||
              priceSignature(row.inputs, overridesOf(row.priceOverrides), locked.breaks) !==
                priceSignature(priced.inputs, overrides, priced.breaks);
            if (
              row.approvalStatus === "approved" &&
              changed &&
              !isApprover(locked.rules, user.email) &&
              !isApprover(locked.rules, row.createdByEmail)
            ) {
              patch.approval_status = "none";
              yield* event(row.id, "edited_after_approval", "Changed after approval");
            }
            yield* touch(row.id, patch);
          }),
        );
        return yield* get(input.quoteNo);
      });

      const duplicate = Effect.fn("QuoteRepo.duplicate")(function* (
        quoteNo: number,
        customerCode: string | null | undefined,
      ) {
        const newNo = yield* transaction(
          Effect.gen(function* () {
            const source = yield* findRow(quoteNo);
            const customer = customerCode === undefined ? source.customerCode : customerCode;
            if (customer !== null) {
              const rows = yield* sql`SELECT 1 FROM customers WHERE code = ${customer}`.pipe(
                Effect.orDie,
              );
              if (rows.length === 0) {
                return yield* new UnknownReference({ field: "customerCode", value: customer });
              }
            }
            const { ctx } = yield* setup.context();
            const created = yield* insertQuote({
              quoteType: source.quoteType as QuoteTypeId,
              customerCode: customer,
              contactId: customer === source.customerCode ? source.contactId : null,
              title: `Copy of ${source.title || `quote ${source.reference}`}`,
              validDays: source.validDays,
              customerNotes: source.customerNotes,
              internalNotes: source.internalNotes,
              notesDoc: Array.isArray(source.notesDoc)
                ? (source.notesDoc as ReadonlyArray<QuoteNoteBlock>)
                : [],
            });
            // Manual prices stay with the original (rl-erp): the copy is priced afresh.
            yield* price(created.id, source.quoteType as QuoteTypeId, source.inputs, {}, ctx);
            yield* event(created.id, "duplicated", `Copied from quote ${source.reference}`);
            return created.quoteNo;
          }),
        );
        return yield* get(newNo).pipe(Effect.orDie);
      });

      const remove = Effect.fn("QuoteRepo.remove")(function* (quoteNo: number) {
        yield* transaction(
          Effect.gen(function* () {
            const user = yield* CurrentUser;
            const locked = yield* lock(quoteNo);
            const { row } = locked;
            if (row.status !== "draft" || row.sentAt !== null || row.specId !== null) {
              return yield* new InvalidState({
                entity: "Quote",
                key: quoteKey(row),
                message: "Only a draft that was never sent or converted can be deleted",
              });
            }
            yield* refuseWhileSubmitted(locked, user.email, "delete");
            yield* sql`DELETE FROM quotes WHERE id = ${row.id}`.pipe(Effect.orDie);
          }),
        );
      });

      const setStatus = Effect.fn("QuoteRepo.setStatus")(function* (input: {
        readonly quoteNo: number;
        readonly status: QuoteStatus;
        readonly lostReasonCode?: string;
        readonly note?: string;
      }) {
        yield* transaction(
          Effect.gen(function* () {
            const user = yield* CurrentUser;
            const locked = yield* lock(input.quoteNo);
            const { row } = locked;
            const key = quoteKey(row);
            const to = input.status;
            const note = input.note?.trim() ?? "";
            if (!transitions[row.status].includes(to)) {
              return yield* new InvalidState({
                entity: "Quote",
                key,
                message:
                  row.status === to
                    ? `The quote is already ${to}`
                    : `A ${row.status} quote cannot become ${to}`,
              });
            }
            yield* refuseWhileSubmitted(locked, user.email, "change");
            if (to === "sent" || to === "won") {
              if (row.customerCode === null) {
                return yield* new InvalidState({
                  entity: "Quote",
                  key,
                  message: `Pick a customer before the quote is marked ${to}`,
                });
              }
              if (locked.needsApproval) {
                return yield* new InvalidState({
                  entity: "Quote",
                  key,
                  message: `The quote needs approval before it is marked ${to}`,
                });
              }
            }
            if (to === "draft" && row.specId !== null) {
              return yield* new InvalidState({
                entity: "Quote",
                key,
                message: "The quote has been converted to a spec and stays won",
              });
            }

            if (to === "sent") {
              yield* touch(row.id, { status: "sent" });
              yield* sql`UPDATE quotes SET sent_at = now() WHERE id = ${row.id}`.pipe(Effect.orDie);
              yield* event(row.id, "sent", note);
            } else if (to === "won") {
              yield* touch(row.id, { status: "won" });
              yield* sql`UPDATE quotes SET decided_at = now() WHERE id = ${row.id}`.pipe(
                Effect.orDie,
              );
              yield* event(row.id, "won", note);
            } else if (to === "lost") {
              yield* references.check("lostReasonCode", "lost_reason", input.lostReasonCode);
              yield* touch(row.id, {
                status: "lost",
                lost_reason_code: input.lostReasonCode ?? null,
                lost_note: note,
                ...(row.approvalStatus === "submitted" ? { approval_status: "none" } : {}),
              });
              yield* sql`UPDATE quotes SET decided_at = now() WHERE id = ${row.id}`.pipe(
                Effect.orDie,
              );
              let reason = "";
              if (input.lostReasonCode !== undefined) {
                const [found] = yield* sql`
                  SELECT description FROM reference_codes
                  WHERE kind = 'lost_reason' AND code = ${input.lostReasonCode}
                `.pipe(Effect.flatMap(decodeDescriptions), Effect.orDie);
                reason = found?.description || input.lostReasonCode;
              }
              yield* event(row.id, "lost", [reason, note].filter(Boolean).join(": "));
            } else {
              yield* touch(row.id, {
                status: "draft",
                lost_reason_code: null,
                lost_note: "",
                ...(yield* stampCode(row, row.customerCode)),
              });
              yield* sql`UPDATE quotes SET decided_at = NULL WHERE id = ${row.id}`.pipe(
                Effect.orDie,
              );
              yield* event(row.id, "reopened", note);
            }
          }),
        );
        return yield* get(input.quoteNo);
      });

      const submit = Effect.fn("QuoteRepo.submit")(function* (
        quoteNo: number,
        note: string | undefined,
      ) {
        yield* transaction(
          Effect.gen(function* () {
            const locked = yield* lock(quoteNo);
            const { row } = locked;
            const key = quoteKey(row);
            const refuse = (message: string) =>
              Effect.fail(new InvalidState({ entity: "Quote", key, message }));
            if (row.status !== "draft" && row.status !== "sent") {
              return yield* refuse(`A ${row.status} quote is not submitted for approval`);
            }
            if (row.approvalStatus === "submitted") {
              return yield* refuse("The quote is already waiting for approval");
            }
            if (row.approvalStatus === "approved") {
              return yield* refuse("The quote is already approved");
            }
            if (!locked.needsApproval) {
              return yield* refuse("The quote does not need approval");
            }
            if (row.customerCode === null) {
              return yield* refuse("Pick a customer before submitting the quote");
            }
            if (locked.breaks.length === 0) {
              return yield* refuse("The quote has no prices yet");
            }
            yield* touch(row.id, { approval_status: "submitted" });
            yield* event(row.id, "submitted", note?.trim() ?? "");
          }),
        );
        return yield* get(quoteNo);
      });

      /** The author or an approver takes a submitted quote back out of approval. */
      const withdraw = Effect.fn("QuoteRepo.withdraw")(function* (
        quoteNo: number,
        note: string | undefined,
      ) {
        yield* transaction(
          Effect.gen(function* () {
            const user = yield* CurrentUser;
            const locked = yield* lock(quoteNo);
            const { row } = locked;
            const key = quoteKey(row);
            const refuse = (message: string) =>
              Effect.fail(new InvalidState({ entity: "Quote", key, message }));
            if (row.status !== "draft" && row.status !== "sent") {
              return yield* refuse(`A ${row.status} quote cannot be withdrawn`);
            }
            if (row.approvalStatus !== "submitted") {
              return yield* refuse("Only a quote waiting for approval can be withdrawn");
            }
            if (row.createdBy !== user.id && !isApprover(locked.rules, user.email)) {
              return yield* refuse("Only its author or an approver can withdraw the quote");
            }
            yield* touch(row.id, { approval_status: "none" });
            yield* event(row.id, "withdrawn", note?.trim() ?? "");
          }),
        );
        return yield* get(quoteNo);
      });

      const decide = Effect.fn("QuoteRepo.decide")(function* (
        quoteNo: number,
        decision: "approved" | "changes" | "rejected",
        note: string | undefined,
      ) {
        yield* transaction(
          Effect.gen(function* () {
            const user = yield* CurrentUser;
            const locked = yield* lock(quoteNo);
            const { row } = locked;
            const key = quoteKey(row);
            const refuse = (message: string) =>
              Effect.fail(new InvalidState({ entity: "Quote", key, message }));
            if (!isApprover(locked.rules, user.email)) {
              return yield* refuse("Only an approver can decide a quote's approval");
            }
            if (!locked.needsApproval) {
              return yield* refuse(
                row.approvalStatus === "approved"
                  ? "The quote is already approved"
                  : "The quote does not need approval",
              );
            }
            const comment = note?.trim() ?? "";
            if (decision !== "approved") {
              if (row.approvalStatus !== "submitted") {
                return yield* refuse("Only a submitted quote can be sent back or rejected");
              }
              if (comment === "") {
                return yield* refuse(
                  decision === "rejected"
                    ? "Give the reason for rejecting the quote"
                    : "Say what needs to change",
                );
              }
            }
            yield* touch(row.id, { approval_status: decision });
            yield* event(row.id, decision, comment);
          }),
        );
        return yield* get(quoteNo);
      });

      const recordConverted = Effect.fn("QuoteRepo.recordConverted")(function* (
        row: QuoteRow,
        result: {
          readonly specId: number;
          readonly specNo: number;
          readonly orderNo: number | null;
        },
      ) {
        yield* touch(row.id, {
          status: "won",
          spec_id: result.specId,
          sales_order_no: result.orderNo,
        });
        if (row.status !== "won") {
          yield* sql`UPDATE quotes SET decided_at = now() WHERE id = ${row.id}`.pipe(Effect.orDie);
          yield* event(row.id, "won");
        }
        yield* event(
          row.id,
          "converted",
          result.orderNo === null
            ? `Spec ${result.specNo}`
            : `Spec ${result.specNo}, sales order ${result.orderNo}`,
        );
      });

      return QuoteRepo.of({
        list,
        get,
        create,
        save,
        duplicate,
        remove,
        setStatus,
        submit,
        withdraw,
        decide,
        lock,
        recordConverted,
        context,
      });
    }),
  );
}
