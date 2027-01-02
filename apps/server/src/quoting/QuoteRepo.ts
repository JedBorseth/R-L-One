import {
  type AiConversionInput,
  breaksByQuantity,
  businessDate,
  type CreateQuoteInput,
  CurrentUser,
  defaultPalletPrice,
  defaultPalletSize,
  IncreaseSince,
  type InvalidState,
  ItemNo,
  type ItemOrdering,
  NO_CUSTOMER_PREFIX,
  openParts,
  type PageQuotesInput,
  pricesStayApproved,
  QUOTE_LIST_LIMIT,
  Quote,
  QuoteCopy,
  type QuoteCopyPatch,
  QuoteCopyPrices,
  QuoteEmail,
  QuoteEvent,
  type QuoteEventAction,
  type QuoteFilter,
  QuoteFilterOptions,
  QuoteFollowUp,
  QuoteFollowUpDue,
  QuoteFollowUps,
  type QuoteIntake,
  QuoteListSummary,
  type QuoteMoveType,
  type QuoteNoteBlock,
  QuotePriceApproval,
  type QuoteRpcs,
  QuoteSend,
  type QuoteSendMethod,
  QuoteSet,
  QuoteSizeMatch,
  type QuoteSort,
  type QuoteStatus,
  QuoteSummary,
  type QuoteTooling,
  QuoteTypeChange,
  QuoteTypeChangeBreak,
  type QuoteTypeId,
  QuoteVersion,
  type RequoteReason,
  type SaveQuoteInput,
  SPEC_SIZE_TOLERANCE_16THS,
  SpecPriceHistoryRow,
  StaffEmail,
  type StaffUser,
  sameQuantity,
  setPriceProblem,
  startingMarginFor,
  tooMuchOnQuote,
  UnknownReference,
  withIntake,
} from "@rl-one/domain";
import {
  type BaseInputs,
  blankOverrideChange,
  type CustomInputs,
  carriedPrices,
  clamp,
  customStylesOf,
  forCustomer,
  intText,
  missingCostReason,
  missingQuoteSize,
  moveCustomQuote,
  otherWayBreak,
  type PricedBreak,
  priceBreaks,
  type QuoteDescription,
  type QuoteRates,
  type QuotingContext,
  r2,
  ratesOfQuote,
  roundUnitPrice,
  savedAtMinimum,
  sentPriceOverrides,
  setupRates,
  storedOtherPrice,
  suggestedMove,
  typedPrices,
  unpricedBoardMessage,
  unpricedColumns,
  withQuoteRates,
  withStartingMargin,
  withToolingUnpaid,
  withWorkedPrices,
} from "@rl-one/domain/quoting";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as SqlClient from "effect/sql/SqlClient";
import { copyFilesSql } from "../attachments/drawingSql.ts";
import {
  containsPattern,
  containsSized,
  customerMatches,
  isSizeTyped,
} from "../customers/sqlHelpers.ts";
import { insertRows, pageOf } from "../estimating/sqlSupport.ts";
import { checkedMessage, cleanRecipients, emailDocument, pdfFile } from "../mail/emailRecords.ts";
import { TaskNotices } from "../notifications/TaskNotices.ts";
import { IMPORT_USER } from "../quote-import/importUser.ts";
import type { OldQuoteShape } from "../quote-import/OldQuote.ts";
import { QuoteRequestNotices } from "../quote-requests/QuoteRequestNotices.ts";
import { requestForQuote } from "../quote-requests/QuoteRequestRepo.ts";
import { compoundedSince, customerIncreasesSince, increasesOf } from "../sales/lastOrder.ts";
import { actorEmail, actorId } from "../shared/Actor.ts";
import {
  AiRowFields,
  aiConversionOf,
  aiInsertColumns,
  aiSelect,
  aiUnreviewedSql,
} from "../shared/AiConversions.ts";
import { atOnce } from "../shared/atOnce.ts";
import { seesContacts } from "../shared/Contacts.ts";
import { canonical } from "../shared/canonical.ts";
import { ItemNumbers, References, Sequences } from "../shared/index.ts";
import { decodeJsonRows, jsonRows } from "../shared/JsonRows.ts";
import { blankLast, keysetPage, type SortKey, wordKeys } from "../shared/Paging.ts";
import type { Payloads } from "../shared/payload.ts";
import { invalid, invalidState, notFound } from "../shared/refusals.ts";
import { accountRepEmail } from "../shared/reps.ts";
import { atomic, rowAs, rowsAs, rowsOf } from "../shared/rows.ts";
import { given, oneOr, onlyGiven, requireAccount } from "../shared/sqlParts.ts";
import { lastPricedOf, priceHistoryJson } from "../specs/priceHistory.ts";
import { ApprovalNotices } from "./ApprovalNotices.ts";
import {
  type ApprovalRules,
  actsAsApprover,
  approvalApplies,
  approvalOn,
  isApprover,
  needsApproval,
  needsApprovalSql,
  RULES_COLUMNS,
  readApprovalRules,
  rulesFrom,
  topTotalSql,
  worthOf,
} from "./approval.ts";
import { itemOfQuote, paidToolingOf, toolingSettledNow } from "./paidTooling.ts";
import { QuoteEngines } from "./QuoteEngines.ts";
import { QUOTE_SET_JSON } from "./QuoteSets.ts";
import { termsToSend } from "./QuoteTerms.ts";
import { QuotingSetupRepo } from "./QuotingSetupRepo.ts";
import { TYPE_CHANGE_LOST } from "./redact.ts";
import { replacedSql, wentOutSql } from "./replaced.ts";
import { wonBetween } from "./wonSql.ts";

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
  deliveredUnitPrice: Schema.NullOr(Schema.Number),
});
type BreakRow = typeof BreakRow.Type;
const readBreaks = rowsAs(BreakRow);
const BREAK_COLUMNS = `
  qb.quote_id AS "quoteId", qb.seq, qb.quantity::float8 AS quantity,
  qb.unit_cost::float8 AS "unitCost", qb.calc_unit_price::float8 AS "calcUnitPrice",
  qb.unit_price::float8 AS "unitPrice", qb.price_override AS "priceOverride",
  qb.total::float8 AS total, qb.margin_pct::float8 AS "marginPct",
  qb.labour_hours::float8 AS "labourHours", qb.delivered_unit_price::float8 AS "deliveredUnitPrice"`;
const breaksJson = (quoteId: string) =>
  jsonRows(`SELECT ${BREAK_COLUMNS} FROM quote_breaks qb WHERE qb.quote_id = ${quoteId}`, "x.seq");

const SummaryRow = Schema.Struct({
  ...Struct.omit(QuoteSummary.fields, [
    "needsApproval",
    "breaks",
    "topTotal",
    "minMarginPct",
    "flagIds",
  ]),
  id: Schema.Int,
  itemNo: Schema.NullOr(Schema.String),
  itemVersion: Schema.Int,
  /** Submitted though the rules asked for no approval (`needsApproval`). */
  approvalAsked: Schema.Boolean,
  createdByEmail: Schema.NullOr(Schema.String),
  /** Who last changed its customer, inputs or prices, other than an approver (`save`). */
  pricedBy: Schema.NullOr(Schema.String),
  pricedByEmail: Schema.NullOr(Schema.String),
});
type SummaryRow = typeof SummaryRow.Type;
const ListRow = Schema.Struct({ ...SummaryRow.fields, breaks: Schema.Array(BreakRow) });
const decodeJsonListRows = decodeJsonRows(ListRow);
const PageRow = Schema.Struct({
  ...ListRow.fields,
  exact: Schema.Boolean,
  needs: Schema.Boolean,
});
type PageRow = typeof PageRow.Type;
const decodeJsonPageRows = decodeJsonRows(PageRow);

interface PaidTooling {
  readonly die: boolean;
  readonly plates: boolean;
}

const toolingOf = (row: QuoteRow): QuoteTooling => ({
  newDie: row.newDieNeeded,
  newPlates: row.newPlateNeeded,
  plateColours: row.newPlateColours,
});
const stillToMake = (tooling: QuoteTooling, paid: PaidTooling): QuoteTooling => ({
  newDie: tooling.newDie && !paid.die,
  newPlates: tooling.newPlates && !paid.plates,
  plateColours: tooling.plateColours,
});

/** A die or plates an order already pays for is not made again. */
const withSettled = <R extends QuoteRow>(
  row: R,
  settled: PaidTooling & { readonly inputs: unknown; readonly results: unknown },
): R => ({
  ...row,
  inputs: settled.inputs,
  results: settled.results,
  newDieNeeded: row.newDieNeeded && !settled.die,
  newPlateNeeded: row.newPlateNeeded && !settled.plates,
});

/** The columns that keep `tooling`. Colours are kept only with new plates. */
const toolingColumns = (tooling: QuoteTooling) => ({
  new_die_needed: tooling.newDie,
  new_plate_needed: tooling.newPlates,
  new_plate_colours: tooling.newPlates
    ? tooling.plateColours.map((c) => c.trim()).filter((c) => c !== "")
    : [],
});

const QuoteRowSchema = Schema.Struct({
  ...SummaryRow.fields,
  ...Struct.pick(Quote.fields, [
    "contactId",
    "validDays",
    "lostNote",
    "sentAt",
    "inputs",
    "results",
    "fxUSDCAD",
    "usdSell",
    "customerCurrency",
    "customerNotes",
    "internalNotes",
    "quoteRequestNo",
    "approvedWithoutCost",
    "updatedBy",
    "requoteOf",
    "ownTerms",
  ]),
  ...Struct.omit(QuoteCopy.fields, ["prices", "note"]),
  copyPrices: QuoteCopyPrices,
  copyNote: Schema.String,
  priceOverrides: Schema.Unknown,
  notesDoc: Schema.Unknown,
  specId: Schema.NullOr(Schema.Int),
  newDieNeeded: Schema.Boolean,
  newPlateNeeded: Schema.Boolean,
  newPlateColours: Schema.Array(Schema.String),
  askedIntake: Schema.Unknown,
  authorRepCode: Schema.NullOr(Schema.String),
  authorPhone: Schema.String,
  familyId: Schema.NullOr(Schema.Int),
  classificationCode: Schema.NullOr(Schema.String),
  sentTerms: Schema.Unknown,
  minOrderQty: Schema.NullOr(Schema.Int),
  reorderFrequency: Schema.String,
  leadTimeDays: Schema.NullOr(Schema.Int),
  rebuildVersionId: Schema.NullOr(Schema.Int),
  rebuildSpecNo: Schema.NullOr(ItemNo),
  rebuildVersionNo: Schema.NullOr(Schema.Int),
  rebuildNotes: Schema.Array(Schema.String),
  ...AiRowFields,
});
export type QuoteRow = typeof QuoteRowSchema.Type;
const readQuoteRows = rowsAs(QuoteRowSchema);

const VersionRow = Schema.Struct({
  ...Struct.omit(QuoteVersion.fields, ["prices"]),
  hiddenQuantities: Schema.Array(Schema.Number),
  copyPrices: QuoteCopyPrices,
  results: Schema.Unknown,
  breaks: Schema.Array(BreakRow),
});
const VERSIONS_JSON = jsonRows(
  `SELECT f.quote_no AS "quoteNo", f.reference, f.quote_date::text AS "quoteDate",
          f.sent_at AS "sentAt", f.status, f.requote_reason AS reason, fs.item_no AS "specNo",
          CASE WHEN f.status = 'won' THEN f.decided_at END AS "wonAt",
          CASE WHEN f.status = 'won' THEN
            (SELECT l.quantity::float8 FROM sales_order_lines l
             WHERE l.order_no = f.sales_order_no ORDER BY l.line_no LIMIT 1)
          END AS "wonQuantity",
          f.copy_hidden_quantities::float8[] AS "hiddenQuantities",
          f.copy_prices AS "copyPrices",
          -- What \`storedOtherPrice\` reads, for a version whose copy gives its second price.
          CASE WHEN f.copy_prices = 'other' THEN
            json_build_object('otherPrice', f.results->'otherPrice',
                              'columns', f.results->'columns') END AS results,
          ${breaksJson("f.id")} AS breaks
   FROM quotes f LEFT JOIN specs fs ON fs.id = f.spec_id
   WHERE coalesce(f.family_id, f.id) = coalesce(q.family_id, q.id)`,
  `x."quoteNo"`,
);

const PriceApprovalRow = Schema.Struct({
  ...QuotePriceApproval.fields,
  unitPrice: Schema.Number,
});
type PriceApprovalRow = typeof PriceApprovalRow.Type;
const PRICE_APPROVALS_JSON = jsonRows(
  `SELECT pa.quantity::float8 AS quantity, pa.approved, pa.unit_price::float8 AS "unitPrice",
          pa.min_unit_price::float8 AS "minUnitPrice", pu2.name AS "decidedBy",
          pa.decided_at AS "decidedAt"
   FROM quote_price_approvals pa LEFT JOIN auth_user pu2 ON pu2.id = pa.decided_by
   WHERE pa.quote_id = q.id`,
  "x.quantity",
);

const jsonList = <S extends Schema.Top>(row: S) => Schema.toCodecJson(Schema.Array(row));
const readPriceApprovals = rowAs(Schema.Struct({ rows: jsonList(PriceApprovalRow) }));

const readDetails = rowsOf({
  ...QuoteRowSchema.fields,
  settingsValue: Schema.Unknown,
  approverAble: Schema.Unknown,
  breaks: jsonList(BreakRow),
  events: jsonList(QuoteEvent),
  versions: jsonList(VersionRow),
  sends: jsonList(QuoteSend),
  emails: jsonList(QuoteEmail),
  nextFollowUp: jsonList(QuoteFollowUp),
  priceApprovals: jsonList(PriceApprovalRow),
  set: Schema.Unknown,
  priceHistory: jsonList(SpecPriceHistoryRow),
  increases: jsonList(IncreaseSince),
});
const DETAIL_LISTS = `
  ${breaksJson("q.id")} AS breaks,
  ${jsonRows(
    `SELECT e.id, e.action, e.note, e.created_at AS "createdAt", e.created_by AS "createdBy",
            said_by(u.name, e.via_ai) AS "createdByName"
     FROM quote_events e LEFT JOIN auth_user u ON u.id = e.created_by
     WHERE e.quote_id = q.id`,
    "x.id",
  )} AS events,
  ${VERSIONS_JSON} AS versions,
  ${jsonRows(
    `SELECT qs.id, qs.method, qs.recipients, qs.note, qs.prices, qs.sent_at AS "sentAt",
            su.name AS "sentByName"
     FROM quote_sends qs LEFT JOIN auth_user su ON su.id = qs.sent_by
     WHERE qs.quote_id = q.id`,
    "x.id",
  )} AS sends,
  ${jsonRows(
    `SELECT es.id, es.send_id AS "sendId", es.recipients, es.cc, es.withheld, es.subject,
            es.outcome, es.detail, es.sent_at AS "sentAt", eu.name AS "sentByName"
     FROM email_sends es LEFT JOIN auth_user eu ON eu.id = es.sent_by
     WHERE es.document_type = 'quote' AND es.document_id = q.id`,
    "x.id",
  )} AS emails,
  ${jsonRows(
    `SELECT t.id AS "taskId", t.assigned_to AS "assignedTo", t.due_on::text AS "dueOn"
     FROM crm_tasks t WHERE t.quote_id = q.id AND t.completed_at IS NULL
     ORDER BY t.due_on, t.id LIMIT 1`,
    `x."taskId"`,
  )} AS "nextFollowUp",
  ${PRICE_APPROVALS_JSON} AS "priceApprovals",
  ${QUOTE_SET_JSON} AS "set",
  ${priceHistoryJson("q.id")} AS "priceHistory"`;

const SENT_HOW: Record<QuoteSendMethod, string> = {
  email: "by email",
  in_person: "in person",
  phone: "by phone",
  other: "another way",
};

const REQUOTE_REASON: Record<RequoteReason, string> = {
  pricing: "Pricing missed the mark",
  price_increase: "Price increase",
  spec_changed: "Customer changed the design or quantities",
  expired: "Quote expired",
  other: "Other",
};

const decodeQuote = Schema.decodeUnknownEffect(Quote);
const decodeSummaries = Schema.decodeUnknownEffect(Schema.Array(QuoteSummary));
const decodeSet = Schema.decodeUnknownEffect(QuoteSet);
const readIds = rowsOf({ id: Schema.Int });
const readCodeRows = rowsOf({ code: Schema.String });
const readReferences = rowsOf({ reference: Schema.String });
const readDescriptions = rowsOf({ description: Schema.String });
const readOwners = rowsOf({ customerCode: Schema.NullOr(Schema.String) });
const readOpenFollowUps = rowsOf({ taskId: Schema.Int, quoteId: Schema.Int });
const readFollowUpsDue = rowsAs(QuoteFollowUpDue);
const readSizeMatches = rowsAs(QuoteSizeMatch);
const readFilterOptions = rowAs(QuoteFilterOptions);
const readSummaryRows = rowsOf({
  kind: Schema.Literals(["open", "lost", "status"]),
  code: Schema.NullOr(Schema.String),
  description: Schema.String,
  count: Schema.Int,
  value: Schema.Number,
  weighted: Schema.Number,
  unrated: Schema.Int,
  toConvert: Schema.Int,
  expired: Schema.Int,
  awaiting: Schema.Int,
  ai: Schema.Int,
});
const isStaffEmail = Schema.is(StaffEmail);

/** Past this a typed size is a slip of the keys, and is not kept as a size. */
const MAX_SIZE_INCHES = 100_000;

/** 0 when it is not a size. */
const sixteenths = (inches: number) =>
  Number.isFinite(inches) && inches > 0 ? Math.round(inches * 16) : 0;

/** Null when the type has no size, no length and width are typed yet, or one is absurd. */
const sizeColumns = (dims: QuoteDescription["dims"]) => {
  const none = { length: null, width: null, depth: null };
  if (!dims || [dims.length, dims.width, dims.depth].some((v) => v > MAX_SIZE_INCHES)) return none;
  const size = {
    length: sixteenths(dims.length),
    width: sixteenths(dims.width),
    depth: sixteenths(dims.depth),
  };
  return size.length > 0 && size.width > 0 ? size : none;
};

const QUOTE_SUMMARY_SELECT = `
  q.id, q.quote_no AS "quoteNo", q.item_no AS "itemNo", q.item_version AS "itemVersion", q.reference,
  q.quote_type AS "quoteType",
  q.customer_code AS "customerCode", c.name AS "customerName", c.rep_code AS "repCode",
  q.title, q.your_ref AS "yourRef", q.description, q.quote_date::text AS "quoteDate",
  (q.quote_date + q.valid_days)::text AS "validUntil", q.status,
  q.approval_status AS "approvalStatus", q.approval_asked AS "approvalAsked",
  s.item_no AS "specNo", q.sales_order_no AS "salesOrderNo", q.created_at AS "createdAt",
  q.created_by AS "createdBy", cu.name AS "createdByName", cu.email AS "createdByEmail",
  coalesce(q.priced_by, q.created_by) AS "pricedBy", pu.email AS "pricedByEmail",
  q.updated_at AS "updatedAt",
  (SELECT count(*)::int FROM quotes f
    WHERE coalesce(f.family_id, f.id) = coalesce(q.family_id, q.id)) AS "versionCount",
  (SELECT count(*)::int FROM quotes f
    WHERE coalesce(f.family_id, f.id) = coalesce(q.family_id, q.id)
      AND f.quote_no <= q.quote_no) AS "versionNo",
  (SELECT f.reference FROM quotes f WHERE f.requote_of_id = q.id AND ${wentOutSql("f")}
    ORDER BY f.quote_no LIMIT 1) AS "replacedBy",
  q.cost_missing AS "costMissing",
  q.win_rating_pct AS "winRatingPct", q.lost_reason_code AS "lostReasonCode",
  coalesce(nullif(lr.description, ''), q.lost_reason_code) AS "lostReason",
  ${aiUnreviewedSql("q")} AS "aiUnreviewed",
  q.rebuild_spec_version_id IS NOT NULL AS "rebuildsItem",
  item_flag_ids(q.spec_id, q.quote_type) AS "flagIds"`;

const QUOTE_SELECT = `
  ${QUOTE_SUMMARY_SELECT},
  c.currency_code AS "customerCurrency", q.contact_id AS "contactId", q.valid_days AS "validDays", q.lost_note AS "lostNote",
  q.sent_at AS "sentAt", q.inputs, q.results,
  q.price_overrides AS "priceOverrides", q.fx_usdcad::float8 AS "fxUSDCAD",
  q.usd_sell::float8 AS "usdSell", q.customer_notes AS "customerNotes",
  q.internal_notes AS "internalNotes", q.notes_doc AS "notesDoc", q.spec_id AS "specId",
  q.quote_request_id AS "quoteRequestNo", q.new_die_needed AS "newDieNeeded", q.new_plate_needed AS "newPlateNeeded",
  q.new_plate_colours AS "newPlateColours",
  (q.approval_status = 'approved' AND q.approved_without_cost) AS "approvedWithoutCost",
  (SELECT qr.intake FROM quote_requests qr WHERE qr.id = q.quote_request_id) AS "askedIntake",
  ap.rep_code AS "authorRepCode", coalesce(ar.attributes->>'phone', '') AS "authorPhone",
  q.updated_by AS "updatedBy", q.family_id AS "familyId",
  (SELECT r.reference FROM quotes r WHERE r.id = q.requote_of_id) AS "requoteOf",
  q.our_ref AS "ourRef", q.join_type AS join, q.printed,
  q.price_unit AS "priceUnit", q.ship_to_address_id AS "shipToAddressId",
  q.copy_hidden_quantities::float8[] AS "hiddenQuantities",
  q.copy_show_delivered AS "showDelivered", q.copy_prices AS "copyPrices", q.copy_note AS "copyNote",
  q.copy_attention AS attention, q.copy_special_instructions AS "specialInstructions",
  q.copy_approved_by AS "approvedBy", q.pallet_price::float8 AS "palletPrice",
  q.pallet_size AS "palletSize", c.classification_code AS "classificationCode",
  q.own_terms AS "ownTerms", q.sent_terms AS "sentTerms", q.min_order_qty AS "minOrderQty",
  q.reorder_frequency AS "reorderFrequency", q.lead_time_days AS "leadTimeDays",
  q.rebuild_spec_version_id AS "rebuildVersionId", rs.item_no AS "rebuildSpecNo",
  rv.version_no AS "rebuildVersionNo", q.rebuild_notes AS "rebuildNotes",
  ${aiSelect("q")}`;

const QUOTE_FROM = `
  quotes q
  LEFT JOIN customers c ON c.code = q.customer_code
  LEFT JOIN specs s ON s.id = q.spec_id
  LEFT JOIN auth_user cu ON cu.id = q.created_by
  LEFT JOIN auth_user pu ON pu.id = coalesce(q.priced_by, q.created_by)
  LEFT JOIN reference_codes lr ON lr.kind = 'lost_reason' AND lr.code = q.lost_reason_code`;
const QUOTE_ROW_FROM = `${QUOTE_FROM}
  LEFT JOIN staff_preferences ap ON ap.user_id = q.created_by
  LEFT JOIN reference_codes ar ON ar.kind = 'rep' AND ar.code = ap.rep_code
  LEFT JOIN spec_versions rv ON rv.id = q.rebuild_spec_version_id
  LEFT JOIN specs rs ON rs.id = rv.spec_id`;

/** One replaced by a newer version waits for nothing: that version is converted. */
export const AWAITS_CONVERSION = `(q.status = 'won' AND q.spec_id IS NULL
  AND NOT ${replacedSql("q")})`;

/** The price a closed row of the list shows: the one at the smallest quantity. */
const MIN_BREAK_JOIN = `
  LEFT JOIN LATERAL (
    SELECT qb.quantity, qb.unit_price, qb.margin_pct, qb.total
    FROM quote_breaks qb WHERE qb.quote_id = q.id
    ORDER BY qb.quantity, qb.seq LIMIT 1
  ) mb ON true`;
const minBreakOf = (row: PageRow) => breaksByQuantity(row.breaks)[0];

/** A quote with no price yet, or no cost, shows none. */
const HAS_MARGIN = "(mb.unit_price > 0 AND NOT q.cost_missing)";
const marginOf = (row: PageRow) => {
  const min = minBreakOf(row);
  return min && min.unitPrice > 0 && !row.costMissing ? min.marginPct : null;
};
const unpricedLast: SortKey<PageRow> = blankLast(
  "coalesce(mb.unit_price, 0) = 0",
  (r) => (minBreakOf(r)?.unitPrice ?? 0) === 0,
);

/**
 * Before the quote number. `mb` is `MIN_BREAK_JOIN`, `ask` what the request asks of the row
 * (`page`).
 */
const quoteSortKeys: Record<QuoteSort, ReadonlyArray<SortKey<PageRow>>> = {
  reference: [],
  customer: wordKeys("coalesce(c.name, '')", (r) => r.customerName ?? ""),
  title: wordKeys("q.title", (r) => r.title),
  quoteType: [{ sql: "q.quote_type", type: "text", value: (r) => r.quoteType }],
  minQty: [
    blankLast("mb.quantity IS NULL", (r) => minBreakOf(r) === undefined),
    {
      sql: "coalesce(mb.quantity, 0)",
      type: "numeric",
      value: (r) => minBreakOf(r)?.quantity ?? 0,
    },
  ],
  unitPrice: [
    unpricedLast,
    {
      sql: "coalesce(mb.unit_price, 0)",
      type: "numeric",
      value: (r) => minBreakOf(r)?.unitPrice ?? 0,
    },
  ],
  margin: [
    blankLast(`NOT coalesce(${HAS_MARGIN}, false)`, (r) => marginOf(r) === null),
    {
      sql: `CASE WHEN ${HAS_MARGIN} THEN mb.margin_pct ELSE 0 END`,
      type: "numeric",
      value: (r) => marginOf(r) ?? 0,
    },
  ],
  total: [
    unpricedLast,
    { sql: "coalesce(mb.total, 0)", type: "numeric", value: (r) => minBreakOf(r)?.total ?? 0 },
  ],
  winRating: [
    blankLast(
      "q.status NOT IN ('draft', 'sent') OR q.win_rating_pct IS NULL",
      (r) => !isOpen(r) || r.winRatingPct === null,
    ),
    { sql: "coalesce(q.win_rating_pct, 0)", type: "int", value: (r) => r.winRatingPct ?? 0 },
  ],
  status: [{ sql: "q.status", type: "text", value: (r) => r.status }],
  approval: [
    {
      sql: "CASE WHEN q.approval_status = 'none' AND ask.needs THEN 'needs' ELSE q.approval_status END",
      type: "text",
      value: (r) => (r.approvalStatus === "none" && r.needs ? "needs" : r.approvalStatus),
    },
  ],
  quoteDate: [{ sql: "q.quote_date", type: "date", value: (r) => r.quoteDate }],
  author: wordKeys(
    "coalesce(cu.name, q.created_by, '')",
    (r) => r.createdByName ?? r.createdBy ?? "",
  ),
};
const quoteNoKey: SortKey<PageRow> = { sql: "q.quote_no", type: "int", value: (r) => r.quoteNo };
const exactFirst: SortKey<PageRow> = {
  sql: "ask.exact",
  type: "boolean",
  value: (r) => r.exact,
  desc: true,
};
const newestFirst: SortKey<PageRow> = { sql: "q.id", type: "int", value: (r) => r.id, desc: true };
const MIN_BREAK_SORTS: ReadonlySet<QuoteSort> = new Set(["minQty", "unitPrice", "margin", "total"]);

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const isOpen = (quote: { readonly status: QuoteStatus }) =>
  quote.status === "draft" || quote.status === "sent";

const copyOf = (row: QuoteRow) => ({
  ...Struct.pick(row, Struct.keys(Struct.omit(QuoteCopy.fields, ["prices", "note"]))),
  prices: row.copyPrices,
  note: row.copyNote,
});

const NOBODYS = {
  ourRef: "",
  yourRef: "",
  shipToAddressId: null,
  note: "",
  attention: "",
  specialInstructions: "",
  approvedBy: "",
} satisfies QuoteCopyPatch;

const defaultPallet = ({ settings }: QuotingContext) => ({
  palletPrice: defaultPalletPrice(settings.palletPrices),
  palletSize: defaultPalletSize(settings.palletPrices),
});

const orderingOf = (row: QuoteRow): ItemOrdering => ({
  minQty: row.minOrderQty,
  reorderFrequency: row.reorderFrequency,
  leadTimeDays: row.leadTimeDays,
});
const orderingColumns = (o: ItemOrdering) => ({
  min_order_qty: o.minQty,
  reorder_frequency: o.reorderFrequency.trim(),
  lead_time_days: o.leadTimeDays,
});

const notesDocOf = (row: QuoteRow): ReadonlyArray<QuoteNoteBlock> =>
  Array.isArray(row.notesDoc) ? row.notesDoc : [];

export const rebuildOf = (row: QuoteRow): Quote["rebuild"] =>
  row.rebuildSpecNo === null || row.rebuildVersionNo === null
    ? null
    : { specNo: row.rebuildSpecNo, versionNo: row.rebuildVersionNo, notes: row.rebuildNotes };

const isUnchecked = (row: QuoteRow) => row.aiSourceFile !== null && row.aiReviewedAt === null;

/** Text trimmed; hidden quantities to the cent. */
const copyColumns = (patch: QuoteCopyPatch) =>
  onlyGiven({
    our_ref: patch.ourRef?.trim(),
    your_ref: patch.yourRef?.trim(),
    join_type: patch.join?.trim(),
    printed: patch.printed?.trim(),
    copy_note: patch.note?.trim(),
    copy_attention: patch.attention?.trim(),
    copy_special_instructions: patch.specialInstructions?.trim(),
    copy_approved_by: patch.approvedBy?.trim(),
    // No pallet charge names no pallet.
    pallet_size: patch.palletSize?.trim() ?? (patch.palletPrice === null ? "" : undefined),
    pallet_price: patch.palletPrice == null ? patch.palletPrice : r2(patch.palletPrice),
    price_unit: patch.priceUnit,
    ship_to_address_id: patch.shipToAddressId,
    copy_show_delivered: patch.showDelivered,
    copy_prices: patch.prices,
    copy_hidden_quantities:
      patch.hiddenQuantities &&
      [...new Set(patch.hiddenQuantities.map((q) => Math.round(q * 100) / 100))]
        .sort((a, b) => a - b)
        // As strings: the client refuses an array that mixes whole and decimal numbers.
        .map(String),
  });

const overridesOf = (v: unknown): Record<string, number> =>
  Object.fromEntries(
    Object.entries(isRecord(v) ? v : {}).filter(
      (entry): entry is [string, number] =>
        typeof entry[1] === "number" && Number.isFinite(entry[1]) && entry[1] > 0,
    ),
  );

/** All but those left off the quote (its Send ticks). */
const breaksSent = <B extends { readonly quantity: number }>(
  breaks: ReadonlyArray<B>,
  quote: { readonly hiddenQuantities: ReadonlyArray<number> },
): ReadonlyArray<B> =>
  breaks.filter((b) => !quote.hiddenQuantities.some((h) => sameQuantity(h, b.quantity)));

/**
 * The quote's second prices when the customer's copy gives only those (a partition quoted the other
 * way).
 */
const pricesSent = (
  breaks: ReadonlyArray<BreakRow>,
  quote: Pick<QuoteRow, "copyPrices" | "hiddenQuantities" | "results">,
) => {
  const other = quote.copyPrices === "other" ? storedOtherPrice(quote.results) : null;
  return breaksSent(breaks, quote).map((b) => {
    const { quantity, unitPrice, total } = (other && otherWayBreak(other, b)) ?? b;
    return { quantity, unitPrice, total };
  });
};

const askedOf = (intake: unknown) => {
  const text = (key: string) =>
    isRecord(intake) && typeof intake[key] === "string" ? intake[key].trim() : "";
  const asked = { board: text("board"), print: text("print") };
  return asked.board === "" && asked.print === "" ? null : asked;
};

const missingCostOf = (row: QuoteRow, breaks: ReadonlyArray<{ readonly quantity: number }>) =>
  missingCostReason(
    row.results,
    breaksSent(breaks, row).map((b) => b.quantity),
  );

/**
 * The quantities whose typed price a new set of breaks does not give to the cent it stood at: a
 * price somebody typed is what the customer was, or will be, quoted.
 */
const typedPricesMoved = (
  before: ReadonlyArray<BreakRow>,
  after: ReadonlyArray<PricedBreak>,
): ReadonlyArray<number> => {
  const same = (a: number, b: number) => Math.abs(a - b) < 1e-6;
  return before
    .filter(
      (b) =>
        b.priceOverride &&
        !after.some(
          (a) =>
            sameQuantity(a.quantity, b.quantity) &&
            same(a.unitPrice, b.unitPrice) &&
            same(a.total, b.total),
        ),
    )
    .map((b) => b.quantity);
};
const quantitiesText = (quantities: ReadonlyArray<number>) => quantities.map(intText).join(", ");
const typedMovedMessage = (quantities: ReadonlyArray<number>) =>
  `The price typed at ${quantitiesText(quantities)} would change, so the quote stays as it is`;

/** What a non-approver's save is compared on. */
const priceSignature = (
  inputs: unknown,
  overrides: Record<string, number>,
  breaks: ReadonlyArray<{ readonly quantity: number; readonly unitPrice: number }>,
  rates: QuoteRates | null,
) =>
  canonical({
    inputs,
    overrides: typedPrices(overrides),
    prices: breaks.map((b) => [b.quantity, b.unitPrice]),
    // The selling divisor moves the customer's US$ price without moving a CA$ one.
    rates,
  });

interface AskedFor {
  readonly intake: QuoteIntake;
  readonly quantities: ReadonlyArray<number>;
}

/** As stored (null on a quote from before quotes kept them). */
interface SavedRates {
  readonly fxUSDCAD: number | null;
  readonly usdSell: number | null;
  /** Whose quote it is, for the board supplier preferred for them. */
  readonly customerCode?: string | null;
}

const savedRatesOf = (q: SavedRates): QuoteRates | null =>
  q.fxUSDCAD === null || q.usdSell === null ? null : { fxUSDCAD: q.fxUSDCAD, usdSell: q.usdSell };

/**
 * A won quote may still turn out not to be won; once converted it stays won. One marked lost or won
 * by mistake goes back to where it was.
 */
const transitions: Record<QuoteStatus, ReadonlyArray<QuoteStatus>> = {
  draft: ["sent", "won", "lost"],
  sent: ["won", "lost", "draft"],
  lost: ["draft", "sent"],
  won: ["sent", "lost", "draft"],
};

/** docs/quote-import.md. */
interface OldQuoteInput {
  readonly itemNo: string;
  readonly customerCode: string;
  readonly title: string;
  readonly yourRef: string;
  readonly quoteDate: string | null;
  readonly customerNotes: string;
  readonly aiConversion: AiConversionInput;
  readonly convertedAt?: Date;
  readonly shape: OldQuoteShape;
}

interface ItemRebuildDraft {
  readonly itemNo: string;
  readonly specId: number;
  readonly versionId: number;
  readonly item: string;
  readonly customerCode: string;
  readonly contactId: number | null;
  readonly title: string;
  readonly copy: QuoteCopyPatch;
  readonly ordering: ItemOrdering;
  readonly quoteType: QuoteTypeId;
  readonly inputs: BaseInputs;
  /** The item was never quoted: it starts at the margin a new quote does. */
  readonly newlyPriced: boolean;
  readonly notes: ReadonlyArray<string>;
}

const NOT_NEEDED = "It no longer needs approval";

const answerText = (
  what: string,
  by: { readonly name: string; readonly email: string },
  note: string,
) => `${what} by ${by.name || by.email}${note ? `: ${note}` : ""}`;

const saying = (parts: ReadonlyArray<string | null | undefined>, between = ": ") =>
  parts.filter(Boolean).join(between);

const refused = (row: QuoteRow, message: string) => invalidState("Quote", row.reference, message);

interface LockedQuote {
  readonly row: QuoteRow;
  readonly breaks: ReadonlyArray<BreakRow>;
  readonly rules: ApprovalRules;
  readonly needsApproval: boolean;
  /** The approver's answer to each price; empty unless it was approved price by price. */
  readonly priceApprovals: ReadonlyArray<PriceApprovalRow>;
}

const isHeld = (rules: ApprovalRules, row: SummaryRow, breaks: ReadonlyArray<BreakRow>) =>
  needsApproval(rules, { ...row, ...worthOf(breaks) });

/** Not to be sent, won or converted. */
export const refusedQuantities = (
  locked: Pick<LockedQuote, "priceApprovals">,
): ReadonlyArray<number> => locked.priceApprovals.filter((a) => !a.approved).map((a) => a.quantity);

type Sent = Payloads<typeof QuoteRpcs>;

interface QuoteSending {
  readonly quoteNo: number;
  readonly method: QuoteSendMethod;
  readonly recipients: ReadonlyArray<string>;
  readonly note: string;
}

/**
 * Every write runs the engine against today's settings, rate tables and price books and stores the
 * inputs, the results and one `quote_breaks` row per column.
 */
export class QuoteRepo extends Context.Service<QuoteRepo>()("rl-one/quoting/QuoteRepo", {
  make: Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const sequences = yield* Sequences;
    const references = yield* References;
    const engines = yield* QuoteEngines;
    const itemNumbers = yield* ItemNumbers;
    const setup = yield* QuotingSetupRepo;
    const notices = yield* TaskNotices;
    const approvals = yield* ApprovalNotices;
    const requestNotices = yield* QuoteRequestNotices;

    const selectRow = sql.literal(`SELECT ${QUOTE_SELECT}`);
    const rowFrom = sql.literal(`FROM ${QUOTE_ROW_FROM}`);
    const from = sql.literal(QUOTE_FROM);
    const summaryColumns = sql.literal(`${QUOTE_SUMMARY_SELECT}, ${breaksJson("q.id")} AS breaks`);
    const rulesColumns = sql.literal(RULES_COLUMNS);
    const unchecked = sql.literal(aiUnreviewedSql("q"));

    const rulesNow = readApprovalRules(sql);
    const held = (rules: ApprovalRules) => needsApprovalSql(sql, rules);

    const breaksOf = (ids: ReadonlyArray<number>) =>
      sql`
          SELECT ${sql.literal(BREAK_COLUMNS)} FROM quote_breaks qb
          WHERE ${sql.in("quote_id", ids)} ORDER BY quote_id, seq
        `.pipe(readBreaks);

    const summaryFields = (
      row: SummaryRow,
      breaks: ReadonlyArray<BreakRow>,
      rules: ApprovalRules,
      /** The quantities whose margin is not known; every one when only the quote says so. */
      unknown: ReadonlyArray<number> | "all" = "all",
    ) => ({
      ...row,
      needsApproval: isHeld(rules, row, breaks),
      breaks: breaks.map((b) => ({
        ...b,
        marginPct:
          row.costMissing && (unknown === "all" || unknown.some((q) => sameQuantity(q, b.quantity)))
            ? null
            : b.marginPct,
      })),
      topTotal: Math.max(0, ...breaks.map((b) => b.total)),
      minMarginPct:
        breaks.length === 0 || row.costMissing ? null : Math.min(...breaks.map((b) => b.marginPct)),
    });

    const findRow = (quoteNo: number, lock = false) =>
      sql`${selectRow} ${rowFrom} WHERE q.quote_no = ${quoteNo} ${lock ? sql`FOR UPDATE OF q` : sql``}`.pipe(
        readQuoteRows,
        oneOr(notFound("Quote", quoteNo)),
        Effect.withSpan("QuoteRepo.findRow"),
      );

    /**
     * Decided whenever the quote is locked to be saved, sent or converted, not when it was started:
     * a requote begun before the original was ordered must not bill the same die again, and one
     * whose order was cancelled must.
     */
    const settleTooling = Effect.fn("QuoteRepo.settleTooling")(function* (row: QuoteRow) {
      const now = yield* toolingSettledNow(sql, row);
      if (now === null) return row;
      const settled = withSettled(row, now);
      yield* sql`
          UPDATE quotes
          SET inputs = ${JSON.stringify(settled.inputs)}::jsonb,
              results = ${JSON.stringify(settled.results)}::jsonb,
              new_die_needed = ${settled.newDieNeeded},
              new_plate_needed = ${settled.newPlateNeeded}
          WHERE id = ${row.id}
        `.pipe(Effect.orDie);
      const { paid, again } = now;
      // Another order may have taken over from the one that stopped paying.
      const back = again?.labels.filter((label) => !paid?.labels.includes(label)) ?? [];
      if (again !== null && back.length > 0) {
        yield* event(
          row.id,
          "tooling_billed_again",
          `${back.join(", ")}: order ${again.orderNo} ${
            again.cancelled ? "was cancelled" : "no longer charges for it"
          }, so billed here`,
        );
      }
      if (paid !== null) {
        yield* event(
          row.id,
          "tooling_paid",
          `${paid.labels.join(", ")}: paid on order ${paid.orderNo}, so not billed again`,
        );
      }
      return settled;
    });

    const get = Effect.fn("QuoteRepo.get")(function* (quoteNo: number) {
      const user = yield* CurrentUser;
      const found = yield* sql`
          ${selectRow}, ${rulesColumns}, ${sql.literal(DETAIL_LISTS)},
                 ${increasesOf(sql, sql`q.customer_code`)} AS increases
          ${rowFrom} WHERE q.quote_no = ${quoteNo}
        `.pipe(readDetails, oneOr(notFound("Quote", quoteNo)));
      // What an order pays for now shows before anyone saves the quote (`lock`).
      const settled = yield* toolingSettledNow(sql, found);
      const row = settled === null ? found : withSettled(found, settled);
      const { breaks, increases, priceHistory } = row;
      const rules = yield* rulesFrom(row);
      const approver = actsAsApprover(rules, user);
      const approved = row.approvalStatus === "approved";
      const summary = summaryFields(
        row,
        breaks,
        rules,
        unpricedColumns(row.results).map((c) => c.qty),
      );
      return yield* decodeQuote({
        ...row,
        ...summary,
        breaks: summary.breaks.map((b) => ({
          ...b,
          atMinimum: savedAtMinimum(row.results, row.priceOverrides, b),
        })),
        author:
          row.createdBy === null || row.createdBy === IMPORT_USER.id
            ? null
            : {
                name: row.createdByName ?? "",
                email: row.createdByEmail ?? "",
                repCode: row.authorRepCode,
                phone: row.authorPhone,
              },
        costMissingWhy: missingCostOf(row, breaks),
        asked: askedOf(row.askedIntake),
        priceOverrides: overridesOf(row.priceOverrides),
        notesDoc: notesDocOf(row),
        tooling: toolingOf(row),
        copy: copyOf(row),
        sentTerms: row.status === "draft" ? null : row.sentTerms,
        ordering: orderingOf(row),
        rebuild: rebuildOf(row),
        versions: row.versions.map((v) => ({ ...v, prices: pricesSent(v.breaks, v) })),
        // Except an old quote read in from its letter: it holds the letter's prices, so its
        // customer's increases since still count.
        priceIncreaseSince:
          row.status === "draft" && row.aiSourceFile === null
            ? null
            : compoundedSince(increases, row.quoteDate),
        followUp: row.nextFollowUp[0] ?? null,
        priceApprovals: approved ? row.priceApprovals : [],
        canTakeBackApproval:
          approved && isHeld(rules, { ...row, approvalStatus: "submitted" }, breaks) && approver,
        canApprove: summary.needsApproval && approver,
        aiConversion: aiConversionOf(row),
        lastPriced: lastPricedOf(priceHistory, increases),
      }).pipe(Effect.orDie);
    });

    /** Each type keeps its die in one of three places in its inputs. */
    const writtenOn = (pattern: string, contacts: boolean) =>
      sql.or([
        sql`q.inputs ->> 'dieRef' ILIKE ${pattern}`,
        sql`q.inputs -> 'die' ->> 'number' ILIKE ${pattern}`,
        sql`q.inputs -> 'dieCut' -> 'die' ->> 'number' ILIKE ${pattern}`,
        // As quotes saved before a die could have a number and a cost keep it.
        sql`q.inputs -> 'die' ->> 'existingId' ILIKE ${pattern}`,
        sql`q.inputs -> 'dieCut' -> 'die' ->> 'existingId' ILIKE ${pattern}`,
        sql`q.customer_notes ILIKE ${pattern}`,
        sql`q.internal_notes ILIKE ${pattern}`,
        ...(contacts
          ? [
              sql`q.copy_attention ILIKE ${pattern}`,
              sql`q.contact_id IN (SELECT ct.id FROM contacts ct
                                     WHERE concat_ws(' ', ct.forename, ct.surname) ILIKE ${pattern})`,
            ]
          : []),
      ]);

    /** A tray quoted as Custom is still found under trays until somebody moves it. */
    const ofTypes = (types: ReadonlyArray<QuoteTypeId> | undefined) => {
      if (!types?.length) return undefined;
      const styles = types.flatMap(customStylesOf);
      return styles.length === 0
        ? sql`q.quote_type IN ${sql.in(types)}`
        : sql`(q.quote_type IN ${sql.in(types)}
                 OR (q.quote_type = 'custom' AND q.inputs ->> 'style' IN ${sql.in(styles)}))`;
    };

    /**
     * With today's approval `rules`, the filters that turn on them are conditions too; without, the
     * caller checks each row.
     */
    const filterWhere = (filter: QuoteFilter, user: StaffUser, rules?: ApprovalRules) => {
      const search = filter.search?.trim();
      // CPP1001.1, CPP1001, or 1001.
      const number = search ? /^([A-Za-z]{2,5})?0*(\d{1,9})(\.\d{1,3})?$/.exec(search) : null;
      const exact = !number
        ? sql`false`
        : number[1]
          ? sql`upper(q.reference) = ${search!.toUpperCase()}`
          : sql`(q.reference ~ ${`^[A-Z]*0*${number[2]}${(number[3] ?? "").replace(".", "\\.")}$`})`;
      const where = sql.and(
        given(
          filter.status !== undefined && sql`q.status = ${filter.status}`,
          filter.approvalStatus !== undefined && sql`q.approval_status = ${filter.approvalStatus}`,
          filter.customerCode !== undefined && sql`q.customer_code = ${filter.customerCode}`,
          filter.quoteType !== undefined && ofTypes([filter.quoteType]),
          filter.mine &&
            sql`(q.created_by = ${user.id}
                   OR EXISTS (SELECT 1 FROM quotes f
                              JOIN quote_requests qr ON qr.id = f.quote_request_id
                              WHERE qr.created_by = ${user.id}
                                AND coalesce(f.family_id, f.id) = coalesce(q.family_id, q.id)))`,
          filter.awaitingMyApproval &&
            sql`q.approval_status = 'submitted' AND q.status IN ('draft', 'sent')`,
          filter.from !== undefined && sql`q.quote_date >= ${filter.from}::date`,
          filter.to !== undefined && sql`q.quote_date <= ${filter.to}::date`,
          (filter.wonFrom !== undefined || filter.wonTo !== undefined) &&
            wonBetween(sql, filter.wonFrom, filter.wonTo),
          filter.expired &&
            sql`q.status IN ('draft', 'sent')
                  AND q.quote_date + q.valid_days < ${businessDate()}::date`,
          filter.lostReasonCode !== undefined &&
            sql`q.status = 'lost' AND q.lost_reason_code = ${filter.lostReasonCode}`,
          filter.specNo !== undefined &&
            sql`q.spec_id = (SELECT id FROM specs WHERE item_no = ${filter.specNo})`,
          filter.aiUnreviewed !== undefined &&
            (filter.aiUnreviewed ? unchecked : sql`NOT ${unchecked}`),
          filter.readyToSend &&
            sql`q.status = 'draft' AND q.approval_status IN ('none', 'approved')
                  AND NOT ${unchecked}`,
          rules && filter.awaitingMyApproval && held(rules),
          filter.awaitingConversion && sql.literal(AWAITS_CONVERSION),
          rules && filter.readyToSend && sql`(NOT ${held(rules)} AND ${topTotalSql(sql)} > 0)`,
          search &&
            sql`(${exact}
                   OR q.reference ILIKE ${`${search.replace(/[\\%_]/g, "\\$&")}%`}
                   OR ${containsSized(sql, "q.title", search)}
                   OR ${containsSized(sql, "q.description", search)}
                   OR ${isSizeTyped(sql, "q", search)}
                   OR q.your_ref ILIKE ${containsPattern(search)}
                   OR ${writtenOn(containsPattern(search), seesContacts(user))}
                   OR ${customerMatches(sql, "q.customer_code", containsPattern(search))})`,
        ),
      );
      return { where, number, exact };
    };

    const list = Effect.fn("QuoteRepo.list")(function* (filter: QuoteFilter) {
      const user = yield* CurrentUser;
      const { where, number, exact } = filterWhere(filter, user);
      const order = sql`${number ? sql`${exact} DESC,` : sql``} q.id DESC`;
      const [found] = yield* sql`
          SELECT ${rulesColumns},
                 coalesce((SELECT json_agg(x ORDER BY x.ord) FROM (
                   SELECT ${summaryColumns}, row_number() OVER (ORDER BY ${order}) AS ord
                   FROM ${from} WHERE ${where}
                   ORDER BY ${order} LIMIT ${QUOTE_LIST_LIMIT}
                 ) x), '[]'::json) AS rows
        `.pipe(Effect.orDie);
      const rules = yield* rulesFrom(found!);
      if (filter.awaitingMyApproval && !actsAsApprover(rules, user)) return [];
      const rows = yield* decodeJsonListRows(found!.rows);
      return yield* decodeSummaries(
        rows
          .map((row) => summaryFields(row, row.breaks, rules))
          .filter(
            (q) =>
              (!filter.awaitingMyApproval || q.needsApproval) &&
              (!filter.readyToSend || (!q.needsApproval && q.topTotal > 0)),
          ),
      ).pipe(Effect.orDie);
    });

    /**
     * Each size within a tolerance of the one given, closest first. A quote a requote replaced is
     * left out.
     */
    const searchBySize = (query: Sent["searchQuotesBySize"]) => {
      const paging = pageOf(query);
      const tolerance = query.tolerance16ths ?? SPEC_SIZE_TOLERANCE_16THS;
      const near = (column: string, size: number) =>
        sql`${sql.literal(column)} BETWEEN ${size}::int - ${tolerance}::int
                                       AND ${size}::int + ${tolerance}::int`;
      const where = given(
        near("q.length_16ths", query.length16ths),
        near("q.width_16ths", query.width16ths),
        near("q.depth_16ths", query.depth16ths),
        sql`q.spec_id IS NULL`,
        sql`NOT ${sql.literal(replacedSql("q"))}`,
        query.customerCode !== undefined && sql`q.customer_code = ${query.customerCode}`,
      );
      return sql`
          SELECT q.quote_no AS "quoteNo", q.reference, q.quote_type AS "quoteType",
                 q.customer_code AS "customerCode", c.name AS "customerName",
                 q.title, q.your_ref AS "yourRef", q.description,
                 q.quote_date::text AS "quoteDate", q.status,
                 q.length_16ths AS "length16ths", q.width_16ths AS "width16ths",
                 q.depth_16ths AS "depth16ths",
                 (abs(q.length_16ths - ${query.length16ths}::int)
                  + abs(q.width_16ths - ${query.width16ths}::int)
                  + abs(q.depth_16ths - ${query.depth16ths}::int)) AS "difference16ths"
          FROM quotes q
          LEFT JOIN customers c ON c.code = q.customer_code
          WHERE ${sql.and(where)}
          ORDER BY "difference16ths", q.id DESC
          LIMIT ${paging.limit} OFFSET ${paging.offset}
        `.pipe(readSizeMatches, Effect.withSpan("QuoteRepo.searchBySize"));
    };

    /** The caller checks who may sort by what. */
    const page = Effect.fn("QuoteRepo.page")(function* (input: PageQuotesInput) {
      const user = yield* CurrentUser;
      const { approvals, sort } = input;
      const rules =
        input.awaitingMyApproval ||
        input.readyToSend ||
        approvals?.length ||
        sort?.by === "approval"
          ? yield* rulesNow
          : undefined;
      if (input.awaitingMyApproval && rules && !actsAsApprover(rules, user)) {
        return { rows: [], next: null };
      }
      const { where, number, exact } = filterWhere(input, user, rules);
      // One that rebuilds an item may keep the item's prices, so it is held for nobody until
      // it is submitted (`quoteStanding` on the web).
      const needs = rules
        ? sql`(${held(rules)} AND q.rebuild_spec_version_id IS NULL)`
        : sql`false`;
      const keys = sort
        ? [...quoteSortKeys[sort.by], quoteNoKey]
        : number
          ? [exactFirst, newestFirst]
          : [newestFirst];
      const paging = keysetPage(sql, keys, {
        after: input.after,
        limit: input.limit,
        flip: sort?.desc ?? false,
      });
      const oneOf = (column: string, values: ReadonlyArray<string> | undefined) =>
        values?.length && sql`${sql.literal(column)} IN ${sql.in(values)}`;
      const source = sql`${from}
          ${sort && MIN_BREAK_SORTS.has(sort.by) ? sql.literal(MIN_BREAK_JOIN) : sql``}
          CROSS JOIN LATERAL (SELECT ${exact} AS exact, ${needs} AS needs) ask`;
      // Which quotes first, then those few in full, so a long list costs little more than a short
      // one.
      const [found] = yield* sql`
          WITH listed AS MATERIALIZED (
            SELECT q.id FROM ${source}
            WHERE ${sql.and(
              given(
                where,
                oneOf("q.status", input.statuses),
                ofTypes(input.quoteTypes),
                oneOf("coalesce(q.customer_code, '')", input.customerCodes),
                oneOf("coalesce(c.rep_code, '')", input.repCodes),
                oneOf("coalesce(q.created_by, '')", input.authors),
                approvals?.length &&
                  sql`CASE WHEN q.approval_status = 'none' AND ${needs} THEN 'needs'
                      ELSE q.approval_status END IN ${sql.in(approvals)}`,
                paging.where,
              ),
            )}
            ORDER BY ${paging.orderBy} LIMIT ${paging.limit}
          )
          SELECT ${rulesColumns},
                 coalesce((SELECT json_agg(x ORDER BY x.ord) FROM (
                   SELECT ${summaryColumns}, ask.exact, ask.needs,
                          row_number() OVER (ORDER BY ${paging.orderBy}) AS ord
                   FROM ${source} WHERE q.id IN (SELECT id FROM listed)
                 ) x), '[]'::json) AS rows
        `.pipe(Effect.orDie);
      const today = yield* rulesFrom(found!);
      const { rows, next } = paging.page(yield* decodeJsonPageRows(found!.rows));
      const shown = rows.map((row) => summaryFields(row, row.breaks, today));
      return { rows: yield* decodeSummaries(shown).pipe(Effect.orDie), next };
    });

    const filterOptions = () =>
      sql`
          SELECT
            ${sql.literal(
              jsonRows(
                `SELECT c.code, c.name FROM customers c
                 WHERE EXISTS (SELECT 1 FROM quotes q WHERE q.customer_code = c.code)`,
                "x.name, x.code",
              ),
            )} AS customers,
            ${sql.literal(
              jsonRows(
                `SELECT r.rep_code AS code, coalesce(nullif(rc.description, ''), r.rep_code) AS name
                 FROM (SELECT DISTINCT c.rep_code FROM customers c
                       WHERE c.rep_code IS NOT NULL
                         AND EXISTS (SELECT 1 FROM quotes q WHERE q.customer_code = c.code)) r
                 LEFT JOIN reference_codes rc ON rc.kind = 'rep' AND rc.code = r.rep_code`,
                "x.name, x.code",
              ),
            )} AS reps,
            ${sql.literal(
              jsonRows(
                `SELECT u.id, coalesce(nullif(u.name, ''), u.email) AS name FROM auth_user u
                 WHERE EXISTS (SELECT 1 FROM quotes q WHERE q.created_by = u.id)`,
                "x.name, x.id",
              ),
            )} AS authors
        `.pipe(readFilterOptions, Effect.withSpan("QuoteRepo.filterOptions"));

    const summarize = Effect.fn("QuoteRepo.summarize")(function* (filter: QuoteFilter) {
      const user = yield* CurrentUser;
      const rules =
        user.can("quotes.approve") || filter.awaitingMyApproval || filter.readyToSend
          ? yield* rulesNow
          : undefined;
      const approver = rules !== undefined && actsAsApprover(rules, user);
      const { where: matches } = filterWhere(filter, user, rules);
      const where = filter.awaitingMyApproval && !approver ? sql`false` : matches;
      const awaiting = approver
        ? sql`(q.approval_status = 'submitted' AND ${held(rules)})`
        : sql`false`;
      // Sent quotes not replaced by a requote, each worth its largest break. A quote expires after
      // its valid-until date.
      const rows = yield* sql`
          WITH m AS (
            SELECT q.status, q.win_rating_pct AS rating, q.lost_reason_code AS code,
                   lr.description AS "codeDescription",
                   coalesce((SELECT max(qb.total) FROM quote_breaks qb WHERE qb.quote_id = q.id),
                            0)::float8 AS top,
                   ${sql.literal(replacedSql("q"))} AS replaced,
                   ${sql.literal(AWAITS_CONVERSION)} AS convert,
                   q.quote_date + q.valid_days < ${businessDate()}::date AS expired,
                   ${awaiting} AS awaiting, ${unchecked} AS ai
            FROM ${from} WHERE ${where}
          )
          SELECT 'open' AS kind, NULL::text AS code, '' AS description, count(*)::int AS count,
                 coalesce(sum(top), 0)::float8 AS value,
                 coalesce(sum(top * rating / 100.0), 0)::float8 AS weighted,
                 (count(*) FILTER (WHERE rating IS NULL))::int AS unrated, 0 AS "toConvert", 0 AS expired,
                 0 AS awaiting, 0 AS ai
          FROM m WHERE status = 'sent' AND NOT replaced
          UNION ALL
          SELECT 'lost', code, coalesce(nullif(max("codeDescription"), ''), code, 'No reason given'),
                 count(*)::int, coalesce(sum(top), 0)::float8, 0, 0, 0, 0, 0, 0
          FROM m WHERE status = 'lost'
          GROUP BY code
          UNION ALL
          SELECT 'status', status, '', count(*)::int, coalesce(sum(top), 0)::float8, 0, 0,
                 (count(*) FILTER (WHERE convert))::int,
                 (count(*) FILTER (WHERE expired))::int,
                 (count(*) FILTER (WHERE awaiting))::int, (count(*) FILTER (WHERE ai))::int
          FROM m
          GROUP BY status
        `.pipe(readSummaryRows);
      const byStatus = (status: QuoteStatus) =>
        rows.find((r) => r.kind === "status" && r.code === status);
      // A count with no GROUP BY always gives its row.
      const open = rows.find((r) => r.kind === "open")!;
      const lost = rows
        .filter((r) => r.kind === "lost")
        .sort((a, b) => b.count - a.count || a.description.localeCompare(b.description));
      // What AI read and nobody has checked is not yet a draft anyone is working on.
      const drafts = byStatus("draft");
      const sent = byStatus("sent");
      const won = byStatus("won");
      return new QuoteListSummary({
        draftCount: (drafts?.count ?? 0) - (drafts?.ai ?? 0),
        sentCount: sent?.count ?? 0,
        sentValue: sent?.value ?? 0,
        expiredCount: sent?.expired ?? 0,
        wonCount: won?.count ?? 0,
        toConvertCount: won?.toConvert ?? 0,
        openCount: open.count,
        openValue: open.value,
        weightedValue: open.weighted,
        unratedCount: open.unrated,
        lostCount: lost.reduce((n, r) => n + r.count, 0),
        lostByReason: lost.map((r) => ({
          lostReasonCode: r.code,
          description: r.description,
          count: r.count,
          value: r.value,
        })),
        awaitingMyApprovalCount: rows.reduce((n, r) => n + r.awaiting, 0),
        aiUnreviewedCount: rows.reduce((n, r) => n + r.ai, 0),
      });
    });

    const changing = <A, E, R>(
      change: Effect.Effect<A, E, R>,
      { quoteNo }: { readonly quoteNo: number },
    ) => change.pipe(atomic(sql), Effect.andThen(get(quoteNo)));

    const making = <E, R>(make: Effect.Effect<number, E, R>) =>
      make.pipe(
        atomic(sql),
        Effect.flatMap((quoteNo) => Effect.orDie(get(quoteNo))),
      );

    const event = (quoteId: number, action: QuoteEventAction, note = "") =>
      Effect.flatMap(
        actorId,
        (user) => sql`
            INSERT INTO quote_events (quote_id, action, note, created_by)
            VALUES (${quoteId}, ${action}, ${note}, ${user})
          `,
      ).pipe(Effect.orDie);

    const touch = (quoteId: number, patch: Record<string, unknown> = {}) =>
      Effect.flatMap(
        actorId,
        (user) => sql`
            UPDATE quotes SET ${sql.update({ ...patch, updated_by: user })}, updated_at = now()
            WHERE id = ${quoteId}
          `,
      ).pipe(Effect.orDie);

    /**
     * The customer's rep (else the quote's author, else the sender) gets one `followUpDays` working
     * days on and one `secondFollowUpDays` (0 raises none). Open follow-ups on any version of the
     * quote move to this one instead, so a resend or a requote never adds more.
     */
    const raiseFollowUp = Effect.fn("QuoteRepo.raiseFollowUp")(function* (row: QuoteRow) {
      const settings = yield* setup.settings();
      const rounds = [
        { round: 1, days: settings.followUpDays },
        { round: 2, days: settings.secondFollowUpDays },
      ].filter(({ days }) => days > 0);
      if (rounds.length === 0 || row.customerCode === null) return;
      const open = yield* sql`
          SELECT t.id AS "taskId", t.quote_id AS "quoteId"
          FROM crm_tasks t JOIN quotes f ON f.id = t.quote_id
          WHERE t.completed_at IS NULL
            AND coalesce(f.family_id, f.id) = ${row.familyId ?? row.id}
        `.pipe(readOpenFollowUps);
      if (open.length > 0) {
        const moving = open.filter((t) => t.quoteId !== row.id).map((t) => t.taskId);
        if (moving.length > 0) {
          yield* sql`
              UPDATE crm_tasks SET quote_id = ${row.id} WHERE ${sql.in("id", moving)}
            `.pipe(Effect.orDie);
        }
        return;
      }
      const [flagged] = yield* sql`
          SELECT code FROM reference_codes
          WHERE kind = 'crm_task_type' AND active AND attributes @> '{"defaultTask": true}'
          ORDER BY sort_order, code LIMIT 1
        `.pipe(readCodeRows);
      const taskType = flagged?.code ?? settings.followUpTaskType;
      const typeOk = yield* references.check("followUpTaskType", "crm_task_type", taskType).pipe(
        Effect.as(true),
        Effect.catchTag("UnknownReference", () =>
          Effect.logWarning(
            `No follow-up raised for quote ${row.reference}: CRM task type ${taskType} is not set up`,
          ).pipe(Effect.as(false)),
        ),
      );
      if (!typeOk) return;
      const user = yield* CurrentUser;
      const author = row.createdByEmail?.trim().toLowerCase() ?? "";
      const sender = user.email.trim().toLowerCase();
      const rep = yield* accountRepEmail(sql, row.customerCode, author);
      const assignedTo = rep ?? [author, sender].find((email) => isStaffEmail(email)) ?? null;
      const about = `quote ${row.reference}${row.title ? `: ${row.title}` : ""}`;
      const raised: Array<number> = [];
      for (const { round, days } of rounds) {
        const notes = round === 1 ? `Follow up ${about}` : `Second follow-up on ${about}`;
        const [task] = yield* sql`
            INSERT INTO crm_tasks (customer_code, task_type_code, assigned_to, due_on, notes,
                                   rating_pct, created_by, quote_id, quote_follow_up)
            VALUES (
              ${row.customerCode}, ${taskType}, ${assignedTo},
              (SELECT d::date
               FROM generate_series(current_date + 1, current_date + ${days * 2 + 7},
                                    interval '1 day') AS d
               WHERE extract(isodow FROM d) < 6
               ORDER BY d OFFSET ${days - 1} LIMIT 1),
              ${notes}, ${row.winRatingPct}, ${user.id}, ${row.id}, ${round}
            )
            RETURNING id
          `.pipe(readIds);
        raised.push(task!.id);
      }
      // The second is reminded when it falls due.
      yield* notices.assigned(raised.slice(0, 1));
    });

    /**
     * Most recently sent first. A task whose quote is won or lost closed with it, so every one here
     * is still sent.
     */
    const followUps = Effect.fn("QuoteRepo.followUps")(function* () {
      const dueTasks = sql`
          SELECT t.id AS "taskId", coalesce(t.quote_follow_up, 1) AS round,
                 t.due_on::text AS "dueOn", q.quote_no AS "quoteNo", q.reference, q.title,
                 q.customer_code AS "customerCode", c.name AS "customerName",
                 q.sent_at AS "sentAt", q.win_rating_pct AS "winRatingPct"
          FROM crm_tasks t
          JOIN quotes q ON q.id = t.quote_id
          LEFT JOIN customers c ON c.code = q.customer_code
          WHERE t.completed_at IS NULL
            AND lower(t.assigned_to) = ${yield* actorEmail}
            AND t.due_on <= ${businessDate()}::date
          ORDER BY q.sent_at DESC NULLS LAST, t.id DESC
          LIMIT 200
        `.pipe(readFollowUpsDue);
      const [settings, due] = yield* atOnce([setup.settings(), dueTasks]);
      return new QuoteFollowUps({
        firstDays: settings.followUpDays,
        secondDays: settings.secondFollowUpDays,
        due,
      });
    });

    const closeFollowUps = (quoteIds: ReadonlyArray<number>, note: string) =>
      sql`
          UPDATE crm_tasks SET completed_at = now(), completion_note = ${note}
          WHERE completed_at IS NULL AND ${sql.in("quote_id", quoteIds)}
        `.pipe(Effect.orDie);

    const familyIds = (row: QuoteRow) =>
      sql`SELECT id FROM quotes WHERE coalesce(family_id, id) = ${row.familyId ?? row.id}`.pipe(
        readIds,
        Effect.map((rows) => rows.map((r) => r.id)),
      );

    /** Winning any version ends the chase for the whole family. */
    const closeOnWin = (row: QuoteRow) =>
      Effect.flatMap(familyIds(row), (ids) => closeFollowUps(ids, `Quote ${row.reference} won`));

    const setDecidedAt = (row: QuoteRow, at: "now()" | "NULL") =>
      sql`UPDATE quotes SET decided_at = ${sql.literal(at)} WHERE id = ${row.id}`.pipe(
        Effect.orDie,
      );

    const rate = Effect.fn("QuoteRepo.rate")(function* (input: Sent["rateQuote"]) {
      const { winRatingPct } = input;
      const row = yield* findRow(input.quoteNo, true);
      if (!isOpen(row)) {
        return yield* refused(
          row,
          `The quote is ${row.status}; only a draft or sent quote is rated`,
        );
      }
      yield* touch(row.id, { win_rating_pct: winRatingPct });
      yield* sql`
          UPDATE crm_tasks SET rating_pct = ${winRatingPct}
          WHERE quote_id = ${row.id} AND completed_at IS NULL
        `.pipe(Effect.orDie);
    }, changing);

    const checkParty = Effect.fn("QuoteRepo.checkParty")(function* (
      customerCode: string | null,
      contactId: number | null,
    ) {
      yield* requireAccount(sql, "customerCode", customerCode);
      if (contactId === null) return;
      const owner = yield* sql`
          SELECT customer_code AS "customerCode" FROM contacts WHERE id = ${contactId}
        `.pipe(
        readOwners,
        oneOr(new UnknownReference({ field: "contactId", value: String(contactId) })),
      );
      if (customerCode === null) return yield* invalid("Pick the customer before the contact");
      if (owner.customerCode !== customerCode) {
        return yield* invalid(`Contact ${contactId} is not one of ${customerCode}'s`);
      }
    });

    /** Nobody else can be meant. */
    const onlyContactOf = (customerCode: string | null) =>
      customerCode === null
        ? Effect.succeed(null)
        : sql`SELECT id FROM contacts WHERE customer_code = ${customerCode} LIMIT 2`.pipe(
            readIds,
            Effect.map((rows) => (rows.length === 1 ? rows[0]!.id : null)),
          );

    const isTheirs = (
      table: "contacts" | "delivery_addresses",
      id: number,
      customerCode: string | null,
    ) =>
      customerCode === null
        ? Effect.succeed(false)
        : sql`
              SELECT 1 FROM ${sql(table)} WHERE id = ${id} AND customer_code = ${customerCode}
            `.pipe(
            Effect.map((rows) => rows.length > 0),
            Effect.orDie,
          );

    const price = Effect.fn("QuoteRepo.price")(function* (
      quoteId: number,
      input: {
        readonly quoteType: QuoteTypeId;
        readonly inputs: unknown;
        readonly typed?: Record<string, number>;
        readonly ctx: QuotingContext;
        /** Setup's today when left out, null follows Setup's. */
        readonly rates?: QuoteRates | null;
        /** Board may come from a supplier preferred for them alone. */
        readonly customerCode: string | null;
        /** The quote as last saved: what its typed prices were typed against. */
        readonly last?: Parameters<typeof withWorkedPrices>[2];
      },
    ) {
      const { typed = {}, rates = setupRates(input.ctx.settings), last = null } = input;
      const ctx = withQuoteRates(forCustomer(input.ctx, input.customerCode), rates);
      const run = engines.run(input.quoteType, input.inputs, ctx);
      const breaks = priceBreaks(run.result, typed);
      const tooMuch = tooMuchOnQuote(breaks, run.result.oneTime);
      if (tooMuch !== null) return yield* invalid(tooMuch);
      const overrides = withWorkedPrices(typed, breaks, last);
      const size = sizeColumns(run.description.dims);
      yield* sql`
          UPDATE quotes
          SET inputs = ${JSON.stringify(run.inputs)}::jsonb,
              results = ${JSON.stringify(run.result)}::jsonb,
              price_overrides = ${JSON.stringify(overrides)}::jsonb,
              fx_usdcad = ${rates?.fxUSDCAD ?? null},
              usd_sell = ${rates?.usdSell ?? null},
              description = ${saying([run.description.title, run.description.boardLabel], " · ")},
              length_16ths = ${size.length},
              width_16ths = ${size.width},
              depth_16ths = ${size.depth}
          WHERE id = ${quoteId}
        `.pipe(Effect.orDie);
      yield* sql`DELETE FROM quote_breaks WHERE quote_id = ${quoteId}`.pipe(Effect.orDie);
      const rows = breaks.map((b) => ({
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
        delivered_unit_price: b.deliveredUnitPrice,
      }));
      yield* insertRows(sql, "quote_breaks", rows).pipe(Effect.orDie);
      return { inputs: run.inputs, result: run.result, breaks };
    });

    /**
     * The customer's next item number, or for a requote the next decimal of the quote it replaces.
     * A quote with no customer shows XXX and its key until it has one.
     */
    const numberFor = Effect.fn("QuoteRepo.numberFor")(function* (
      customerCode: string | null,
      requoteOf?: QuoteRow,
    ) {
      if (customerCode === null) {
        return { item_no: null, item_version: 1, quote_code: NO_CUSTOMER_PREFIX };
      }
      // An item moved to another customer since is no longer this customer's to version.
      const itemNo = requoteOf?.itemNo ?? null;
      const moved =
        itemNo !== null &&
        (yield* sql`
            SELECT 1 FROM specs WHERE item_no = ${itemNo} AND customer_code <> ${customerCode}
          `.pipe(Effect.orDie)).length > 0;
      return itemNo !== null && !moved
        ? {
            item_no: itemNo,
            item_version: yield* itemNumbers.nextVersion(itemNo),
            quote_code: null,
          }
        : { item_no: yield* itemNumbers.next(customerCode), item_version: 1, quote_code: null };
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
      readonly tooling?: QuoteTooling;
      readonly copy?: QuoteCopyPatch;
      readonly requoteOf?: QuoteRow;
      readonly aiConversion?: AiConversionInput | undefined;
      /** A copy of this quote: a conversion nobody has checked comes too, still unchecked. */
      readonly copyOf?: QuoteRow;
      /** The number an old quote already has, in place of the customer's next one. */
      readonly itemNo?: string;
      readonly requestNo?: number | undefined;
      readonly ownTerms?: string | null;
      readonly ordering?: ItemOrdering | undefined;
      readonly rebuild?: {
        readonly itemNo: string;
        readonly versionId: number;
        readonly notes: ReadonlyArray<string>;
      };
    }) {
      const user = yield* actorId;
      // The quote's key, past any number a quote from before item numbers holds.
      let quoteNo = yield* sequences.next("quote");
      while (
        (yield* sql`SELECT 1 FROM quotes WHERE quote_no = ${quoteNo}`.pipe(Effect.orDie)).length > 0
      ) {
        quoteNo = yield* sequences.next("quote");
      }
      const { rebuild, copyOf: copied } = fields;
      const [row] = yield* sql`
          INSERT INTO quotes ${sql.insert({
            quote_no: quoteNo,
            ...(rebuild !== undefined
              ? {
                  item_no: rebuild.itemNo,
                  item_version: yield* itemNumbers.nextVersion(rebuild.itemNo),
                  quote_code: null,
                  rebuild_spec_version_id: rebuild.versionId,
                  rebuild_notes: [...rebuild.notes],
                }
              : fields.itemNo === undefined
                ? yield* numberFor(fields.customerCode, fields.requoteOf)
                : { item_no: fields.itemNo, item_version: 1, quote_code: null }),
            quote_type: fields.quoteType,
            customer_code: fields.customerCode,
            contact_id: fields.contactId,
            title: fields.title,
            valid_days: fields.validDays,
            customer_notes: fields.customerNotes ?? "",
            internal_notes: fields.internalNotes ?? "",
            notes_doc: JSON.stringify(fields.notesDoc ?? []),
            ...(fields.tooling && toolingColumns(fields.tooling)),
            ...(fields.copy && copyColumns(fields.copy)),
            ...aiInsertColumns(fields.aiConversion),
            ...(copied &&
              isUnchecked(copied) && {
                ai_source_file: copied.aiSourceFile,
                ai_converted_at: copied.aiConvertedAt,
                ai_confidence: copied.aiConfidence,
                ai_notes: copied.aiNotes,
              }),
            quote_request_id: fields.requestNo ?? fields.requoteOf?.quoteRequestNo ?? null,
            own_terms: fields.ownTerms ?? null,
            ...(fields.ordering && orderingColumns(fields.ordering)),
            created_by: user,
            updated_by: user,
          })}
          RETURNING id
        `.pipe(readIds);
      return { id: row!.id, quoteNo };
    });

    /**
     * An item takes the files of the version it is made from (docs/attachments.md, "A quote's files
     * on its next version").
     */
    const copyQuoteFiles = (from: number, to: number) =>
      sql`
          INSERT INTO attachments (quote_id, file_name, content_type, size_bytes, content,
                                   storage_key, note, uploaded_by, uploaded_at, original_quote,
                                   source_path, drawing, revision, approved_at, approved_by,
                                   copied_from_id)
          SELECT ${to}::int, a.file_name, a.content_type, a.size_bytes, a.content, a.storage_key,
                 a.note, a.uploaded_by, a.uploaded_at, a.original_quote, a.source_path, a.drawing,
                 a.revision, a.approved_at, a.approved_by, a.id
          FROM attachments a WHERE a.quote_id = ${from}
          ORDER BY a.uploaded_at, a.id
        `.pipe(Effect.orDie);

    /** It goes nowhere until someone has compared it with its file. */
    const refuseUnchecked = (row: QuoteRow, doing: string) =>
      isUnchecked(row)
        ? refused(
            row,
            `The quote was converted by AI and nobody has checked it; check it against its file and mark it checked before it is ${doing}`,
          )
        : Effect.void;

    /** Only the breaks the customer's copy shows count. */
    const refuseUnready = Effect.fnUntraced(function* (
      locked: LockedQuote,
      to: "sent" | "won",
      doing: string,
    ) {
      const { row, rules } = locked;
      const shown = breaksSent(locked.breaks, row).map((b) => b.quantity);
      yield* refuseUnchecked(row, doing);
      const missing = to === "sent" ? missingQuoteSize(row.quoteType, row.inputs) : null;
      if (missing !== null) {
        return yield* refused(row, `${missing}. Enter it and save the quote before it is sent.`);
      }
      // An approver who said yes to the missing cost lets it go.
      const unpriced = unpricedBoardMessage(row.results, shown);
      if (unpriced !== null && !row.approvedWithoutCost) {
        return yield* refused(
          row,
          `${unpriced} The quote cannot be ${doing} until then${
            approvalOn(rules)
              ? ", unless you submit it for approval and an approver accepts it without that cost"
              : ""
          }.`,
        );
      }
      const not = shown.filter((q) => refusedQuantities(locked).some((r) => sameQuantity(r, q)));
      if (not.length > 0) {
        return yield* refused(
          row,
          `The price at ${quantitiesText(not)} was not approved: ${row.status === "draft" ? "untick it" : "requote without it"}, or have it approved, before the quote is ${doing}`,
        );
      }
    });

    const lock = Effect.fn("QuoteRepo.lock")(function* (quoteNo: number) {
      const row = yield* settleTooling(yield* findRow(quoteNo, true));
      const [breaks, rules, answers] = yield* atOnce([
        breaksOf([row.id]),
        rulesNow,
        sql`
            SELECT ${sql.literal(PRICE_APPROVALS_JSON)} AS rows FROM quotes q WHERE q.id = ${row.id}
          `.pipe(readPriceApprovals),
      ]);
      return {
        row,
        breaks,
        rules,
        priceApprovals: row.approvalStatus === "approved" ? answers.rows : [],
        needsApproval: isHeld(rules, row, breaks),
      } satisfies LockedQuote;
    });

    const refuseWhileSubmitted = (locked: LockedQuote, user: StaffUser, doing: string) =>
      locked.row.approvalStatus === "submitted" &&
      locked.needsApproval &&
      !actsAsApprover(locked.rules, user)
        ? refused(
            locked.row,
            `The quote is waiting for approval; only an approver can ${doing} it now`,
          )
        : Effect.void;

    /**
     * An old quote the import made belongs to nobody, until someone changes, checks or submits it:
     * from then on it is theirs, as if they had started it.
     */
    const claim = Effect.fn("QuoteRepo.claim")(function* (locked: LockedQuote) {
      const user = yield* CurrentUser;
      const { row } = locked;
      if (row.createdBy !== IMPORT_USER.id || user.id === IMPORT_USER.id) return locked;
      yield* sql`UPDATE quotes SET created_by = ${user.id} WHERE id = ${row.id}`.pipe(Effect.orDie);
      const mine: QuoteRow = {
        ...row,
        createdBy: user.id,
        createdByName: user.name,
        createdByEmail: user.email,
        ...(row.pricedBy === IMPORT_USER.id && { pricedBy: user.id, pricedByEmail: user.email }),
      };
      return { ...locked, row: mine, needsApproval: isHeld(locked.rules, mine, locked.breaks) };
    });

    const setOf = (quoteId: number) =>
      sql`SELECT set_id AS id FROM quote_set_parts WHERE quote_id = ${quoteId}`.pipe(
        readIds,
        Effect.map((rows) => rows[0]?.id ?? null),
      );

    const classificationOf = (customerCode: string | null) =>
      customerCode === null
        ? Effect.succeed(null)
        : sql<{ code: string | null }>`
              SELECT classification_code AS code FROM customers WHERE code = ${customerCode}
            `.pipe(
            Effect.map((rows) => rows[0]?.code ?? null),
            Effect.orDie,
          );

    /** For its reprints (`Quote.sentTerms`). */
    const keepTerms = Effect.fn("QuoteRepo.keepTerms")(function* (row: QuoteRow) {
      const terms = yield* termsToSend(sql, yield* setup.settings(), row.ownTerms);
      yield* sql`
          UPDATE quotes SET sent_terms = ${JSON.stringify(terms)}::jsonb WHERE id = ${row.id}
        `.pipe(Effect.orDie);
    });

    const clearPriceApprovals = (quoteId: number) =>
      sql`DELETE FROM quote_price_approvals WHERE quote_id = ${quoteId}`.pipe(Effect.orDie);

    const submitterOf = (quoteId: number) =>
      sql<{ createdBy: string | null }>`
          SELECT created_by AS "createdBy" FROM quote_events
          WHERE quote_id = ${quoteId} AND action = 'submitted' ORDER BY id DESC LIMIT 1
        `.pipe(
        Effect.map((rows) => rows[0]?.createdBy ?? null),
        Effect.orDie,
      );

    const askerOf = (quoteId: number) =>
      sql<{ readonly askedBy: string | null }>`
          SELECT qr.created_by AS "askedBy"
          FROM quotes q
          JOIN quotes f ON coalesce(f.family_id, f.id) = coalesce(q.family_id, q.id)
          JOIN quote_requests qr ON qr.id = f.quote_request_id
          WHERE q.id = ${quoteId} ORDER BY f.quote_no DESC LIMIT 1
        `.pipe(
        Effect.map((rows) => rows[0]),
        Effect.orDie,
      );

    const tellOwners = Effect.fnUntraced(function* (row: QuoteRow, what: string) {
      const submitter = yield* submitterOf(row.id);
      const asker = yield* askerOf(row.id);
      yield* approvals.answered(
        row,
        [row.createdBy, row.pricedBy, submitter, asker?.askedBy ?? null],
        what,
      );
    });

    /** Once: they answer the customer, and may not have made the quote. */
    const tellPriced = Effect.fnUntraced(function* (row: QuoteRow, what: string) {
      const asked = yield* askerOf(row.id);
      if (asked === undefined) return;
      const told = yield* sql`
          UPDATE quotes SET asker_told_at = now()
          WHERE id = ${row.id} AND asker_told_at IS NULL RETURNING id
        `.pipe(Effect.orDie);
      if (told.length > 0) yield* approvals.priced(row, asked.askedBy, what);
    });

    const contextOf = (ctx: QuotingContext, quote: SavedRates) =>
      withQuoteRates(forCustomer(ctx, quote.customerCode ?? null), savedRatesOf(quote));

    const context = (quote?: SavedRates) =>
      setup.context().pipe(
        Effect.map(({ ctx }) => (quote === undefined ? ctx : contextOf(ctx, quote))),
        Effect.withSpan("QuoteRepo.context"),
      );

    const requestOf = (requestNo: number) =>
      requestForQuote(requestNo).pipe(Effect.provideService(SqlClient.SqlClient, sql));

    const create = Effect.fn("QuoteRepo.create")(function* (
      input: CreateQuoteInput,
      asked?: AskedFor,
    ) {
      const { aiConversion, quoteType, requestNo } = input;
      const request = requestNo === undefined ? null : yield* requestOf(requestNo);
      const customerCode =
        input.customerCode === undefined ? (request?.customerCode ?? null) : input.customerCode;
      const asking =
        input.contactId === undefined
          ? customerCode === request?.customerCode
            ? (request?.contactId ?? null)
            : null
          : input.contactId;
      yield* checkParty(customerCode, asking);
      // An old quote's letter names who it was for; nobody is added to it.
      const contactId =
        asking ?? (aiConversion === undefined ? yield* onlyContactOf(customerCode) : null);
      const intake = request?.intake ?? asked?.intake;
      const title = input.title ?? request?.title ?? "";
      const ctx = yield* context();
      const created = yield* insertQuote({
        quoteType,
        customerCode,
        contactId,
        title,
        validDays: ctx.settings.defaultValidDays,
        internalNotes: request?.internalNotes ?? "",
        requestNo,
        ordering: request?.ordering,
        copy: {
          ...(input.yourRef === undefined ? {} : { yourRef: input.yourRef }),
          // A quote read from an old file keeps what was offered.
          ...(aiConversion === undefined ? defaultPallet(ctx) : { palletPrice: null }),
        },
        aiConversion,
      });
      const classification = yield* classificationOf(customerCode);
      const starting = () => {
        try {
          const defaults = engines.engine(quoteType).defaults(ctx);
          return withStartingMargin(
            intake === undefined
              ? defaults
              : withIntake(
                  defaults,
                  intake,
                  asked?.quantities,
                  `${title} ${request?.internalNotes ?? ""}`,
                ),
            startingMarginFor(ctx.settings.startingMargins, classification, quoteType),
          );
        } catch {
          return undefined;
        }
      };
      yield* price(created.id, {
        quoteType,
        inputs: input.inputs === undefined ? starting() : input.inputs,
        ctx,
        customerCode,
      });
      if (requestNo !== undefined) {
        yield* requestNotices.started(requestNo);
        yield* sql
          .unsafe(copyFilesSql("quote_id", "int", "a.quote_request_id = $3::int"), [
            created.id,
            null,
            requestNo,
          ])
          .pipe(Effect.orDie);
      }
      yield* event(created.id, "created");
      return created.quoteNo;
    }, making);

    const createRebuild = Effect.fn("QuoteRepo.createRebuild")(function* (input: ItemRebuildDraft) {
      const { quoteType, customerCode } = input;
      const ctx = yield* context();
      const { inputs } = yield* paidToolingOf(sql, input.inputs, {
        familyId: null,
        specId: input.specId,
      });
      const created = yield* insertQuote({
        quoteType,
        customerCode,
        contactId: input.contactId,
        title: input.title,
        validDays: ctx.settings.defaultValidDays,
        copy: input.copy,
        ordering: input.ordering,
        rebuild: { itemNo: input.itemNo, versionId: input.versionId, notes: input.notes },
      });
      yield* price(created.id, {
        quoteType,
        inputs: input.newlyPriced
          ? withStartingMargin(
              inputs,
              startingMarginFor(
                ctx.settings.startingMargins,
                yield* classificationOf(customerCode),
                quoteType,
              ),
            )
          : inputs,
        ctx,
        customerCode,
      }).pipe(Effect.orDie);
      yield* event(created.id, "created", `To rebuild item ${input.item}`);
      return created.quoteNo;
    }, making);

    /**
     * The caller has made sure nothing has the number and gives the engine's `context`, read once
     * for a run of many.
     */
    const importOld = Effect.fn("QuoteRepo.importOld")(function* (
      input: OldQuoteInput,
      ctx: QuotingContext,
    ) {
      const { shape, customerCode } = input;
      const created = yield* insertQuote({
        quoteType: shape.quoteType,
        customerCode,
        contactId: null,
        itemNo: input.itemNo,
        title: input.title,
        validDays: ctx.settings.defaultValidDays,
        customerNotes: input.customerNotes,
        internalNotes: shape.internalNotes,
        // No pallet charge its letter never named.
        copy: { yourRef: input.yourRef, priceUnit: shape.priceUnit, palletPrice: null },
        aiConversion: input.aiConversion,
      });
      yield* sql`
          UPDATE quotes
          SET quote_date = coalesce(${input.quoteDate}::date, quote_date),
              ai_converted_at = coalesce(${input.convertedAt ?? null}::timestamptz, ai_converted_at)
          WHERE id = ${created.id}
        `.pipe(Effect.orDie);
      yield* price(created.id, {
        quoteType: shape.quoteType,
        inputs: shape.inputs,
        typed: shape.priceOverrides,
        ctx,
        customerCode,
      }).pipe(Effect.orDie);
      yield* event(created.id, "created", `Read from ${input.aiConversion.sourceFile}`);
      return created;
    });

    const moveOf = (row: QuoteRow, to: QuoteMoveType | undefined, setupCtx: QuotingContext) => {
      const ctx = contextOf(setupCtx, row);
      const now = engines.run("custom", row.inputs, ctx);
      const inputs = now.inputs as unknown as CustomInputs;
      const target = to ?? suggestedMove(inputs, row.title);
      return {
        ctx,
        style: inputs.style ?? "",
        target,
        move:
          target === null
            ? null
            : moveCustomQuote(inputs, target, now.result.columns, row.title, ctx),
      };
    };

    const keptAsSent = (row: QuoteRow) =>
      `The quote is ${row.status} and kept as sent; requote it to change it`;

    const typeKept = (row: QuoteRow): string | null =>
      row.quoteType !== "custom"
        ? `Only a Custom quote is moved to another type; this one is ${engines.engine(row.quoteType).title}`
        : row.status !== "draft"
          ? keptAsSent(row)
          : null;

    const previewTypeChange = Effect.fn("QuoteRepo.previewTypeChange")(function* (
      quoteNos: ReadonlyArray<number>,
      to?: QuoteMoveType,
    ) {
      const user = yield* CurrentUser;
      const rows = yield* sql`
          ${selectRow} ${rowFrom} WHERE q.quote_no IN ${sql.in(quoteNos)}
        `.pipe(readQuoteRows);
      if (rows.length === 0) return [];
      const allBreaks = yield* breaksOf(rows.map((r) => r.id));
      const rules = yield* rulesNow;
      const setupCtx = yield* context();
      const byNo = new Map(rows.map((r) => [r.quoteNo, r]));
      return yield* Effect.forEach(
        [...new Set(quoteNos)].flatMap((no) => byNo.get(no) ?? []),
        (row) =>
          Effect.gen(function* () {
            const breaks = allBreaks.filter((b) => b.quoteId === row.id);
            const needsIt = isHeld(rules, row, breaks);
            const waiting = yield* Effect.match(
              refuseWhileSubmitted(
                { row, breaks, rules, needsApproval: needsIt, priceApprovals: [] },
                user,
                "change",
              ),
              { onFailure: (e: InvalidState) => e.message, onSuccess: () => null },
            );
            const kept = typeKept(row) ?? waiting;
            const unmoved = {
              quoteNo: row.quoteNo,
              reference: row.reference,
              title: row.title || row.description,
              quoteType: row.quoteType,
              lost: [],
              check: [],
              breaks: [],
              clearsApproval: false,
            };
            if (row.quoteType !== "custom") {
              return new QuoteTypeChange({ ...unmoved, style: "", to: to ?? null, blocked: kept });
            }
            const { ctx, style, target, move } = moveOf(row, to, setupCtx);
            if (target === null || move === null) {
              return new QuoteTypeChange({
                ...unmoved,
                style,
                to: null,
                blocked: kept ?? `Pick its type: its style is "${style}"`,
              });
            }
            const after = priceBreaks(
              engines.run(target, move.inputs, ctx).result,
              overridesOf(row.priceOverrides),
            );
            const moved = typedPricesMoved(breaks, after);
            return new QuoteTypeChange({
              ...unmoved,
              style,
              to: target,
              blocked: kept ?? (moved.length > 0 ? typedMovedMessage(moved) : null),
              lost: move.lost,
              check: move.check,
              breaks: breaks.map(
                (b) =>
                  new QuoteTypeChangeBreak({
                    quantity: b.quantity,
                    unitPrice: b.unitPrice,
                    newUnitPrice:
                      after.find((a) => sameQuantity(a.quantity, b.quantity))?.unitPrice ?? null,
                    typed: b.priceOverride,
                  }),
              ),
              clearsApproval:
                row.approvalStatus === "approved" &&
                !actsAsApprover(rules, user) &&
                !isApprover(rules, isApprover(rules, user.email) ? row.pricedByEmail : user.email),
            });
          }),
      );
    });

    const save = Effect.fn("QuoteRepo.save")(function* (
      input: SaveQuoteInput,
      /** Move the quote to this type as well (`changeType`), its inputs mapped to it. */
      to?: QuoteMoveType,
    ) {
      const user = yield* CurrentUser;
      const locked = yield* claim(yield* lock(input.quoteNo));
      const { row, rules } = locked;
      if (
        input.seenUpdatedAt !== undefined &&
        input.seenUpdatedAt.getTime() !== row.updatedAt.getTime()
      ) {
        return yield* refused(
          row,
          "Someone else saved this quote while you had it open, so nothing was saved. Your changes are still here: load theirs, then save again",
        );
      }
      const { quoteNo: _, seenUpdatedAt: __, quoteType: openedAs, ...changes } = input;
      const { internalNotes, notesDoc, tooling, ...quoted } = changes;
      const notes = {
        internal_notes: internalNotes,
        notes_doc: notesDoc && JSON.stringify(notesDoc),
      };
      // A quote that went out is kept as sent: anything but the internal notes and the requirements
      // page is a requote.
      if (row.status !== "draft") {
        if (to !== undefined || Object.values(quoted).some((v) => v !== undefined)) {
          return yield* refused(row, keptAsSent(row));
        }
        yield* touch(row.id, onlyGiven({ ...notes, ...(tooling && toolingColumns(tooling)) }));
        return;
      }
      yield* refuseWhileSubmitted(locked, user, "change");
      const kept = to === undefined ? null : typeKept(row);
      if (kept !== null) return yield* refused(row, kept);
      if (openedAs !== undefined && openedAs !== row.quoteType) {
        return yield* refused(
          row,
          `The quote was moved to ${engines.engine(row.quoteType).title} since you opened it; reload the page`,
        );
      }

      const customerCode = input.customerCode === undefined ? row.customerCode : input.customerCode;
      const otherCustomer = customerCode !== row.customerCode;
      if (otherCustomer && row.rebuildSpecNo !== null) {
        return yield* invalid(
          `The quote rebuilds item ${row.rebuildSpecNo}, so it stays with the item's customer. Copy it to quote another customer`,
        );
      }
      let contactId = input.contactId === undefined ? row.contactId : input.contactId;
      if (
        input.contactId === undefined &&
        contactId !== null &&
        otherCustomer &&
        !(yield* isTheirs("contacts", contactId, customerCode))
      ) {
        contactId = null;
      }
      yield* checkParty(customerCode, contactId);
      if (contactId === null && otherCustomer) contactId = yield* onlyContactOf(customerCode);
      if (otherCustomer && (yield* setOf(row.id)) !== null) {
        return yield* invalid(
          "The quote is a part of a multi-part quote: take it out before giving it to another customer",
        );
      }

      // It would give the goods away (the editor refuses it too).
      const zero = Object.entries(input.priceOverrides ?? {}).find(([, v]) => !(v > 0));
      if (zero !== undefined) {
        return yield* invalid(
          `A typed price must be more than $0 (the ${zero[0]} break): clear it to use the calculated price`,
        );
      }
      const ctx = yield* context();
      const typedBefore = overridesOf(row.priceOverrides);
      const typed =
        input.priceOverrides === undefined ? typedBefore : overridesOf(input.priceOverrides);
      // A quote from before quotes kept their rates follows Setup's until one is typed.
      const savedRates = savedRatesOf(row);
      const own = ratesOfQuote(row, ctx.settings);
      const rates =
        input.fxUSDCAD === undefined && input.usdSell === undefined
          ? savedRates
          : {
              fxUSDCAD: input.fxUSDCAD ?? own.fxUSDCAD,
              usdSell: input.usdSell ?? own.usdSell,
            };
      const move = to === undefined ? null : moveOf(row, to, ctx).move;
      // The screen may not have heard yet of an order that paid for the die.
      const counted = row.inputs as BaseInputs | null;
      const given =
        move === null
          ? input.inputs
          : {
              ...(move.inputs as object),
              ...onlyGiven({
                toolingPaidOn: counted?.toolingPaidOn,
                toolingPaidFrom: counted?.toolingPaidFrom,
                toolingBilledAgain: counted?.toolingBilledAgain,
              }),
            };
      const paid =
        given === undefined || otherCustomer
          ? { inputs: given ?? row.inputs, die: false, plates: false }
          : yield* paidToolingOf(sql, given, itemOfQuote(row));
      // Costs may have moved since, and a note must not reprice the quote unsaid. A new quote date
      // is today's prices, as the notice on an expired quote says.
      const reprice =
        to !== undefined ||
        input.inputs !== undefined ||
        input.priceOverrides !== undefined ||
        input.fxUSDCAD !== undefined ||
        input.usdSell !== undefined ||
        (input.quoteDate !== undefined && input.quoteDate !== row.quoteDate) ||
        otherCustomer ||
        locked.breaks.length === 0;
      const priced = !reprice
        ? { inputs: row.inputs, result: row.results, breaks: locked.breaks }
        : yield* price(row.id, {
            quoteType: to ?? row.quoteType,
            // Another customer's order did not pay for their die.
            inputs: otherCustomer ? withToolingUnpaid(paid.inputs) : paid.inputs,
            typed,
            ctx,
            rates,
            customerCode,
            last: { overrides: typedBefore, breaks: locked.breaks },
          });
      if (to !== undefined) {
        const moved = typedPricesMoved(locked.breaks, priced.breaks);
        if (moved.length > 0) return yield* refused(row, typedMovedMessage(moved));
        const lost = move?.lost ?? [];
        yield* event(
          row.id,
          "type_changed",
          `From Custom to ${engines.engine(to).title}${lost.length > 0 ? TYPE_CHANGE_LOST + lost.join("; ") : ""}`,
        );
      }

      const patch = onlyGiven({
        customer_code: customerCode,
        contact_id: contactId,
        ...(otherCustomer && (yield* numberFor(customerCode))),
        quote_type: to,
        title: input.title,
        quote_date: input.quoteDate,
        valid_days: input.validDays,
        customer_notes: input.customerNotes,
        ...notes,
        ...(tooling && toolingColumns(stillToMake(tooling, paid))),
        ...(row.customerCode !== null &&
          otherCustomer && { your_ref: "", copy_attention: "", own_terms: null }),
        ...(input.copy && copyColumns(input.copy)),
        ...(input.ownTerms !== undefined && { own_terms: input.ownTerms }),
        ...(input.ordering && orderingColumns(input.ordering)),
      });
      const shipTo = input.copy?.shipToAddressId;
      const address = shipTo === undefined ? row.shipToAddressId : shipTo;
      if (address !== null && !(yield* isTheirs("delivery_addresses", address, customerCode))) {
        if (shipTo !== undefined) {
          return yield* invalid("Ship to must be one of the customer's delivery addresses");
        }
        patch.ship_to_address_id = null;
      }

      // A non-approver's change to customer, inputs or any price (a pallet's too) makes the prices
      // theirs, and clears an approval already given. An approver's leaves whose they are, so a
      // quote that needed approval still gets it from an approver.
      const otherPallet = "pallet_price" in patch && patch.pallet_price !== row.palletPrice;
      const changed =
        otherCustomer ||
        priceSignature(row.inputs, typedBefore, locked.breaks, savedRates) !==
          priceSignature(priced.inputs, typed, priced.breaks, rates) ||
        otherPallet;
      // Each price still at its approved one, or at or above the minimum an approver gave it.
      const hidden =
        (patch.copy_hidden_quantities as ReadonlyArray<string> | undefined)?.map(Number) ??
        row.hiddenQuantities;
      const withinApproval =
        !otherCustomer &&
        !otherPallet &&
        canonical(row.inputs) === canonical(priced.inputs) &&
        canonical(savedRates) === canonical(rates) &&
        pricesStayApproved(
          locked.priceApprovals,
          priced.breaks,
          (quantity) => !hidden.some((q) => sameQuantity(q, quantity)),
        );
      const approver = actsAsApprover(rules, user);
      const reprices = changed && !isApprover(rules, user.email) && !approver;
      const pricedByEmail = reprices ? user.email : row.pricedByEmail;
      if (reprices) patch.priced_by = user.id;
      if (
        row.approvalStatus === "approved" &&
        changed &&
        !withinApproval &&
        !approver &&
        !isApprover(rules, pricedByEmail)
      ) {
        patch.approval_status = "none";
        yield* event(row.id, "edited_after_approval", "Changed after approval");
        yield* clearPriceApprovals(row.id);
      }
      // An approver's change can take it under the auto-approve limit, or its margins over the
      // minimum, while it waits.
      const released =
        row.approvalStatus === "submitted" &&
        !needsApproval(rules, {
          ...row,
          pricedByEmail,
          ...worthOf(priced.breaks),
          costMissing: unpricedColumns(priced.result).length > 0,
        });
      if (released) {
        patch.approval_status = "none";
        yield* event(row.id, "withdrawn", NOT_NEEDED);
      }
      const sheetSize =
        input.inputs === undefined ? null : blankOverrideChange(row.inputs, input.inputs);
      if (sheetSize !== null) yield* event(row.id, "sheet_size", sheetSize);
      yield* touch(row.id, patch);
      if (released) yield* tellOwners(row, NOT_NEEDED);
      if (priced.breaks.some((b) => b.total > 0)) yield* tellPriced(row, "Not sent yet");
    }, changing);

    /** Takes Setup's exchange rates unless `keepRates` keeps the quote's. */
    const duplicate = Effect.fn("QuoteRepo.duplicate")(function* ({
      quoteNo,
      customerCode,
      keepRates = false,
      requestNo,
    }: Sent["duplicateQuote"]) {
      if (requestNo !== undefined) yield* requestOf(requestNo);
      const source = yield* findRow(quoteNo);
      const { quoteType } = source;
      const customer = customerCode === undefined ? source.customerCode : customerCode;
      const same = customer === source.customerCode;
      // A quote with no customer yet holds nothing of anybody's.
      const theirs = source.customerCode !== null && !same;
      yield* requireAccount(sql, "customerCode", customer);
      const ctx = yield* context();
      const inputs = engines.atTodaysRates(quoteType, source.inputs, ctx);
      const paid = same
        ? yield* paidToolingOf(sql, inputs, {
            familyId: source.familyId ?? source.id,
            specId: source.specId,
          })
        : { inputs: withToolingUnpaid(inputs), die: false, plates: false };
      const created = yield* insertQuote({
        quoteType,
        customerCode: customer,
        contactId: same ? source.contactId : null,
        title: `Copy of ${source.title || `quote ${source.reference}`}`,
        validDays: source.validDays,
        customerNotes: theirs ? "" : source.customerNotes,
        internalNotes: theirs ? "" : source.internalNotes,
        tooling: stillToMake(toolingOf(source), paid),
        notesDoc: theirs ? [] : notesDocOf(source),
        copy: theirs ? { ...copyOf(source), ...NOBODYS, ...defaultPallet(ctx) } : copyOf(source),
        copyOf: source,
        requestNo,
        ...(same && { ownTerms: source.ownTerms, ordering: orderingOf(source) }),
      });
      // Manual prices stay with the original.
      yield* price(created.id, {
        quoteType,
        inputs: paid.inputs,
        ctx,
        ...(keepRates && { rates: ratesOfQuote(source, ctx.settings) }),
        customerCode: customer,
      });
      if (same) yield* copyQuoteFiles(source.id, created.id);
      if (requestNo !== undefined) yield* requestNotices.started(requestNo);
      const typed = (yield* breaksOf([source.id])).filter((b) => b.priceOverride);
      yield* event(
        created.id,
        "duplicated",
        `Copied from quote ${source.reference}${
          typed.length === 0
            ? ""
            : `. Prices are worked out afresh: the one${typed.length === 1 ? "" : "s"} typed at ${quantitiesText(typed.map((b) => b.quantity))} stayed on ${source.reference}`
        }`,
      );
      return created.quoteNo;
    }, making);

    const remove = Effect.fn("QuoteRepo.remove")(function* (quoteNo: number) {
      const user = yield* CurrentUser;
      const locked = yield* lock(quoteNo);
      const { row } = locked;
      if (row.status !== "draft" || row.sentAt !== null || row.specId !== null) {
        return yield* refused(row, "Only a draft that was never sent or converted can be deleted");
      }
      yield* refuseWhileSubmitted(locked, user, "delete");
      const samples = yield* sql`SELECT 1 FROM spec_samples WHERE quote_id = ${row.id} LIMIT 1`;
      if (samples.length > 0) {
        return yield* refused(row, "A sample was asked for from this quote; mark it lost instead");
      }
      const set = yield* setOf(row.id);
      yield* sql`DELETE FROM quotes WHERE id = ${row.id}`;
      if (set !== null) {
        yield* sql`
            DELETE FROM quote_sets s WHERE s.id = ${set}
              AND NOT EXISTS (SELECT 1 FROM quote_set_parts sp WHERE sp.set_id = s.id)
          `;
      }
    }, atomic(sql));

    /** However it went, in the caller's transaction. */
    const recordOne = Effect.fnUntraced(function* (input: QuoteSending) {
      const { recipients, note, method } = input;
      const to = recipients.length > 0 ? `to ${recipients.join(", ")}` : "";
      const how = method === "in_person" || method === "phone" ? SENT_HOW[method] : "";
      const way = saying([how, to], " ");
      const said = saying([way && `${way[0]!.toUpperCase()}${way.slice(1)}`, note]);
      const user = yield* CurrentUser;
      const locked = yield* lock(input.quoteNo);
      const { row } = locked;
      if (!isOpen(row)) {
        return yield* refused(row, `The quote is ${row.status}; requote it to send new prices`);
      }
      if (locked.breaks.length > 0 && breaksSent(locked.breaks, row).length === 0) {
        return yield* refused(row, "No quantity is ticked to send; tick at least one");
      }
      if (row.status === "draft") {
        yield* changeStatus({ quoteNo: input.quoteNo, status: "sent", note: said }).pipe(
          Effect.catchTag("UnknownReference", (e) => Effect.die(e)),
        );
      } else {
        yield* refuseUnready(locked, "sent", "sent");
        yield* refuseWhileSubmitted(locked, user, "send");
        yield* touch(row.id);
        if (row.sentTerms === null) yield* keepTerms(row);
        yield* event(row.id, "sent", said ? `Sent again. ${said}` : "Sent again");
        yield* raiseFollowUp(row);
      }
      const [inserted] = yield* sql`
            INSERT INTO quote_sends ${sql.insert({
              quote_id: row.id,
              method,
              recipients,
              note,
              prices: JSON.stringify(pricesSent(locked.breaks, row)),
              sent_by: user.id,
            })}
            RETURNING id
          `.pipe(readIds);
      if (row.customerCode !== null) {
        yield* logContact(row, row.customerCode, input);
        if (row.status === "draft") yield* moveToQuoted(row.customerCode);
      }
      return { quoteId: row.id, sendId: inserted!.id, reference: row.reference };
    });

    /**
     * The parts of a multi-part quote go together: each one still open is sent the same way, all or
     * none. Returns the quote's own send.
     */
    const recordSend = Effect.fn("QuoteRepo.recordSend")(function* (input: QuoteSending) {
      const quoteId = yield* quoteIdOf(input.quoteNo);
      const [found] = yield* sql`
          SELECT ${sql.literal(QUOTE_SET_JSON)} AS "set" FROM quotes q WHERE q.id = ${quoteId}
        `.pipe(Effect.orDie);
      if (found?.set == null) return yield* recordOne(input);
      const set = yield* decodeSet(found.set).pipe(Effect.orDie);
      // In one order, so two people sending two parts don't wait for each other.
      yield* sql`
          SELECT q.id FROM quotes q JOIN quote_set_parts sp ON sp.quote_id = q.id
          WHERE sp.set_id = ${set.id} ORDER BY q.id FOR UPDATE OF q
        `.pipe(Effect.orDie);
      const problem = setPriceProblem({ priceBy: set.priceBy, parts: openParts(set.parts) });
      if (problem !== null) return yield* invalidState("Quote", input.quoteNo, problem);
      const sent = yield* recordOne(input);
      for (const part of set.parts) {
        if (part.quoteNo !== input.quoteNo && isOpen(part)) {
          yield* recordOne({ ...input, quoteNo: part.quoteNo });
        }
      }
      return sent;
    });

    /** Email addresses stay in the sent log. */
    const logContact = Effect.fnUntraced(function* (
      row: QuoteRow,
      customerCode: string,
      sent: QuoteSending,
    ) {
      const names = sent.recipients.filter((r) => !r.includes("@"));
      const what = saying(
        [
          `Quote ${row.reference}${row.title ? ` (${row.title})` : ""} sent`,
          sent.method === "other" ? "" : SENT_HOW[sent.method],
          names.length > 0 ? `to ${names.join(", ")}` : "",
        ],
        " ",
      );
      const known =
        row.contactId !== null && (yield* isTheirs("contacts", row.contactId, customerCode));
      yield* sql`
          INSERT INTO customer_activities ${sql.insert({
            customer_code: customerCode,
            occurred_on: businessDate(),
            contact_id: known ? row.contactId : null,
            notes: saying([what, sent.note]),
            created_by: yield* actorId,
          })}
        `.pipe(Effect.orDie);
    });

    /** A stage further on, or one that ended (Not a fit, Lost), stays as staff set it. */
    const moveToQuoted = (customerCode: string) =>
      sql`
          UPDATE customers SET pipeline_stage = 'quoted', updated_at = now()
          WHERE code = ${customerCode}
            AND (pipeline_stage IN ('lead', 'qualified')
                 OR (pipeline_stage IS NULL AND account_type = 'prospect'))
        `.pipe(Effect.orDie);

    const send = Effect.fn("QuoteRepo.send")(function* (input: Sent["sendQuote"]) {
      const recipients = yield* cleanRecipients(input.recipients, true);
      const sending = recordSend({
        quoteNo: input.quoteNo,
        method: input.method ?? (recipients.length > 0 ? "email" : "other"),
        recipients,
        note: input.note?.trim() ?? "",
      });
      return yield* changing(sending, input);
    });

    const quoteIdOf = (quoteNo: number) =>
      sql`SELECT id FROM quotes WHERE quote_no = ${quoteNo}`.pipe(
        readIds,
        oneOr(notFound("Quote", quoteNo)),
        Effect.map((row) => row.id),
      );

    /** A refusal of the send (won, unpriced, needs approval…) stops it before anything goes. */
    const email = Effect.fn("QuoteRepo.email")(function* (input: Sent["emailQuote"]) {
      const message = yield* checkedMessage("the quote", input);
      const { pdf } = input;
      const [emailId] = yield* emailDocument(sql, {
        documentType: "quote",
        documentIds: [yield* quoteIdOf(input.quoteNo)],
        message,
        record: recordSend({
          quoteNo: input.quoteNo,
          method: "email",
          recipients: message.recipients,
          note: input.note?.trim() ?? "",
        }),
        files: ({ reference }) => (pdf === undefined ? [] : [pdfFile(`Quote ${reference}`, pdf)]),
        // Staging held some back: the send names only who got it.
        sent: ({ sendId }, result) =>
          result.withheld.length === 0
            ? Effect.succeed(sendId)
            : sql`
                  UPDATE quote_sends SET recipients = ${[...result.sentTo]} WHERE id = ${sendId}
                `.pipe(Effect.orDie, Effect.as(sendId)),
      });
      return { quote: yield* get(input.quoteNo), emailId: emailId! };
    });

    const itemPalletPrice = Effect.fn("QuoteRepo.itemPalletPrice")(function* (
      specId: number | null,
    ) {
      if (specId === null) return null;
      const [row] = yield* sql<{ price: number | null }>`
          SELECT v.pallet_price::float8 AS price
          FROM specs s JOIN spec_versions v ON v.spec_id = s.id AND v.version_no = s.latest_version
          WHERE s.id = ${specId}
        `.pipe(Effect.orDie);
      return row?.price ?? null;
    });

    /** Takes Setup's exchange rates unless `keepRates` keeps the quote's. */
    const requote = Effect.fn("QuoteRepo.requote")(function* (input: Sent["requoteQuote"]) {
      const { row: source, breaks } = yield* lock(input.quoteNo);
      const { quoteType, customerCode } = source;
      if (source.status === "draft") {
        return yield* refused(
          source,
          "A draft is changed in place; requote a quote once it has been sent",
        );
      }
      const reason = saying([REQUOTE_REASON[input.reason], input.detail?.trim()]);
      const ctx = yield* context();
      const familyId = source.familyId ?? source.id;
      const paid = yield* paidToolingOf(sql, engines.atTodaysRates(quoteType, source.inputs, ctx), {
        familyId,
        specId: source.specId,
      });
      const created = yield* insertQuote({
        quoteType,
        requoteOf: source,
        customerCode,
        contactId: source.contactId,
        title: source.title,
        validDays: source.validDays,
        customerNotes: source.customerNotes,
        internalNotes: source.internalNotes,
        tooling: stillToMake(toolingOf(source), paid),
        notesDoc: notesDocOf(source),
        copy: {
          ...copyOf(source),
          palletPrice:
            source.palletPrice === null
              ? null
              : ((yield* itemPalletPrice(source.specId)) ?? source.palletPrice),
        },
        copyOf: source,
        ownTerms: source.ownTerms,
        ordering: orderingOf(source),
        ...(source.specId === null &&
          source.rebuildVersionId !== null &&
          source.rebuildSpecNo !== null && {
            rebuild: {
              itemNo: source.rebuildSpecNo,
              versionId: source.rebuildVersionId,
              notes: source.rebuildNotes,
            },
          }),
      });
      // "As sent": the sent prices become manual prices, so today's calculated price shows beneath
      // each one. "With the increase": those raised by the customer's increases since, each rounded
      // once as a unit price. "Today": priced afresh.
      let factor = 1;
      if (input.prices === "with_increase") {
        const since =
          customerCode === null
            ? null
            : yield* customerIncreasesSince(sql, customerCode, source.quoteDate);
        if (since === null) {
          return yield* refused(
            source,
            "No customer price increase has taken effect since this quote's date",
          );
        }
        factor = since.factor;
      }
      const typed =
        input.prices === "today"
          ? {}
          : carriedPrices(
              factor === 1
                ? sentPriceOverrides(
                    breaks.map((b) => ({
                      ...b,
                      atMinimum: savedAtMinimum(source.results, source.priceOverrides, b),
                    })),
                  )
                : Object.fromEntries(
                    breaks.map((b) => [
                      String(Math.round(b.quantity * 100) / 100),
                      roundUnitPrice(b.unitPrice * factor),
                    ]),
                  ),
              breaks,
            );
      yield* price(created.id, {
        quoteType,
        inputs: paid.inputs,
        typed,
        ctx,
        ...(input.keepRates === true && { rates: ratesOfQuote(source, ctx.settings) }),
        customerCode,
      });
      yield* sql`
          UPDATE quote_set_parts SET quote_id = ${created.id} WHERE quote_id = ${source.id}
        `;
      yield* sql`
          UPDATE quotes
          SET requote_of_id = ${source.id}, family_id = ${familyId},
              requote_reason = ${reason}, win_rating_pct = ${source.winRatingPct}
          WHERE id = ${created.id}
        `;
      yield* copyQuoteFiles(source.id, created.id);
      const [made] = yield* sql`SELECT reference FROM quotes WHERE id = ${created.id}`.pipe(
        readReferences,
      );
      yield* event(
        created.id,
        "created",
        saying([`New version of quote ${source.reference}`, reason]),
      );
      yield* touch(source.id);
      yield* event(source.id, "requoted", saying([`Requoted as ${made!.reference}`, reason]));
      return created.quoteNo;
    }, making);

    const setStatus = Effect.fn("QuoteRepo.setStatus")(function* (input: Sent["setQuoteStatus"]) {
      if (input.status !== "sent") {
        yield* changeStatus(input);
        return yield* get(input.quoteNo);
      }
      const note = input.note?.trim() ?? "";
      const marking = Effect.gen(function* () {
        const { row } = yield* lock(input.quoteNo);
        if (row.status !== "draft") return yield* changeStatus({ ...input, note });
        yield* recordSend({ quoteNo: input.quoteNo, method: "other", recipients: [], note });
      });
      return yield* changing(marking, input);
    });

    const changeStatus = Effect.fn("QuoteRepo.changeStatus")(function* (
      input: Sent["setQuoteStatus"],
    ) {
      const user = yield* CurrentUser;
      const locked = yield* lock(input.quoteNo);
      const { row } = locked;
      const { status: to, lostReasonCode } = input;
      const note = input.note?.trim() ?? "";
      if (!transitions[row.status].includes(to)) {
        return yield* refused(
          row,
          row.status === to
            ? `The quote is already ${to}`
            : `A ${row.status} quote cannot become ${to}`,
        );
      }
      yield* refuseWhileSubmitted(locked, user, "change");
      const backToSent = row.status !== "draft" && to === "sent";
      if (row.status === "won" && row.specId !== null) {
        return yield* refused(row, "The quote has been converted to an item and stays won");
      }
      if (backToSent && row.sentAt === null) {
        return yield* refused(row, "The quote was never sent; reopen it as a draft");
      }
      if (!backToSent && (to === "sent" || to === "won")) {
        yield* refuseUnready(locked, to, `marked ${to}`);
        if (row.customerCode === null) {
          return yield* refused(row, `Pick a customer before the quote is marked ${to}`);
        }
        if (locked.needsApproval) {
          return yield* refused(row, `The quote needs approval before it is marked ${to}`);
        }
      }

      if (backToSent) {
        yield* touch(row.id, { status: "sent", lost_reason_code: null, lost_note: "" });
        yield* setDecidedAt(row, "NULL");
        const was = row.status === "won" ? "Not won yet" : "Not lost";
        yield* event(row.id, "reopened", saying([was, note]));
        yield* raiseFollowUp(row);
      } else if (to === "sent") {
        yield* touch(row.id, { status: "sent" });
        yield* sql`UPDATE quotes SET sent_at = now() WHERE id = ${row.id}`;
        yield* keepTerms(row);
        yield* event(row.id, "sent", note);
        yield* raiseFollowUp(row);
        if (row.quoteRequestNo !== null) {
          yield* requestNotices.quoted(row.quoteRequestNo, row.reference);
        }
      } else if (to === "won") {
        yield* touch(row.id, { status: "won" });
        yield* setDecidedAt(row, "now()");
        if (row.sentTerms === null) yield* keepTerms(row);
        yield* event(row.id, "won", note);
        yield* closeOnWin(row);
      } else if (to === "lost") {
        if (lostReasonCode === undefined) {
          const reasons = yield* sql`
              SELECT 1 AS ok FROM reference_codes WHERE kind = 'lost_reason' AND active LIMIT 1
            `;
          if (reasons.length > 0) return yield* refused(row, "Pick why the quote was lost");
        }
        yield* references.check("lostReasonCode", "lost_reason", lostReasonCode);
        yield* touch(row.id, {
          status: "lost",
          lost_reason_code: lostReasonCode ?? null,
          lost_note: note,
          ...(row.approvalStatus === "submitted" && { approval_status: "none" }),
        });
        yield* setDecidedAt(row, "now()");
        let reason = "";
        if (lostReasonCode !== undefined) {
          const [found] = yield* sql`
              SELECT description FROM reference_codes
              WHERE kind = 'lost_reason' AND code = ${lostReasonCode}
            `.pipe(readDescriptions);
          reason = found?.description || lostReasonCode;
        }
        yield* event(row.id, "lost", saying([reason, note]));
        // A newer version is still chased.
        yield* closeFollowUps(
          (yield* familyIds(row)).filter((id) => id <= row.id),
          saying([`Quote ${row.reference} lost`, reason]),
        );
      } else {
        yield* touch(row.id, { status: "draft", lost_reason_code: null, lost_note: "" });
        yield* sql`
            UPDATE quotes SET decided_at = NULL, sent_terms = NULL WHERE id = ${row.id}
          `;
        yield* event(row.id, "reopened", note);
      }
    }, atomic(sql));

    const submit = Effect.fn("QuoteRepo.submit")(function* (input: Sent["submitQuote"]) {
      const { row, rules, breaks } = yield* claim(yield* lock(input.quoteNo));
      if (!isOpen(row)) {
        return yield* refused(row, `A ${row.status} quote is not submitted for approval`);
      }
      if (row.approvalStatus === "submitted") {
        return yield* refused(row, "The quote is already waiting for approval");
      }
      if (row.approvalStatus === "approved") {
        return yield* refused(row, "The quote is already approved");
      }
      if (!approvalOn(rules)) {
        return yield* refused(
          row,
          "Quotes need no approval: Quoting rates has it off, or names no approver",
        );
      }
      if (row.customerCode === null) {
        return yield* refused(row, "Pick a customer before submitting the quote");
      }
      if (breaks.length === 0) return yield* refused(row, "The quote has no prices yet");
      yield* refuseUnchecked(row, "submitted for approval");
      yield* touch(row.id, {
        approval_status: "submitted",
        approval_asked: !approvalApplies(rules, row.pricedByEmail, {
          ...worthOf(breaks),
          costMissing: row.costMissing,
        }),
      });
      const said = input.note?.trim() ?? "";
      yield* event(row.id, "submitted", said);
      yield* approvals.submitted(row, rules, said);
      yield* tellPriced(row, "Waiting for approval");
    }, changing);

    const withdraw = Effect.fn("QuoteRepo.withdraw")(function* (input: Sent["withdrawQuote"]) {
      const user = yield* CurrentUser;
      const { row, rules } = yield* lock(input.quoteNo);
      if (!isOpen(row)) return yield* refused(row, `A ${row.status} quote cannot be withdrawn`);
      if (row.approvalStatus !== "submitted") {
        return yield* refused(row, "Only a quote waiting for approval can be withdrawn");
      }
      if (
        row.createdBy !== user.id &&
        row.pricedBy !== user.id &&
        !actsAsApprover(rules, user) &&
        (yield* submitterOf(row.id)) !== user.id
      ) {
        return yield* refused(
          row,
          "Only its author, whoever submitted it or last changed its prices, or an approver can withdraw the quote",
        );
      }
      const said = input.note?.trim() ?? "";
      yield* touch(row.id, { approval_status: "none" });
      yield* event(row.id, "withdrawn", said);
      yield* tellOwners(row, answerText("Withdrawn from approval", user, said));
    }, changing);

    const decide = Effect.fn("QuoteRepo.decide")(function* ({
      quoteNo,
      decision,
      note,
      prices = [],
      acceptNoCost = false,
    }: Sent["decideQuote"]) {
      const user = yield* CurrentUser;
      const locked = yield* lock(quoteNo);
      const { row } = locked;
      if (!actsAsApprover(locked.rules, user)) {
        return yield* refused(row, "Only an approver can decide a quote's approval");
      }
      if (!locked.needsApproval) {
        return yield* refused(
          row,
          row.approvalStatus === "approved"
            ? "The quote is already approved"
            : "The quote does not need approval",
        );
      }
      const comment = note?.trim() ?? "";
      if (decision !== "approved") {
        if (row.approvalStatus !== "submitted") {
          return yield* refused(row, "Only a submitted quote can be sent back or rejected");
        }
        if (comment === "") {
          return yield* refused(
            row,
            decision === "rejected"
              ? "Give the reason for rejecting the quote"
              : "Say what needs to change",
          );
        }
        if (prices.length > 0) {
          return yield* invalid("Prices are answered one by one only when the quote is approved");
        }
        yield* clearPriceApprovals(row.id);
        yield* touch(row.id, { approval_status: decision });
        yield* event(row.id, decision, comment);
        const what = decision === "rejected" ? "Rejected" : "Sent back for changes";
        return yield* tellOwners(row, answerText(what, user, comment));
      }
      yield* refuseUnchecked(row, "approved");
      const unknown = prices.find(
        (p) => !locked.breaks.some((b) => sameQuantity(b.quantity, p.quantity)),
      );
      if (unknown) {
        return yield* invalid(
          `The quote has no price for ${intText(unknown.quantity)} any more: look at its prices again`,
        );
      }
      const answers = locked.breaks.map((b) => {
        const given = prices.find((p) => sameQuantity(p.quantity, b.quantity));
        const approved = given?.approved ?? true;
        return {
          quote_id: row.id,
          quantity: r2(b.quantity),
          approved,
          unit_price: b.unitPrice,
          min_unit_price: approved ? (given?.minUnitPrice ?? null) : null,
          decided_by: user.id,
        };
      });
      const agreed = answers.filter((a) => a.approved);
      if (agreed.length === 0) {
        return yield* invalid("No price is approved: send the quote back or reject it instead");
      }
      const minimums = answers.filter((a) => a.min_unit_price !== null);
      const over = minimums.find((a) => a.min_unit_price! > a.unit_price);
      if (over) {
        return yield* invalid(
          `The minimum at ${intText(over.quantity)} is over the price being approved`,
        );
      }
      const missing = missingCostOf(row, agreed);
      if (missing !== null && !acceptNoCost) {
        return yield* refused(
          row,
          `The margin can't be worked out: ${missing}. Tick that you approve it without that cost, or send it back`,
        );
      }
      yield* clearPriceApprovals(row.id);
      for (const answer of answers) {
        yield* sql`INSERT INTO quote_price_approvals ${sql.insert(answer)}`;
      }
      const not = answers.filter((a) => !a.approved).map((a) => a.quantity);
      yield* touch(row.id, {
        approval_status: decision,
        approved_without_cost: missing !== null,
        ...(not.length > 0 &&
          row.status === "draft" &&
          copyColumns({ hiddenQuantities: [...row.hiddenQuantities, ...not] })),
      });
      const detail = saying(
        [
          missing === null ? "" : "without knowing the margin",
          not.length > 0 ? `not at ${quantitiesText(not)}` : "",
          minimums.length > 0
            ? `with a minimum price at ${quantitiesText(minimums.map((a) => a.quantity))}`
            : "",
        ],
        "; ",
      );
      yield* event(row.id, decision, saying([detail && `Approved ${detail}`, comment], ". "));
      yield* tellOwners(
        row,
        answerText(detail === "" ? "Approved" : `Approved, ${detail},`, user, comment),
      );
    }, changing);

    const takeBackApproval = Effect.fn("QuoteRepo.takeBackApproval")(function* (
      input: Sent["takeBackQuoteApproval"],
    ) {
      const user = yield* CurrentUser;
      const { row, rules, breaks } = yield* lock(input.quoteNo);
      if (!actsAsApprover(rules, user)) {
        return yield* refused(row, "Only an approver can take a quote's approval back");
      }
      if (row.approvalStatus !== "approved") {
        return yield* refused(row, "The quote is not approved");
      }
      if (!isOpen(row)) {
        return yield* refused(row, `The quote is ${row.status}; its approval stays`);
      }
      if (!isHeld(rules, { ...row, approvalStatus: "submitted" }, breaks)) {
        return yield* refused(
          row,
          "The quote does not need approval, so there is none to take back",
        );
      }
      const said = input.note?.trim() ?? "";
      yield* clearPriceApprovals(row.id);
      yield* touch(row.id, { approval_status: "submitted" });
      yield* event(row.id, "approval_taken_back", said);
      yield* tellOwners(row, answerText("Approval taken back", user, said));
    }, changing);

    /** The approval settings changed under them. */
    const releaseUnneeded = Effect.fn("QuoteRepo.releaseUnneeded")(function* () {
      const rules = yield* rulesNow;
      const rows = yield* sql`
          ${selectRow} ${rowFrom}
          WHERE q.approval_status = 'submitted' AND q.status IN ('draft', 'sent')
            AND NOT ${held(rules)}
          ORDER BY q.id
          FOR UPDATE OF q
        `.pipe(readQuoteRows);
      for (const row of rows) {
        yield* touch(row.id, { approval_status: "none" });
        yield* event(row.id, "withdrawn", NOT_NEEDED);
        yield* tellOwners(row, NOT_NEEDED);
      }
    }, atomic(sql));

    const markAiReviewed = Effect.fn("QuoteRepo.markAiReviewed")(function* (
      input: Sent["markQuoteAiReviewed"],
    ) {
      const { row } = yield* claim(yield* lock(input.quoteNo));
      if (row.aiSourceFile === null) {
        return yield* refused(row, "The quote was not converted by AI; there is nothing to check");
      }
      if (row.aiReviewedAt !== null) {
        return yield* refused(row, "The quote's AI conversion is already checked");
      }
      yield* touch(row.id, { ai_reviewed_at: new Date(), ai_reviewed_by: yield* actorId });
      yield* event(row.id, "ai_reviewed", `Checked against ${row.aiSourceFile}`);
    }, changing);

    const recordConverted = Effect.fn("QuoteRepo.recordConverted")(function* (
      row: QuoteRow,
      result: {
        readonly specId: number;
        readonly versionNo: number;
        readonly item: string;
        readonly orderNo: number | null;
      },
    ) {
      const { specId, orderNo } = result;
      yield* touch(row.id, { status: "won", spec_id: specId, sales_order_no: orderNo });
      if (row.status !== "won") {
        yield* setDecidedAt(row, "now()");
        yield* event(row.id, "won");
      }
      yield* closeOnWin(row);
      // The samples asked for from any version go on the item, numbered on from its own, of the
      // version just made.
      yield* sql`
          UPDATE spec_samples sa
          SET spec_id = ${specId}, version_no = ${result.versionNo}, sample_no = n.sample_no
          FROM (
            SELECT w.id, row_number() OVER (ORDER BY w.sample_no, w.id)
                         + coalesce((SELECT max(x.sample_no) FROM spec_samples x
                                     WHERE x.spec_id = ${specId}), 0) AS sample_no
            FROM spec_samples w JOIN quotes f ON f.id = w.quote_id
            WHERE w.spec_id IS NULL AND coalesce(f.family_id, f.id) = ${row.familyId ?? row.id}
          ) n
          WHERE sa.id = n.id
        `.pipe(Effect.orDie);
      // Blanks leave the item's own.
      yield* sql`
          UPDATE specs SET min_order_qty = coalesce(${row.minOrderQty}, min_order_qty),
                 reorder_frequency = coalesce(nullif(${row.reorderFrequency}, ''), reorder_frequency),
                 lead_time_days = coalesce(${row.leadTimeDays}, lead_time_days)
          WHERE id = ${specId}
        `.pipe(Effect.orDie);
      yield* event(
        row.id,
        "converted",
        `Item ${result.item}${orderNo === null ? "" : `, sales order ${orderNo}`}`,
      );
    });

    return {
      list,
      page,
      searchBySize,
      filterOptions,
      summarize,
      followUps,
      get,
      rate,
      create,
      createRebuild,
      importOld,
      save: (input: SaveQuoteInput) => save(input),
      previewTypeChange,
      /** Its typed prices stay to the cent. */
      changeType: ({ quoteNo, to }: Sent["changeQuoteType"]) => save({ quoteNo }, to),
      duplicate,
      remove,
      send,
      email,
      requote,
      setStatus,
      submit,
      withdraw,
      decide,
      takeBackApproval,
      releaseUnneeded,
      markAiReviewed,
      lock,
      recordConverted,
      context,
    };
  }),
}) {
  static readonly layer = Layer.effect(QuoteRepo, QuoteRepo.make).pipe(
    Layer.provide([TaskNotices.layer, ApprovalNotices.layer, QuoteRequestNotices.layer]),
  );
}
