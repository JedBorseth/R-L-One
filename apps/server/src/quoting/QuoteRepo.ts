import {
  type AiConversionInput,
  breaksByQuantity,
  businessDate,
  type CreateQuoteInput,
  CurrentUser,
  defaultPalletPrice,
  defaultPalletSize,
  EmailOutcome,
  InvalidState,
  ItemNo,
  type ItemOrdering,
  NO_CUSTOMER_PREFIX,
  NotFound,
  openParts,
  type PageQuotesInput,
  pricesStayApproved,
  QUOTE_LIST_LIMIT,
  Quote,
  type QuoteCopyPatch,
  QuoteCopyPrices,
  type QuoteFilter,
  QuoteFilterOptions,
  QuoteFollowUpDue,
  QuoteFollowUps,
  type QuoteIntake,
  QuoteListSummary,
  type QuoteMoveType,
  type QuoteNoteBlock,
  type QuotePriceDecision,
  QuoteSendMethod,
  QuoteSet,
  QuoteSizeMatch,
  type QuoteSort,
  type QuoteStatus,
  QuoteSummary,
  type QuoteTooling,
  QuoteTypeChange,
  QuoteTypeChangeBreak,
  type QuoteTypeId,
  type RequotePrices,
  type RequoteReason,
  type SaveQuoteInput,
  SPEC_SIZE_TOLERANCE_16THS,
  StaffEmail,
  type StaffUser,
  sameQuantity,
  setPriceProblem,
  startingMarginFor,
  tooMuchOnQuote,
  UnknownReference,
  ValidationFailed,
  withIntake,
} from "@rl-one/domain";
import {
  type BaseInputs,
  blankOverrideChange,
  type CalcResult,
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
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { copyFilesSql } from "../attachments/drawingSql.ts";
import {
  containsPattern,
  containsSized,
  customerMatches,
  isSizeTyped,
} from "../customers/sqlHelpers.ts";
import { pageOf } from "../estimating/sqlSupport.ts";
import { checkedMessage, cleanRecipients, emailDocument, pdfFile } from "../mail/emailRecords.ts";
import { TaskNotices } from "../notifications/TaskNotices.ts";
import { IMPORT_USER } from "../quote-import/importUser.ts";
import type { OldQuoteShape } from "../quote-import/OldQuote.ts";
import { QuoteRequestNotices } from "../quote-requests/QuoteRequestNotices.ts";
import { requestForQuote } from "../quote-requests/QuoteRequestRepo.ts";
import { customerIncreasesSince } from "../sales/lastOrder.ts";
import {
  AiRowFields,
  aiConversionOf,
  aiInsertColumns,
  aiSelect,
  aiUnreviewedSql,
} from "../shared/AiConversions.ts";
import { seesContacts } from "../shared/Contacts.ts";
import { ItemNumbers, References, Sequences } from "../shared/index.ts";
import { decodeJsonRows, jsonRows } from "../shared/JsonRows.ts";
import {
  blankLast,
  keysetPage,
  type ListPageOf,
  type SortKey,
  wordKeys,
} from "../shared/Paging.ts";
import { accountRepEmail } from "../shared/reps.ts";
import { decodeJsonPriceHistory, lastPricedOf, priceHistoryJson } from "../specs/priceHistory.ts";
import { ApprovalNotices } from "./ApprovalNotices.ts";
import {
  APPROVER_ABLE,
  type ApprovalRules,
  actsAsApprover,
  approvalApplies,
  approvalOn,
  isApprover,
  needsApproval,
  needsApprovalSql as needsApprovalUnder,
  readApprovalRules,
  rulesFrom,
  SETTINGS_VALUE,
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
  deliveredUnitPrice: Schema.NullOr(Schema.Number),
});
type BreakRow = typeof BreakRow.Type;
const decodeBreaks = Schema.decodeUnknownEffect(Schema.Array(BreakRow));
const decodeJsonBreaks = decodeJsonRows(BreakRow);

/** The breaks of the quote whose id is the SQL `quoteId`, as a JSON column. */
const breaksJson = (quoteId: string) =>
  jsonRows(
    `SELECT qb.quote_id AS "quoteId", qb.seq, qb.quantity::float8 AS quantity,
            qb.unit_cost::float8 AS "unitCost", qb.calc_unit_price::float8 AS "calcUnitPrice",
            qb.unit_price::float8 AS "unitPrice", qb.price_override AS "priceOverride",
            qb.total::float8 AS total, qb.margin_pct::float8 AS "marginPct",
            qb.labour_hours::float8 AS "labourHours",
            qb.delivered_unit_price::float8 AS "deliveredUnitPrice"
     FROM quote_breaks qb WHERE qb.quote_id = ${quoteId}`,
    "x.seq",
  );
/** A quote `q`'s breaks as a JSON column. */
const BREAKS_JSON = breaksJson("q.id");

const QuoteSummaryRowFields = {
  id: Schema.Int,
  quoteNo: Schema.Int,
  itemNo: Schema.NullOr(Schema.String),
  itemVersion: Schema.Int,
  reference: Schema.String,
  quoteType: Schema.String,
  customerCode: Schema.NullOr(Schema.String),
  customerName: Schema.NullOr(Schema.String),
  repCode: Schema.NullOr(Schema.String),
  title: Schema.String,
  yourRef: Schema.String,
  description: Schema.String,
  quoteDate: Schema.String,
  validUntil: Schema.String,
  status: Schema.Literals(["draft", "sent", "won", "lost"]),
  approvalStatus: Schema.Literals(["none", "submitted", "approved", "changes", "rejected"]),
  /** Submitted though the rules asked for no approval (`needsApproval`). */
  approvalAsked: Schema.Boolean,
  specNo: Schema.NullOr(ItemNo),
  salesOrderNo: Schema.NullOr(Schema.Int),
  createdAt: Schema.Date,
  createdBy: Schema.NullOr(Schema.String),
  createdByName: Schema.NullOr(Schema.String),
  createdByEmail: Schema.NullOr(Schema.String),
  /** Who last changed its customer, inputs or prices, other than an approver (`save`). */
  pricedBy: Schema.NullOr(Schema.String),
  pricedByEmail: Schema.NullOr(Schema.String),
  updatedAt: Schema.Date,
  versionNo: Schema.Int,
  versionCount: Schema.Int,
  replacedBy: Schema.NullOr(Schema.String),
  costMissing: Schema.Boolean,
  winRatingPct: Schema.NullOr(Schema.Int),
  lostReasonCode: Schema.NullOr(Schema.String),
  lostReason: Schema.NullOr(Schema.String),
  aiUnreviewed: Schema.Boolean,
  rebuildsItem: Schema.Boolean,
};
const QuoteSummaryRowSchema = Schema.Struct(QuoteSummaryRowFields);
type QuoteSummaryRow = typeof QuoteSummaryRowSchema.Type;
const ListRow = Schema.Struct({ ...QuoteSummaryRowFields, breaks: Schema.Array(BreakRow) });
const decodeJsonListRows = decodeJsonRows(ListRow);
/** A row of `page`, with what its order is worked out from besides its own columns. */
const PageRow = Schema.Struct({
  ...ListRow.fields,
  exact: Schema.Boolean,
  needs: Schema.Boolean,
});
type PageRow = typeof PageRow.Type;
const decodeJsonPageRows = decodeJsonRows(PageRow);

/** The new die or plates a quote needs, from its row. */
const toolingOf = (row: {
  readonly newDieNeeded: boolean;
  readonly newPlateNeeded: boolean;
  readonly newPlateColours: ReadonlyArray<string>;
}): QuoteTooling => ({
  newDie: row.newDieNeeded,
  newPlates: row.newPlateNeeded,
  plateColours: row.newPlateColours,
});

/** The same for its next version or copy: what an order already paid for is made. */
const toolingToMake = (
  row: Parameters<typeof toolingOf>[0],
  paid: { readonly die: boolean; readonly plates: boolean },
): QuoteTooling => {
  const { newDie, newPlates, plateColours } = toolingOf(row);
  return {
    newDie: newDie && !paid.die,
    newPlates: newPlates && !paid.plates,
    plateColours,
  };
};

/** `row` with its tooling charges settled; a die or plates an order pays for is not made again. */
const withSettled = (
  row: QuoteRow,
  settled: {
    readonly inputs: unknown;
    readonly results: unknown;
    readonly die: boolean;
    readonly plates: boolean;
  },
): QuoteRow => ({
  ...row,
  inputs: settled.inputs as QuoteRow["inputs"],
  results: settled.results as QuoteRow["results"],
  newDieNeeded: row.newDieNeeded && !settled.die,
  newPlateNeeded: row.newPlateNeeded && !settled.plates,
});

/** The columns that keep `tooling`. Colours are kept only with new plates. */
const toolingColumns = (tooling: QuoteTooling) => {
  const colours = tooling.plateColours.map((c) => c.trim()).filter((c) => c !== "");
  return {
    new_die_needed: tooling.newDie,
    new_plate_needed: tooling.newPlates,
    new_plate_colours: tooling.newPlates ? colours : [],
  };
};

const QuoteRowSchema = Schema.Struct({
  ...QuoteSummaryRowFields,
  contactId: Schema.NullOr(Schema.Int),
  validDays: Schema.Int,
  lostNote: Schema.String,
  sentAt: Schema.NullOr(Schema.Date),
  inputs: Schema.Unknown,
  results: Schema.Unknown,
  priceOverrides: Schema.Unknown,
  fxUSDCAD: Schema.NullOr(Schema.Number),
  usdSell: Schema.NullOr(Schema.Number),
  customerCurrency: Schema.NullOr(Schema.String),
  customerNotes: Schema.String,
  internalNotes: Schema.String,
  notesDoc: Schema.Unknown,
  specId: Schema.NullOr(Schema.Int),
  quoteRequestNo: Schema.NullOr(Schema.Int),
  newDieNeeded: Schema.Boolean,
  newPlateNeeded: Schema.Boolean,
  newPlateColours: Schema.Array(Schema.String),
  approvedWithoutCost: Schema.Boolean,
  askedIntake: Schema.Unknown,
  authorRepCode: Schema.NullOr(Schema.String),
  authorPhone: Schema.String,
  updatedBy: Schema.NullOr(Schema.String),
  familyId: Schema.NullOr(Schema.Int),
  requoteOf: Schema.NullOr(Schema.String),
  ourRef: Schema.String,
  join: Schema.String,
  printed: Schema.String,
  priceUnit: Schema.Literals(["each", "per_m", "per_set"]),
  shipToAddressId: Schema.NullOr(Schema.Int),
  hiddenQuantities: Schema.Array(Schema.Number),
  showDelivered: Schema.Boolean,
  copyPrices: QuoteCopyPrices,
  copyNote: Schema.String,
  attention: Schema.String,
  specialInstructions: Schema.String,
  approvedBy: Schema.String,
  palletPrice: Schema.NullOr(Schema.Number),
  palletSize: Schema.String,
  classificationCode: Schema.NullOr(Schema.String),
  ownTerms: Schema.NullOr(Schema.String),
  sentTerms: Schema.Unknown,
  minOrderQty: Schema.NullOr(Schema.Int),
  reorderFrequency: Schema.String,
  leadTimeDays: Schema.NullOr(Schema.Int),
  /** The item version it rebuilds, by its number now; null for any other quote. */
  rebuildVersionId: Schema.NullOr(Schema.Int),
  rebuildSpecNo: Schema.NullOr(ItemNo),
  rebuildVersionNo: Schema.NullOr(Schema.Int),
  rebuildNotes: Schema.Array(Schema.String),
  ...AiRowFields,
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
const VersionRow = Schema.Struct({
  id: Schema.Int,
  quoteNo: Schema.Int,
  reference: Schema.String,
  quoteDate: Schema.String,
  sentAt: Schema.NullOr(Schema.Date),
  status: Schema.String,
  reason: Schema.String,
  specNo: Schema.NullOr(ItemNo),
  wonAt: Schema.NullOr(Schema.Date),
  wonQuantity: Schema.NullOr(Schema.Number),
  hiddenQuantities: Schema.Array(Schema.Number),
  copyPrices: QuoteCopyPrices,
  results: Schema.Unknown,
  breaks: Schema.Array(BreakRow),
});
const decodeJsonVersions = decodeJsonRows(VersionRow);
/** Every version of quote `q`, itself included, each with its breaks, as a JSON column. */
const VERSIONS_JSON = jsonRows(
  `SELECT f.id, f.quote_no AS "quoteNo", f.reference, f.quote_date::text AS "quoteDate",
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
const SendRow = Schema.Struct({
  id: Schema.Int,
  method: QuoteSendMethod,
  recipients: Schema.Array(Schema.String),
  note: Schema.String,
  prices: Schema.Unknown,
  sentAt: Schema.Date,
  sentByName: Schema.NullOr(Schema.String),
});
const decodeJsonSends = decodeJsonRows(SendRow);
/** Every time quote `q` was sent, as a JSON column. */
const SENDS_JSON = jsonRows(
  `SELECT qs.id, qs.method, qs.recipients, qs.note, qs.prices, qs.sent_at AS "sentAt",
          su.name AS "sentByName"
   FROM quote_sends qs LEFT JOIN auth_user su ON su.id = qs.sent_by
   WHERE qs.quote_id = q.id`,
  "x.id",
);
const EmailRow = Schema.Struct({
  id: Schema.Int,
  sendId: Schema.NullOr(Schema.Int),
  recipients: Schema.Array(Schema.String),
  cc: Schema.Array(Schema.String),
  withheld: Schema.Array(Schema.String),
  subject: Schema.String,
  outcome: EmailOutcome,
  detail: Schema.String,
  sentAt: Schema.Date,
  sentByName: Schema.NullOr(Schema.String),
});
const decodeJsonEmails = decodeJsonRows(EmailRow);
/** An approver's answer to each price of quote `q` (`quote_price_approvals`), as a JSON column. */
const PriceApprovalRow = Schema.Struct({
  quantity: Schema.Number,
  approved: Schema.Boolean,
  unitPrice: Schema.Number,
  minUnitPrice: Schema.NullOr(Schema.Number),
  decidedBy: Schema.NullOr(Schema.String),
  decidedAt: Schema.Date,
});
type PriceApprovalRow = typeof PriceApprovalRow.Type;
const decodeJsonPriceApprovals = decodeJsonRows(PriceApprovalRow);
const PRICE_APPROVALS_JSON = jsonRows(
  `SELECT pa.quantity::float8 AS quantity, pa.approved, pa.unit_price::float8 AS "unitPrice",
          pa.min_unit_price::float8 AS "minUnitPrice", pu2.name AS "decidedBy",
          pa.decided_at AS "decidedAt"
   FROM quote_price_approvals pa LEFT JOIN auth_user pu2 ON pu2.id = pa.decided_by
   WHERE pa.quote_id = q.id`,
  "x.quantity",
);

/** Every email of quote `q` from orders@, sent or tried, as a JSON column. */
const EMAILS_JSON = jsonRows(
  `SELECT es.id, es.send_id AS "sendId", es.recipients, es.cc, es.withheld, es.subject,
          es.outcome, es.detail, es.sent_at AS "sentAt", eu.name AS "sentByName"
   FROM email_sends es LEFT JOIN auth_user eu ON eu.id = es.sent_by
   WHERE es.document_type = 'quote' AND es.document_id = q.id`,
  "x.id",
);

/** What the history and the contact log say of each way a quote is sent. */
const SENT_HOW: Record<QuoteSendMethod, string> = {
  email: "by email",
  in_person: "in person",
  phone: "by phone",
  other: "another way",
};

const decodeReferences = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ reference: Schema.String })),
);

/** What staff see for each requote reason. */
const REQUOTE_REASON: Record<RequoteReason, string> = {
  pricing: "Pricing missed the mark",
  price_increase: "Price increase",
  spec_changed: "Customer changed the design or quantities",
  expired: "Quote expired",
  other: "Other",
};

const decodeQuote = Schema.decodeUnknownEffect(Quote);
const decodeCodeRows = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ code: Schema.String })),
);
const decodeSummary = Schema.decodeUnknownEffect(QuoteSummary);
const decodeSizeMatches = Schema.decodeUnknownEffect(Schema.Array(QuoteSizeMatch));

/** Past this a typed size is a slip of the keys, and is not kept as a size. */
const MAX_SIZE_INCHES = 100_000;

/** A size in inches as sixteenths; 0 when it is not a size. */
const sixteenths = (inches: number) =>
  Number.isFinite(inches) && inches > 0 ? Math.round(inches * 16) : 0;

/**
 * The size a quote is found by (`searchBySize`): what its engine describes, in sixteenths.
 * Null when the type has no size, no length and width are typed yet, or one is absurd.
 */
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
const decodeSet = Schema.decodeUnknownEffect(QuoteSet);
const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));
const OwnerRow = Schema.Struct({ customerCode: Schema.NullOr(Schema.String) });
const decodeOwners = Schema.decodeUnknownEffect(Schema.Array(OwnerRow));
const decodeDescriptions = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ description: Schema.String })),
);
const FollowUpRow = Schema.Struct({
  taskId: Schema.Int,
  quoteId: Schema.Int,
  assignedTo: Schema.NullOr(Schema.String),
  dueOn: Schema.String,
});
const decodeFollowUps = Schema.decodeUnknownEffect(Schema.Array(FollowUpRow));
const decodeJsonFollowUps = decodeJsonRows(FollowUpRow);
/** Quote `q`'s next open follow-up as a JSON column: a list of one, or none. */
const NEXT_FOLLOW_UP_JSON = jsonRows(
  `SELECT t.id AS "taskId", t.quote_id AS "quoteId", t.assigned_to AS "assignedTo",
          t.due_on::text AS "dueOn"
   FROM crm_tasks t WHERE t.quote_id = q.id AND t.completed_at IS NULL
   ORDER BY t.due_on, t.id LIMIT 1`,
  `x."taskId"`,
);
const decodeFollowUpsDue = Schema.decodeUnknownEffect(Schema.Array(QuoteFollowUpDue));
const SummaryRow = Schema.Struct({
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
const decodeFilterOptions = Schema.decodeUnknownEffect(QuoteFilterOptions);
const decodeSummaryRows = Schema.decodeUnknownEffect(Schema.Array(SummaryRow));
const isStaffEmail = Schema.is(StaffEmail);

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
/** With the rep the author is, for the customer's copy. */
const QUOTE_ROW_FROM = `${QUOTE_FROM}
  LEFT JOIN staff_preferences ap ON ap.user_id = q.created_by
  LEFT JOIN reference_codes ar ON ar.kind = 'rep' AND ar.code = ap.rep_code
  LEFT JOIN spec_versions rv ON rv.id = q.rebuild_spec_version_id
  LEFT JOIN specs rs ON rs.id = rv.spec_id`;

/**
 * Quote `q` is won and waits for somebody to make its item (domain `awaitsConversion`). One
 * replaced by a newer version (`replacedSql`) waits for nothing: that version is converted.
 */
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

/** Whether the row shows a margin: a quote with no price yet, or no cost, shows none. */
const HAS_MARGIN = "(mb.unit_price > 0 AND NOT q.cost_missing)";
const marginOf = (row: PageRow) => {
  const min = minBreakOf(row);
  return min && min.unitPrice > 0 && !row.costMissing ? min.marginPct : null;
};
const winRatingOf = (row: PageRow) =>
  row.status === "draft" || row.status === "sent" ? row.winRatingPct : null;
const unpricedLast: SortKey<PageRow> = blankLast(
  "coalesce(mb.unit_price, 0) = 0",
  (r) => (minBreakOf(r)?.unitPrice ?? 0) === 0,
);

/**
 * How `page` orders each sort; the quote number makes every quote unique. `mb` is
 * `MIN_BREAK_JOIN`, `ask` what the request asks of the row (`page`).
 */
const quoteNoKey: SortKey<PageRow> = { sql: "q.quote_no", type: "int", value: (r) => r.quoteNo };
const quoteSortKeys: Record<QuoteSort, ReadonlyArray<SortKey<PageRow>>> = {
  // In the order they were raised, whichever customer's letters they start with.
  reference: [quoteNoKey],
  customer: [...wordKeys<PageRow>("coalesce(c.name, '')", (r) => r.customerName ?? ""), quoteNoKey],
  title: [...wordKeys<PageRow>("q.title", (r) => r.title), quoteNoKey],
  quoteType: [{ sql: "q.quote_type", type: "text", value: (r) => r.quoteType }, quoteNoKey],
  minQty: [
    blankLast("mb.quantity IS NULL", (r) => minBreakOf(r) === undefined),
    {
      sql: "coalesce(mb.quantity, 0)",
      type: "numeric",
      value: (r) => minBreakOf(r)?.quantity ?? 0,
    },
    quoteNoKey,
  ],
  unitPrice: [
    unpricedLast,
    {
      sql: "coalesce(mb.unit_price, 0)",
      type: "numeric",
      value: (r) => minBreakOf(r)?.unitPrice ?? 0,
    },
    quoteNoKey,
  ],
  margin: [
    blankLast(`NOT coalesce(${HAS_MARGIN}, false)`, (r) => marginOf(r) === null),
    {
      sql: `CASE WHEN ${HAS_MARGIN} THEN mb.margin_pct ELSE 0 END`,
      type: "numeric",
      value: (r) => marginOf(r) ?? 0,
    },
    quoteNoKey,
  ],
  total: [
    unpricedLast,
    { sql: "coalesce(mb.total, 0)", type: "numeric", value: (r) => minBreakOf(r)?.total ?? 0 },
    quoteNoKey,
  ],
  // Only an open quote shows one.
  winRating: [
    blankLast(
      "q.status NOT IN ('draft', 'sent') OR q.win_rating_pct IS NULL",
      (r) => winRatingOf(r) === null,
    ),
    { sql: "coalesce(q.win_rating_pct, 0)", type: "int", value: (r) => r.winRatingPct ?? 0 },
    quoteNoKey,
  ],
  status: [{ sql: "q.status", type: "text", value: (r) => r.status }, quoteNoKey],
  approval: [
    {
      sql: "CASE WHEN q.approval_status = 'none' AND ask.needs THEN 'needs' ELSE q.approval_status END",
      type: "text",
      value: (r) => (r.approvalStatus === "none" && r.needs ? "needs" : r.approvalStatus),
    },
    quoteNoKey,
  ],
  quoteDate: [{ sql: "q.quote_date", type: "date", value: (r) => r.quoteDate }, quoteNoKey],
  author: [
    ...wordKeys<PageRow>(
      "coalesce(cu.name, q.created_by, '')",
      (r) => r.createdByName ?? r.createdBy ?? "",
    ),
    quoteNoKey,
  ],
};
/** Newest first, after the quote whose number was typed. */
const newestFirst: ReadonlyArray<SortKey<PageRow>> = [
  { sql: "q.id", type: "int", value: (r) => r.id, desc: true },
];
const exactFirst: ReadonlyArray<SortKey<PageRow>> = [
  { sql: "ask.exact", type: "boolean", value: (r) => r.exact, desc: true },
  ...newestFirst,
];
const MIN_BREAK_SORTS: ReadonlySet<QuoteSort> = new Set(["minQty", "unitPrice", "margin", "total"]);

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

/** The customer's copy fields of a stored quote. */
const copyOf = (row: QuoteRow) => ({
  ourRef: row.ourRef,
  yourRef: row.yourRef,
  join: row.join,
  printed: row.printed,
  priceUnit: row.priceUnit,
  shipToAddressId: row.shipToAddressId,
  hiddenQuantities: row.hiddenQuantities,
  showDelivered: row.showDelivered,
  prices: row.copyPrices,
  note: row.copyNote,
  attention: row.attention,
  specialInstructions: row.specialInstructions,
  approvedBy: row.approvedBy,
  palletPrice: row.palletPrice,
  palletSize: row.palletSize,
});

/** The parts of a customer's copy that are that customer's, blank for a copy to another. */
const NOBODYS = {
  ourRef: "",
  yourRef: "",
  shipToAddressId: null,
  note: "",
  attention: "",
  specialInstructions: "",
  approvedBy: "",
} satisfies QuoteCopyPatch;

/** How often and in what quantity the item is ordered, as the quote has it. */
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

/** The item a quote rebuilds; null for any other quote. */
export const rebuildOf = (row: QuoteRow): Quote["rebuild"] =>
  row.rebuildSpecNo === null || row.rebuildVersionNo === null
    ? null
    : { specNo: row.rebuildSpecNo, versionNo: row.rebuildVersionNo, notes: row.rebuildNotes };

/** The AI conversion a copy of `row` carries: its own while nobody has checked it, else none. */
const uncheckedAiOf = (row: QuoteRow): Record<string, unknown> =>
  row.aiSourceFile === null || row.aiReviewedAt !== null
    ? {}
    : {
        ai_source_file: row.aiSourceFile,
        ai_converted_at: row.aiConvertedAt,
        ai_confidence: row.aiConfidence,
        ai_notes: row.aiNotes,
      };

/** The `quotes` columns a copy patch sets (text trimmed; hidden quantities to the cent). */
const copyColumns = (patch: QuoteCopyPatch): Record<string, unknown> => {
  const out: Record<string, unknown> = {};
  const text = (column: string, v: string | undefined) => {
    if (v !== undefined) out[column] = v.trim();
  };
  text("our_ref", patch.ourRef);
  text("your_ref", patch.yourRef);
  text("join_type", patch.join);
  text("printed", patch.printed);
  text("copy_note", patch.note);
  text("copy_attention", patch.attention);
  text("copy_special_instructions", patch.specialInstructions);
  text("copy_approved_by", patch.approvedBy);
  text("pallet_size", patch.palletSize);
  if (patch.palletPrice !== undefined) {
    out.pallet_price = patch.palletPrice === null ? null : r2(patch.palletPrice);
    // No pallet charge names no pallet.
    if (patch.palletPrice === null && patch.palletSize === undefined) out.pallet_size = "";
  }
  if (patch.priceUnit !== undefined) out.price_unit = patch.priceUnit;
  if (patch.shipToAddressId !== undefined) out.ship_to_address_id = patch.shipToAddressId;
  if (patch.showDelivered !== undefined) out.copy_show_delivered = patch.showDelivered;
  if (patch.prices !== undefined) out.copy_prices = patch.prices;
  if (patch.hiddenQuantities !== undefined) {
    out.copy_hidden_quantities = [
      ...new Set(patch.hiddenQuantities.map((q) => Math.round(q * 100) / 100)),
    ]
      .sort((a, b) => a - b)
      // As strings: the client refuses an array that mixes whole and decimal numbers.
      .map(String);
  }
  return out;
};

const overridesOf = (v: unknown): Record<string, number> => {
  const out: Record<string, number> = {};
  if (isRecord(v)) {
    for (const [k, x] of Object.entries(v)) {
      if (typeof x === "number" && Number.isFinite(x) && x > 0) out[k] = x;
    }
  }
  return out;
};

/** A stored break as the customer saw it. */
const sentPrice = (b: {
  readonly quantity: number;
  readonly unitPrice: number;
  readonly total: number;
}) => ({
  quantity: b.quantity,
  unitPrice: b.unitPrice,
  total: b.total,
});

/**
 * The prices as the customer's copy gives them: the quote's second ones when it gives only those
 * (a partition quoted the other way), else its own.
 */
const pricesSent = <
  B extends { readonly quantity: number; readonly unitPrice: number; readonly total: number },
>(
  breaks: ReadonlyArray<B>,
  quote: { readonly copyPrices: QuoteCopyPrices; readonly results: unknown },
): ReadonlyArray<B> => {
  const other = quote.copyPrices === "other" ? storedOtherPrice(quote.results) : null;
  return other === null ? breaks : breaks.map((b) => (otherWayBreak(other, b) as B | null) ?? b);
};

/**
 * The breaks that go to the customer: all but those left off the quote (its
 * `hiddenQuantities`, the Send ticks on the quote's prices).
 */
const breaksSent = <B extends { readonly quantity: number }>(
  breaks: ReadonlyArray<B>,
  hiddenQuantities: ReadonlyArray<number>,
): ReadonlyArray<B> => {
  const hidden = new Set(hiddenQuantities.map((q) => Math.round(q * 100)));
  return breaks.filter((b) => !hidden.has(Math.round(b.quantity * 100)));
};

/** The board and print a request asked for, from its intake; null when it said neither. */
const askedOf = (intake: unknown) => {
  const text = (key: string) =>
    isRecord(intake) && typeof intake[key] === "string" ? intake[key].trim() : "";
  const asked = { board: text("board"), print: text("print") };
  return asked.board === "" && asked.print === "" ? null : asked;
};

/** Why the margin of the prices a quote sends can't be worked out; null when it can. */
const missingCostOf = (
  row: { readonly results: unknown; readonly hiddenQuantities: ReadonlyArray<number> },
  breaks: ReadonlyArray<{ readonly quantity: number }>,
) =>
  missingCostReason(
    row.results,
    breaksSent(breaks, row.hiddenQuantities).map((b) => b.quantity),
  );

/**
 * The quantities whose typed price a new set of breaks does not give to the cent it stood at. A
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
const typedMovedMessage = (quantities: ReadonlyArray<number>) =>
  `The price typed at ${quantities.map(intText).join(", ")} would change, so the quote stays as it is`;

const topTotalOf = (breaks: ReadonlyArray<{ readonly total: number }>) =>
  breaks.reduce((m, b) => Math.max(m, b.total), 0);

/** What a non-approver's save is compared on: inputs, manual prices, and the prices quoted. */
const priceSignature = (
  inputs: unknown,
  overrides: Record<string, number>,
  breaks: ReadonlyArray<{ readonly quantity: number; readonly unitPrice: number }>,
  rates: QuoteRates | null,
) =>
  stable({
    inputs,
    overrides: typedPrices(overrides),
    prices: breaks.map((b) => [b.quantity, b.unitPrice]),
    // The selling divisor moves the customer's US$ price without moving a CA$ one.
    ...(rates === null ? {} : { rates }),
  });

/** The size, print and quantities somebody asked to be quoted, filled in on the new quote. */
export interface AskedFor {
  readonly intake: QuoteIntake;
  readonly quantities: ReadonlyArray<number>;
}

/** A quote's saved exchange rates, as stored (null on a quote from before quotes kept them). */
export interface SavedRates {
  readonly fxUSDCAD: number | null;
  readonly usdSell: number | null;
  /** Whose quote it is, for the board supplier preferred for them. */
  readonly customerCode?: string | null;
}

/** The rates a quote saved (`price` saves both), or null when it saved none (it follows Setup's). */
const savedRatesOf = (q: SavedRates): QuoteRates | null =>
  q.fxUSDCAD === null || q.usdSell === null ? null : { fxUSDCAD: q.fxUSDCAD, usdSell: q.usdSell };

/**
 * Allowed status moves. A won quote waits for conversion, and may still turn out not to be won;
 * once converted it stays won. One marked lost or won by mistake goes back to where it was.
 */
const transitions: Record<QuoteStatus, ReadonlyArray<QuoteStatus>> = {
  draft: ["sent", "won", "lost"],
  sent: ["won", "lost", "draft"],
  lost: ["draft", "sent"],
  won: ["sent", "lost", "draft"],
};

type QuoteEventAction =
  | "created"
  | "submitted"
  | "withdrawn"
  | "approved"
  | "changes"
  | "rejected"
  | "approval_taken_back"
  | "edited_after_approval"
  | "sent"
  | "won"
  | "lost"
  | "reopened"
  | "converted"
  | "duplicated"
  | "requoted"
  | "ai_reviewed"
  | "sheet_size"
  | "type_changed"
  | "tooling_paid"
  | "tooling_billed_again";

/** A quote read from an old quote letter (docs/quote-import.md), for `QuoteRepo.importOld`. */
export interface OldQuoteInput {
  /** The number its letter gave it, which it keeps, and so does the item it becomes. */
  readonly itemNo: string;
  readonly customerCode: string;
  readonly title: string;
  /** What the customer calls it. */
  readonly yourRef: string;
  /** Its letter's date (YYYY-MM-DD); null when none was read, for today. */
  readonly quoteDate: string | null;
  readonly customerNotes: string;
  readonly aiConversion: AiConversionInput;
  /** When it was read; now when not given. */
  readonly convertedAt?: Date;
  readonly shape: OldQuoteShape;
}

/** A quote filled in from an item (`ItemRebuilds.start`), for `QuoteRepo.createRebuild`. */
export interface ItemRebuildDraft {
  readonly itemNo: string;
  readonly specId: number;
  readonly versionId: number;
  /** The item version as shown (CPP1001.1). */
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

/** Why a quote left approval with no answer: the settings or its total changed. */
const NOT_NEEDED = "It no longer needs approval";

const DECISIONS = {
  approved: "Approved",
  changes: "Sent back for changes",
  rejected: "Rejected",
} as const;

/** "Approved by ZZ Mike: good margin". */
const answerText = (
  what: string,
  by: { readonly name: string; readonly email: string },
  note: string,
) => `${what} by ${by.name || by.email}${note ? `: ${note}` : ""}`;

/** A quote locked for a write, with its stored breaks and the rules of the day. */
export interface LockedQuote {
  readonly row: QuoteRow;
  readonly breaks: ReadonlyArray<BreakRow>;
  readonly rules: ApprovalRules;
  readonly needsApproval: boolean;
  /** The approver's answer to each price; empty unless it was approved price by price. */
  readonly priceApprovals: ReadonlyArray<PriceApprovalRow>;
}

/** The quantities an approver did not approve the price of: not to be sent, won or converted. */
export const refusedQuantities = (
  locked: Pick<LockedQuote, "priceApprovals">,
): ReadonlyArray<number> => locked.priceApprovals.filter((a) => !a.approved).map((a) => a.quantity);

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
    /** One page of the quotes list, with no cap. The caller checks who may sort by what. */
    readonly page: (
      input: PageQuotesInput,
    ) => Effect.Effect<ListPageOf<QuoteSummary>, never, CurrentUser>;
    /**
     * Quotes not yet made into items, each size within a tolerance of the one given, closest
     * first. A quote a requote replaced is left out.
     */
    readonly searchBySize: (query: {
      readonly length16ths: number;
      readonly width16ths: number;
      readonly depth16ths: number;
      readonly tolerance16ths?: number;
      readonly customerCode?: string;
      readonly limit?: number;
      readonly offset?: number;
    }) => Effect.Effect<ReadonlyArray<QuoteSizeMatch>>;
    /** The customers, their reps and the authors of every quote on file, for the list's filters. */
    readonly filterOptions: () => Effect.Effect<QuoteFilterOptions>;
    /** Pipeline and lost-by-reason totals for every quote the filter matches. */
    readonly summarize: (
      filter: QuoteFilter,
    ) => Effect.Effect<QuoteListSummary, never, CurrentUser>;
    /** The signed-in user's open quote follow-ups due today or earlier. */
    readonly followUps: () => Effect.Effect<QuoteFollowUps, never, CurrentUser>;
    readonly get: (quoteNo: number) => Effect.Effect<Quote, NotFound, CurrentUser>;
    /** Sets or clears the win rating of a draft or sent quote (and its open follow-up). */
    readonly rate: (
      quoteNo: number,
      winRatingPct: number | null,
    ) => Effect.Effect<Quote, NotFound | InvalidState, CurrentUser>;
    /** `asked` is what a customer's own request says, for a quote started from one. */
    readonly create: (
      input: CreateQuoteInput,
      asked?: AskedFor,
    ) => Effect.Effect<Quote, NotFound | UnknownReference | ValidationFailed, CurrentUser>;
    /** Starts a draft that rebuilds an item, at the item number's next version. */
    readonly createRebuild: (input: ItemRebuildDraft) => Effect.Effect<Quote, never, CurrentUser>;
    /**
     * Adds a quote read from an old letter, under the letter's own number, unchecked. The
     * caller has made sure nothing has the number and gives the engine's `context`, read once
     * for a run of many; it runs inside the caller's transaction.
     */
    readonly importOld: (
      input: OldQuoteInput,
      ctx: QuotingContext,
    ) => Effect.Effect<{ readonly id: number; readonly quoteNo: number }, never, CurrentUser>;
    readonly save: (
      input: SaveQuoteInput,
    ) => Effect.Effect<
      Quote,
      NotFound | InvalidState | UnknownReference | ValidationFailed,
      CurrentUser
    >;
    /** What `changeType` would do to each quote on file, in the order asked. */
    readonly previewTypeChange: (
      quoteNos: ReadonlyArray<number>,
      to?: QuoteMoveType,
    ) => Effect.Effect<ReadonlyArray<QuoteTypeChange>, never, CurrentUser>;
    /** Moves a draft Custom quote to another type; its typed prices stay to the cent. */
    readonly changeType: (
      quoteNo: number,
      to: QuoteMoveType,
    ) => Effect.Effect<
      Quote,
      NotFound | InvalidState | UnknownReference | ValidationFailed,
      CurrentUser
    >;
    /**
     * A copy of a quote, priced afresh. It takes Setup's exchange rates unless `keepRates`
     * keeps the quote's.
     */
    readonly duplicate: (
      quoteNo: number,
      customerCode: string | null | undefined,
      keepRates?: boolean,
      /** The quote request the copy answers. */
      requestNo?: number,
    ) => Effect.Effect<Quote, NotFound | UnknownReference | ValidationFailed, CurrentUser>;
    readonly remove: (quoteNo: number) => Effect.Effect<void, NotFound | InvalidState, CurrentUser>;
    /** Logs a send (and marks a draft sent): how, who to, a note and the prices as sent. */
    readonly send: (input: {
      readonly quoteNo: number;
      readonly method?: QuoteSendMethod;
      readonly recipients: ReadonlyArray<string>;
      readonly note?: string;
    }) => Effect.Effect<Quote, NotFound | InvalidState | ValidationFailed, CurrentUser>;
    /**
     * Emails the quote from orders@ and, once it has gone out, logs the send as `send` does.
     * Every attempt is kept; when it did not go out nothing else is saved.
     */
    readonly email: (input: {
      readonly quoteNo: number;
      readonly recipients: ReadonlyArray<string>;
      readonly subject: string;
      readonly body: string;
      readonly note?: string;
      /** The customer's copy PDF, attached as "Quote <number>.pdf". */
      readonly pdf?: Uint8Array;
    }) => Effect.Effect<
      { readonly quote: Quote; readonly emailId: number },
      NotFound | InvalidState | ValidationFailed,
      CurrentUser
    >;
    /**
     * A new version of a sent, won or lost quote under its own number. It takes Setup's
     * exchange rates unless `keepRates` keeps the quote's.
     */
    readonly requote: (input: {
      readonly quoteNo: number;
      readonly reason: RequoteReason;
      readonly detail?: string;
      readonly prices: RequotePrices;
      readonly keepRates?: boolean;
    }) => Effect.Effect<Quote, NotFound | InvalidState | ValidationFailed, CurrentUser>;
    /** Marking a draft sent logs a send too, as `send` does, with nobody named. */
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
      prices?: ReadonlyArray<QuotePriceDecision>,
      acceptNoCost?: boolean,
    ) => Effect.Effect<Quote, NotFound | InvalidState | ValidationFailed, CurrentUser>;
    /** An approver puts an approved quote back to waiting for approval. */
    readonly takeBackApproval: (
      quoteNo: number,
      note: string | undefined,
    ) => Effect.Effect<Quote, NotFound | InvalidState, CurrentUser>;
    /**
     * Takes every submitted quote that today's rules no longer send to an approver out of
     * approval, and tells its people: the approval settings changed under it.
     */
    readonly releaseUnneeded: () => Effect.Effect<void, never, CurrentUser>;
    /** Marks a quote converted by AI as checked; kept in its history. */
    readonly markAiReviewed: (
      quoteNo: number,
    ) => Effect.Effect<Quote, NotFound | InvalidState, CurrentUser>;

    // For ConvertQuote: run inside the caller's transaction.
    /** Reads and locks a quote with its breaks and today's approval rules. */
    readonly lock: (quoteNo: number) => Effect.Effect<LockedQuote, NotFound, CurrentUser>;
    /** Records a conversion: won (if not already), the spec and order, and the events. */
    readonly recordConverted: (
      row: QuoteRow,
      result: {
        readonly specId: number;
        readonly versionNo: number;
        /** The item version it became, as shown (CPP1001.1). */
        readonly item: string;
        readonly orderNo: number | null;
      },
    ) => Effect.Effect<void, never, CurrentUser>;
    /**
     * The engine's context for today's setup; given a quote, at the quote's own exchange rates
     * (Setup's for a quote saved before quotes kept them).
     */
    readonly context: (quote?: SavedRates) => Effect.Effect<QuotingContext>;
  }
>()("rl-one/quoting/QuoteRepo") {
  static readonly layer = Layer.effect(
    QuoteRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const sequences = yield* Sequences;
      const references = yield* References;
      const engines = yield* QuoteEngines;
      const itemNumbers = yield* ItemNumbers;
      const setup = yield* QuotingSetupRepo;
      const notices = yield* TaskNotices;
      const approvals = yield* ApprovalNotices;
      const requestNotices = yield* QuoteRequestNotices;

      const transaction = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        sql.withTransaction(effect).pipe(Effect.catchTag("SqlError", Effect.die));

      const select = sql.literal(QUOTE_SELECT);
      const summarySelect = sql.literal(QUOTE_SUMMARY_SELECT);
      const from = sql.literal(QUOTE_FROM);
      const rowFrom = sql.literal(QUOTE_ROW_FROM);

      const rulesNow = readApprovalRules(sql);
      const TOP_TOTAL = topTotalSql(sql);
      const needsApprovalSql = (rules: ApprovalRules) => needsApprovalUnder(sql, rules);

      // -- Reading ----------------------------------------------------------------------

      const breaksOf = (ids: ReadonlyArray<number>) =>
        ids.length === 0
          ? Effect.succeed([] as ReadonlyArray<BreakRow>)
          : sql`
              SELECT quote_id AS "quoteId", seq, quantity::float8 AS quantity,
                     unit_cost::float8 AS "unitCost", calc_unit_price::float8 AS "calcUnitPrice",
                     unit_price::float8 AS "unitPrice", price_override AS "priceOverride",
                     total::float8 AS total, margin_pct::float8 AS "marginPct",
                     labour_hours::float8 AS "labourHours",
                     delivered_unit_price::float8 AS "deliveredUnitPrice"
              FROM quote_breaks WHERE ${sql.in("quote_id", ids)}
              ORDER BY quote_id, seq
            `.pipe(Effect.flatMap(decodeBreaks), Effect.orDie);

      const summaryFields = (
        row: QuoteSummaryRow,
        breaks: ReadonlyArray<BreakRow>,
        rules: ApprovalRules,
        /** The quantities whose margin is not known; every one when only the quote says so. */
        unknown: ReadonlyArray<number> | "all" = "all",
      ) => {
        const topTotal = topTotalOf(breaks);
        const margin = (b: Pick<BreakRow, "quantity" | "marginPct">) =>
          row.costMissing && (unknown === "all" || unknown.some((q) => sameQuantity(q, b.quantity)))
            ? null
            : b.marginPct;
        return {
          quoteNo: row.quoteNo,
          reference: row.reference,
          quoteType: row.quoteType,
          customerCode: row.customerCode,
          customerName: row.customerName,
          repCode: row.repCode,
          title: row.title,
          yourRef: row.yourRef,
          description: row.description,
          quoteDate: row.quoteDate,
          validUntil: row.validUntil,
          status: row.status,
          approvalStatus: row.approvalStatus,
          needsApproval: needsApproval(rules, { ...row, ...worthOf(breaks) }),
          rebuildsItem: row.rebuildsItem,
          breaks: breaks.map(({ quoteId, ...b }) => ({ ...b, marginPct: margin(b) })),
          topTotal,
          minMarginPct:
            breaks.length === 0 || row.costMissing
              ? null
              : Math.min(...breaks.map((b) => b.marginPct)),
          costMissing: row.costMissing,
          specNo: row.specNo,
          salesOrderNo: row.salesOrderNo,
          createdAt: row.createdAt,
          createdBy: row.createdBy,
          createdByName: row.createdByName,
          updatedAt: row.updatedAt,
          versionNo: Math.max(1, row.versionNo),
          versionCount: Math.max(1, row.versionCount),
          replacedBy: row.replacedBy,
          winRatingPct: row.winRatingPct,
          lostReasonCode: row.lostReasonCode,
          lostReason: row.lostReason,
          aiUnreviewed: row.aiUnreviewed,
        };
      };

      const findRow = Effect.fn("QuoteRepo.findRow")(function* (quoteNo: number, lock = false) {
        const [row] = yield* sql`
          SELECT ${select} FROM ${rowFrom} WHERE q.quote_no = ${quoteNo}
          ${lock ? sql`FOR UPDATE OF q` : sql``}
        `.pipe(Effect.flatMap(decodeQuoteRows), Effect.orDie);
        if (!row) return yield* new NotFound({ entity: "Quote", key: String(quoteNo) });
        return row;
      });

      /**
       * `row`, with the tooling an order pays for not billed, and the rest billed. It is decided
       * whenever the quote is locked to be saved, sent or converted, not when it was started: a
       * requote begun before the original was ordered must not bill the same die again, and one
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

      /**
       * The customer's price increases since `quoteDate` (rl-erp's `incForQuote`), up to
       * today. Null when there is none (or no customer).
       */
      const increaseSince = (customerCode: string | null, quoteDate: string) =>
        customerCode === null
          ? Effect.succeed(null)
          : customerIncreasesSince(sql, customerCode, quoteDate);

      /**
       * The quote with its breaks, events, versions, sends, next follow-up and today's approval
       * rules, in one statement. Once sent, or read in from an old letter, a second reads its
       * customer's price increases.
       */
      const get = Effect.fn("QuoteRepo.get")(function* (quoteNo: number) {
        const user = yield* CurrentUser;
        const [found] = yield* sql`
          SELECT ${select}, ${sql.literal(SETTINGS_VALUE)} AS "settingsValue",
                 ${sql.literal(APPROVER_ABLE)} AS "approverAble",
                 ${sql.literal(BREAKS_JSON)} AS breaks,
                 ${sql.literal(
                   jsonRows(
                     `SELECT e.id, e.action, e.note, e.created_at AS "createdAt",
                             e.created_by AS "createdBy",
                             said_by(u.name, e.via_ai) AS "createdByName"
                      FROM quote_events e LEFT JOIN auth_user u ON u.id = e.created_by
                      WHERE e.quote_id = q.id`,
                     "x.id",
                   ),
                 )} AS events,
                 ${sql.literal(VERSIONS_JSON)} AS versions,
                 ${sql.literal(SENDS_JSON)} AS sends,
                 ${sql.literal(EMAILS_JSON)} AS emails,
                 ${sql.literal(NEXT_FOLLOW_UP_JSON)} AS "nextFollowUp",
                 ${sql.literal(PRICE_APPROVALS_JSON)} AS "priceApprovals",
                 ${sql.literal(QUOTE_SET_JSON)} AS "set",
                 ${sql.literal(priceHistoryJson("q.id"))} AS "priceHistory"
          FROM ${rowFrom} WHERE q.quote_no = ${quoteNo}
        `.pipe(Effect.orDie);
        if (!found) return yield* new NotFound({ entity: "Quote", key: String(quoteNo) });
        const [stored] = yield* decodeQuoteRows([found]).pipe(Effect.orDie);
        // What an order pays for now shows before anyone saves the quote (`lock`).
        const settled = yield* toolingSettledNow(sql, stored!);
        const row = settled === null ? stored : withSettled(stored!, settled);
        const rules = yield* rulesFrom(found);
        const breaks = yield* decodeJsonBreaks(found.breaks);
        const events = yield* decodeJsonEvents(found.events);
        const versions = yield* decodeJsonVersions(found.versions);
        const sends = yield* decodeJsonSends(found.sends);
        const emails = yield* decodeJsonEmails(found.emails);
        const [followUp] = yield* decodeJsonFollowUps(found.nextFollowUp);
        const priceApprovals = yield* decodeJsonPriceApprovals(found.priceApprovals);
        const summary = summaryFields(
          row!,
          breaks,
          rules,
          unpricedColumns(row!.results).map((c) => c.qty),
        );
        const priceHistory = yield* decodeJsonPriceHistory(found.priceHistory);
        // A draft is priced at today's costs, except an old quote read in from its letter: it
        // holds the letter's prices, so its customer's increases since still count.
        const priceIncreaseSince =
          row!.status === "draft" && row!.aiSourceFile === null
            ? null
            : yield* increaseSince(row!.customerCode, row!.quoteDate);
        return yield* decodeQuote({
          ...summary,
          breaks: summary.breaks.map((b) => ({
            ...b,
            atMinimum: savedAtMinimum(row!.results, row!.priceOverrides, b),
          })),
          // An imported quote nobody has taken on has no one to name.
          author:
            row!.createdBy === null || row!.createdBy === IMPORT_USER.id
              ? null
              : {
                  name: row!.createdByName ?? "",
                  email: row!.createdByEmail ?? "",
                  repCode: row!.authorRepCode,
                  phone: row!.authorPhone,
                },
          costMissingWhy: missingCostOf(row!, breaks),
          approvedWithoutCost: row!.approvedWithoutCost,
          asked: askedOf(row!.askedIntake),
          customerCurrency: row!.customerCurrency,
          contactId: row!.contactId,
          validDays: row!.validDays,
          lostNote: row!.lostNote,
          sentAt: row!.sentAt,
          inputs: row!.inputs,
          results: row!.results,
          priceOverrides: overridesOf(row!.priceOverrides),
          fxUSDCAD: row!.fxUSDCAD,
          usdSell: row!.usdSell,
          customerNotes: row!.customerNotes,
          internalNotes: row!.internalNotes,
          notesDoc: Array.isArray(row!.notesDoc) ? row!.notesDoc : [],
          tooling: toolingOf(row!),
          copy: copyOf(row!),
          ownTerms: row!.ownTerms,
          sentTerms: row!.status === "draft" ? null : row!.sentTerms,
          ordering: orderingOf(row!),
          set: found.set ?? null,
          events,
          rebuild: rebuildOf(row!),
          requoteOf: row!.requoteOf,
          versions: versions.map(
            ({ id, hiddenQuantities, copyPrices, results, breaks: priced, ...v }) => ({
              ...v,
              prices: pricesSent(breaksSent(priced, hiddenQuantities), {
                copyPrices,
                results,
              }).map(sentPrice),
            }),
          ),
          sends,
          emails,
          priceIncreaseSince,
          followUp: followUp
            ? {
                taskId: followUp.taskId,
                assignedTo: followUp.assignedTo,
                dueOn: followUp.dueOn,
              }
            : null,
          quoteRequestNo: row!.quoteRequestNo,
          priceApprovals: row!.approvalStatus === "approved" ? priceApprovals : [],
          canTakeBackApproval:
            row!.approvalStatus === "approved" &&
            needsApproval(rules, {
              ...row!,
              ...worthOf(breaks),
              approvalStatus: "submitted",
            }) &&
            actsAsApprover(rules, user),
          canApprove: summary.needsApproval && actsAsApprover(rules, user),
          pricedBy: row!.pricedBy,
          updatedBy: row!.updatedBy,
          aiConversion: aiConversionOf(row!),
          priceHistory,
          lastPriced: yield* lastPricedOf(sql, priceHistory, row!.customerCode),
        }).pipe(Effect.orDie);
      });

      /**
       * Whether the die a quote names, its notes or, for staff who see contacts, the person it
       * is for match `pattern`. Each type keeps its die in one of three places in its inputs.
       */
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

      /**
       * Quotes of any of these types, and the Custom quotes whose own style is one of them: a tray
       * quoted as Custom is still found under trays until somebody moves it.
       */
      const ofTypes = (types: ReadonlyArray<QuoteTypeId> | undefined) => {
        if (!types?.length) return sql`true`;
        const styles = types.flatMap(customStylesOf);
        return styles.length === 0
          ? sql`q.quote_type IN ${sql.in(types)}`
          : sql`(q.quote_type IN ${sql.in(types)}
                 OR (q.quote_type = 'custom' AND q.inputs ->> 'style' IN ${sql.in(styles)}))`;
      };

      /**
       * The filter's conditions on `QUOTE_FROM`, and the exact-number match for ordering. With
       * today's approval `rules`, the filters that turn on them are conditions too; without,
       * the caller checks each row.
       */
      const filterWhere = (filter: QuoteFilter, user: StaffUser, rules?: ApprovalRules) => {
        const search = filter.search?.trim();
        // A quote number as typed: CPP1001.1, CPP1001, or 1001 (the letters are optional).
        const number = search ? /^([A-Za-z]{2,5})?0*(\d{1,9})(\.\d{1,3})?$/.exec(search) : null;
        const exact = !number
          ? sql`false`
          : number[1]
            ? sql`upper(q.reference) = ${search!.toUpperCase()}`
            : sql`(q.reference ~ ${`^[A-Z]*0*${number[2]}${(number[3] ?? "").replace(".", "\\.")}$`})`;
        const where = sql.and([
          sql`true`,
          filter.status === undefined ? sql`true` : sql`q.status = ${filter.status}`,
          filter.approvalStatus === undefined
            ? sql`true`
            : sql`q.approval_status = ${filter.approvalStatus}`,
          filter.customerCode === undefined
            ? sql`true`
            : sql`q.customer_code = ${filter.customerCode}`,
          ofTypes(filter.quoteType === undefined ? undefined : [filter.quoteType]),
          filter.mine
            ? sql`(q.created_by = ${user.id}
                   OR EXISTS (SELECT 1 FROM quotes f
                              JOIN quote_requests qr ON qr.id = f.quote_request_id
                              WHERE qr.created_by = ${user.id}
                                AND coalesce(f.family_id, f.id) = coalesce(q.family_id, q.id)))`
            : sql`true`,
          filter.awaitingMyApproval
            ? sql`q.approval_status = 'submitted' AND q.status IN ('draft', 'sent')`
            : sql`true`,
          filter.from === undefined ? sql`true` : sql`q.quote_date >= ${filter.from}::date`,
          filter.to === undefined ? sql`true` : sql`q.quote_date <= ${filter.to}::date`,
          filter.wonFrom === undefined && filter.wonTo === undefined
            ? sql`true`
            : wonBetween(sql, filter.wonFrom, filter.wonTo),
          filter.expired
            ? sql`q.status IN ('draft', 'sent')
                  AND q.quote_date + q.valid_days < ${businessDate()}::date`
            : sql`true`,
          filter.lostReasonCode === undefined
            ? sql`true`
            : sql`q.status = 'lost' AND q.lost_reason_code = ${filter.lostReasonCode}`,
          filter.specNo === undefined
            ? sql`true`
            : sql`q.spec_id = (SELECT id FROM specs WHERE item_no = ${filter.specNo})`,
          filter.aiUnreviewed === undefined
            ? sql`true`
            : filter.aiUnreviewed
              ? sql.literal(aiUnreviewedSql("q"))
              : sql`NOT ${sql.literal(aiUnreviewedSql("q"))}`,
          filter.readyToSend
            ? sql`q.status = 'draft' AND q.approval_status IN ('none', 'approved')
                  AND NOT ${sql.literal(aiUnreviewedSql("q"))}`
            : sql`true`,
          // Under today's rules: still waiting on an approver, and approved or not needing it.
          rules && filter.awaitingMyApproval ? needsApprovalSql(rules) : sql`true`,
          filter.awaitingConversion ? sql.literal(AWAITS_CONVERSION) : sql`true`,
          rules && filter.readyToSend
            ? sql`(NOT ${needsApprovalSql(rules)} AND ${TOP_TOTAL} > 0)`
            : sql`true`,
          !search
            ? sql`true`
            : sql`(${exact}
                   OR q.reference ILIKE ${`${search.replace(/[\\%_]/g, "\\$&")}%`}
                   OR ${containsSized(sql, "q.title", search)}
                   OR ${containsSized(sql, "q.description", search)}
                   OR ${isSizeTyped(sql, "q", search)}
                   OR q.your_ref ILIKE ${containsPattern(search)}
                   OR ${writtenOn(containsPattern(search), seesContacts(user))}
                   OR ${customerMatches(sql, "q.customer_code", containsPattern(search))})`,
        ]);
        return { where, number, exact };
      };

      /** Quotes with their breaks and today's approval rules, in one statement. */
      const list = Effect.fn("QuoteRepo.list")(function* (filter: QuoteFilter) {
        const user = yield* CurrentUser;
        const { where, number, exact } = filterWhere(filter, user);
        const order = sql`${number ? sql`${exact} DESC,` : sql``} q.id DESC`;
        const [found] = yield* sql`
          SELECT ${sql.literal(SETTINGS_VALUE)} AS "settingsValue",
                 ${sql.literal(APPROVER_ABLE)} AS "approverAble",
                 coalesce((SELECT json_agg(x ORDER BY x.ord) FROM (
                   SELECT ${summarySelect}, ${sql.literal(BREAKS_JSON)} AS breaks,
                          row_number() OVER (ORDER BY ${order}) AS ord
                   FROM ${from} WHERE ${where}
                   ORDER BY ${order} LIMIT ${QUOTE_LIST_LIMIT}
                 ) x), '[]'::json) AS rows
        `.pipe(Effect.orDie);
        const rules = yield* rulesFrom(found!);
        if (filter.awaitingMyApproval && !actsAsApprover(rules, user)) return [];
        const rows = yield* decodeJsonListRows(found!.rows);
        const out: Array<QuoteSummary> = [];
        for (const row of rows) {
          const fields = summaryFields(row, row.breaks, rules);
          // Still waiting on an approver: approval must apply under today's rules.
          if (filter.awaitingMyApproval && !fields.needsApproval) continue;
          // Ready to send: priced, and approved or not needing approval.
          if (filter.readyToSend && (fields.needsApproval || fields.topTotal <= 0)) continue;
          out.push(yield* decodeSummary(fields).pipe(Effect.orDie));
        }
        return out;
      });

      const searchBySize = Effect.fn("QuoteRepo.searchBySize")(function* (query: {
        readonly length16ths: number;
        readonly width16ths: number;
        readonly depth16ths: number;
        readonly tolerance16ths?: number;
        readonly customerCode?: string;
        readonly limit?: number;
        readonly offset?: number;
      }) {
        const paging = pageOf(query);
        const tolerance = query.tolerance16ths ?? SPEC_SIZE_TOLERANCE_16THS;
        // Each size within the tolerance, as a range on the column so the index can serve it.
        const near = (column: string, size: number) =>
          sql`${sql.literal(column)} BETWEEN ${size}::int - ${tolerance}::int
                                       AND ${size}::int + ${tolerance}::int`;
        const where = sql.and([
          near("q.length_16ths", query.length16ths),
          near("q.width_16ths", query.width16ths),
          near("q.depth_16ths", query.depth16ths),
          // Once it is an item, the items' search finds it.
          sql`q.spec_id IS NULL`,
          sql`NOT ${sql.literal(replacedSql("q"))}`,
          query.customerCode === undefined
            ? sql`true`
            : sql`q.customer_code = ${query.customerCode}`,
        ]);
        return yield* sql`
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
          WHERE ${where}
          ORDER BY "difference16ths", q.id DESC
          LIMIT ${paging.limit} OFFSET ${paging.offset}
        `.pipe(Effect.flatMap(decodeSizeMatches), Effect.orDie);
      });

      const page = Effect.fn("QuoteRepo.page")(function* (input: PageQuotesInput) {
        const user = yield* CurrentUser;
        const { statuses, approvals, quoteTypes, customerCodes, repCodes, authors, sort } = input;
        // Today's approval rules first, when which quotes are listed or their order turns on them.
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
          ? sql`(${needsApprovalSql(rules)} AND q.rebuild_spec_version_id IS NULL)`
          : sql`false`;
        const keys = sort ? quoteSortKeys[sort.by] : number ? exactFirst : newestFirst;
        const paging = keysetPage(sql, keys, {
          after: input.after,
          limit: input.limit,
          flip: sort?.desc ?? false,
        });
        const oneOf = (column: string, values: ReadonlyArray<string> | undefined) =>
          values?.length ? sql`${sql.literal(column)} IN ${sql.in(values)}` : sql`true`;
        const source = sql`${from}
          ${sort && MIN_BREAK_SORTS.has(sort.by) ? sql.literal(MIN_BREAK_JOIN) : sql``}
          CROSS JOIN LATERAL (SELECT ${exact} AS exact, ${needs} AS needs) ask`;
        // Which quotes first, reading only what they are searched and sorted by; then those few
        // quotes in full, so a long list costs little more than a short one.
        const [found] = yield* sql`
          WITH listed AS MATERIALIZED (
            SELECT q.id FROM ${source}
            WHERE ${sql.and([
              where,
              oneOf("q.status", statuses),
              ofTypes(quoteTypes),
              oneOf("coalesce(q.customer_code, '')", customerCodes),
              oneOf("coalesce(c.rep_code, '')", repCodes),
              oneOf("coalesce(q.created_by, '')", authors),
              approvals?.length
                ? sql`CASE WHEN q.approval_status = 'none' AND ${needs} THEN 'needs'
                      ELSE q.approval_status END IN ${sql.in(approvals)}`
                : sql`true`,
              paging.where ?? sql`true`,
            ])}
            ORDER BY ${paging.orderBy} LIMIT ${paging.limit}
          )
          SELECT ${sql.literal(SETTINGS_VALUE)} AS "settingsValue",
                 ${sql.literal(APPROVER_ABLE)} AS "approverAble",
                 coalesce((SELECT json_agg(x ORDER BY x.ord) FROM (
                   SELECT ${summarySelect}, ${sql.literal(BREAKS_JSON)} AS breaks,
                          ask.exact, ask.needs, row_number() OVER (ORDER BY ${paging.orderBy}) AS ord
                   FROM ${source} WHERE q.id IN (SELECT id FROM listed)
                 ) x), '[]'::json) AS rows
        `.pipe(Effect.orDie);
        const today = yield* rulesFrom(found!);
        const { rows, next } = paging.page(yield* decodeJsonPageRows(found!.rows));
        const out: Array<QuoteSummary> = [];
        for (const row of rows) {
          out.push(yield* decodeSummary(summaryFields(row, row.breaks, today)).pipe(Effect.orDie));
        }
        return { rows: out, next };
      });

      const filterOptions = Effect.fn("QuoteRepo.filterOptions")(function* () {
        const [row] = yield* sql`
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
        `.pipe(Effect.orDie);
        return yield* decodeFilterOptions(row).pipe(Effect.orDie);
      });

      const summarize = Effect.fn("QuoteRepo.summarize")(function* (filter: QuoteFilter) {
        const user = yield* CurrentUser;
        // Counting the quotes waiting for this user's approval needs today's rules.
        const rules =
          user.can("quotes.approve") || filter.awaitingMyApproval || filter.readyToSend
            ? yield* rulesNow
            : undefined;
        const approver = rules !== undefined && actsAsApprover(rules, user);
        const { where: matches } = filterWhere(filter, user, rules);
        const where = filter.awaitingMyApproval && !approver ? sql`false` : matches;
        const awaiting = approver
          ? sql`(q.approval_status = 'submitted' AND ${needsApprovalSql(rules)})`
          : sql`false`;
        // The pipeline: sent quotes not replaced by a requote, each worth its largest break.
        // The status counts take every quote; a quote expires after its valid-until date.
        const rows = yield* sql`
          WITH m AS (
            SELECT q.status, q.win_rating_pct AS rating, q.lost_reason_code AS code,
                   lr.description AS "codeDescription",
                   coalesce((SELECT max(qb.total) FROM quote_breaks qb WHERE qb.quote_id = q.id),
                            0)::float8 AS top,
                   ${sql.literal(replacedSql("q"))} AS replaced,
                   ${sql.literal(AWAITS_CONVERSION)} AS convert,
                   q.quote_date + q.valid_days < ${businessDate()}::date AS expired,
                   ${awaiting} AS awaiting, ${sql.literal(aiUnreviewedSql("q"))} AS ai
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
        `.pipe(Effect.flatMap(decodeSummaryRows), Effect.orDie);
        const byStatus = (status: QuoteStatus) =>
          rows.find((r) => r.kind === "status" && r.code === status);
        const open = rows.find((r) => r.kind === "open");
        const lost = rows
          .filter((r) => r.kind === "lost")
          .sort((a, b) => b.count - a.count || a.description.localeCompare(b.description));
        // What AI read and nobody has checked is not yet a draft anyone is working on: it is
        // counted apart, as the list's tabs show it.
        const drafts = byStatus("draft");
        return new QuoteListSummary({
          draftCount: (drafts?.count ?? 0) - (drafts?.ai ?? 0),
          sentCount: byStatus("sent")?.count ?? 0,
          sentValue: byStatus("sent")?.value ?? 0,
          expiredCount: byStatus("sent")?.expired ?? 0,
          wonCount: byStatus("won")?.count ?? 0,
          toConvertCount: byStatus("won")?.toConvert ?? 0,
          openCount: open?.count ?? 0,
          openValue: open?.value ?? 0,
          weightedValue: open?.weighted ?? 0,
          unratedCount: open?.unrated ?? 0,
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

      // -- Follow-ups (go-live questionnaire S4; docs/quoting.md, "CRM") -------------------

      /**
       * Raises the follow-up CRM tasks for a quote just sent, assigned to the member of staff
       * who is the customer's rep (else the quote's author, else the sender): the first due
       * `followUpDays` working days on, the second `secondFollowUpDays` (either 0 raises none). Open follow-ups on any version of the quote move to this one
       * instead, so a resend or a requote never adds more.
       */
      const raiseFollowUp = Effect.fn("QuoteRepo.raiseFollowUp")(function* (row: QuoteRow) {
        const settings = yield* setup.settings();
        const rounds = (
          [
            [1, settings.followUpDays],
            [2, settings.secondFollowUpDays],
          ] as const
        ).filter(([, days]) => days > 0);
        if (rounds.length === 0 || row.customerCode === null) return;
        const open = yield* sql`
          SELECT t.id AS "taskId", t.quote_id AS "quoteId", t.assigned_to AS "assignedTo",
                 t.due_on::text AS "dueOn"
          FROM crm_tasks t JOIN quotes f ON f.id = t.quote_id
          WHERE t.completed_at IS NULL
            AND coalesce(f.family_id, f.id) = ${row.familyId ?? row.id}
        `.pipe(Effect.flatMap(decodeFollowUps), Effect.orDie);
        if (open.length > 0) {
          const moving = open.filter((t) => t.quoteId !== row.id).map((t) => t.taskId);
          if (moving.length > 0) {
            yield* sql`
              UPDATE crm_tasks SET quote_id = ${row.id} WHERE ${sql.in("id", moving)}
            `.pipe(Effect.orDie);
          }
          return;
        }
        // The task type marked Initial default task (Setup › Codes), else the settings' one.
        const [flagged] = yield* sql`
          SELECT code FROM reference_codes
          WHERE kind = 'crm_task_type' AND active AND attributes @> '{"defaultTask": true}'
          ORDER BY sort_order, code LIMIT 1
        `.pipe(Effect.flatMap(decodeCodeRows), Effect.orDie);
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
        const assignedTo =
          rep ?? (isStaffEmail(author) ? author : isStaffEmail(sender) ? sender : null);
        const about = `quote ${row.reference}${row.title ? `: ${row.title}` : ""}`;
        const raised: Array<number> = [];
        for (const [round, days] of rounds) {
          const notes = round === 1 ? `Follow up ${about}` : `Second follow-up on ${about}`;
          const ids = yield* sql`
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
          `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
          raised.push(...ids.map((r) => r.id));
        }
        // A quote sent for someone else's account tells them of the first follow-up; the second is
        // reminded when it falls due.
        yield* notices.assigned(raised.slice(0, 1));
      });

      /**
       * The user's open quote follow-ups due by today, most recently sent first. A task whose
       * quote is no longer out (won, lost) closed with it, so every one here is still sent.
       */
      const followUps = Effect.fn("QuoteRepo.followUps")(function* () {
        const user = yield* CurrentUser;
        const dueTasks = sql`
          SELECT t.id AS "taskId", coalesce(t.quote_follow_up, 1) AS round,
                 t.due_on::text AS "dueOn", q.quote_no AS "quoteNo", q.reference, q.title,
                 q.customer_code AS "customerCode", c.name AS "customerName",
                 q.sent_at AS "sentAt", q.win_rating_pct AS "winRatingPct"
          FROM crm_tasks t
          JOIN quotes q ON q.id = t.quote_id
          LEFT JOIN customers c ON c.code = q.customer_code
          WHERE t.completed_at IS NULL
            AND lower(t.assigned_to) = ${user.email.trim().toLowerCase()}
            AND t.due_on <= ${businessDate()}::date
          ORDER BY q.sent_at DESC NULLS LAST, t.id DESC
          LIMIT 200
        `.pipe(Effect.flatMap(decodeFollowUpsDue), Effect.orDie);
        const [settings, due] = yield* Effect.all([setup.settings(), dueTasks], {
          concurrency: "unbounded",
        });
        return new QuoteFollowUps({
          firstDays: settings.followUpDays,
          secondDays: settings.secondFollowUpDays,
          due,
        });
      });

      /** Completes the open follow-ups of the given quotes, with a note saying why. */
      const closeFollowUps = (quoteIds: ReadonlyArray<number>, note: string) =>
        sql`
          UPDATE crm_tasks SET completed_at = now(), completion_note = ${note}
          WHERE completed_at IS NULL AND ${sql.in("quote_id", quoteIds)}
        `.pipe(Effect.orDie);

      /** Every version of a quote's family. */
      const familyIds = (row: QuoteRow) =>
        sql`SELECT id FROM quotes WHERE coalesce(family_id, id) = ${row.familyId ?? row.id}`.pipe(
          Effect.flatMap(decodeIds),
          Effect.map((rows) => rows.map((r) => r.id)),
          Effect.orDie,
        );

      /** Winning any version ends the chase for the whole family. */
      const closeOnWin = (row: QuoteRow) =>
        Effect.flatMap(familyIds(row), (ids) => closeFollowUps(ids, `Quote ${row.reference} won`));

      const rate = Effect.fn("QuoteRepo.rate")(function* (
        quoteNo: number,
        winRatingPct: number | null,
      ) {
        yield* transaction(
          Effect.gen(function* () {
            const row = yield* findRow(quoteNo, true);
            if (row.status !== "draft" && row.status !== "sent") {
              return yield* new InvalidState({
                entity: "Quote",
                key: row.reference,
                message: `The quote is ${row.status}; only a draft or sent quote is rated`,
              });
            }
            yield* touch(row.id, { win_rating_pct: winRatingPct });
            yield* sql`
              UPDATE crm_tasks SET rating_pct = ${winRatingPct}
              WHERE quote_id = ${row.id} AND completed_at IS NULL
            `.pipe(Effect.orDie);
          }),
        );
        return yield* get(quoteNo);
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

      /** The customer's contact when they have just the one: nobody else can be meant. */
      const onlyContactOf = (customerCode: string | null) =>
        customerCode === null
          ? Effect.succeed(null)
          : sql<{ readonly id: number }>`
              SELECT id FROM contacts WHERE customer_code = ${customerCode} LIMIT 2
            `.pipe(
              Effect.map((rows) => (rows.length === 1 ? rows[0]!.id : null)),
              Effect.orDie,
            );

      const contactBelongs = (contactId: number, customerCode: string | null) =>
        customerCode === null
          ? Effect.succeed(false)
          : sql`SELECT 1 FROM contacts WHERE id = ${contactId} AND customer_code = ${customerCode}`.pipe(
              Effect.map((rows) => rows.length > 0),
              Effect.orDie,
            );

      const addressBelongs = (addressId: number, customerCode: string | null) =>
        customerCode === null
          ? Effect.succeed(false)
          : sql`
              SELECT 1 FROM delivery_addresses
              WHERE id = ${addressId} AND customer_code = ${customerCode}
            `.pipe(
              Effect.map((rows) => rows.length > 0),
              Effect.orDie,
            );

      /** Runs the engine and stores the inputs, results, description and breaks. */
      const price = Effect.fn("QuoteRepo.price")(function* (
        quoteId: number,
        quoteType: QuoteTypeId,
        rawInputs: unknown,
        typed: Record<string, number>,
        setupCtx: QuotingContext,
        /** The quote's own exchange rates; null follows Setup's (a quote from before). */
        rates: QuoteRates | null,
        /** Whose quote it is: board may come from a supplier preferred for them alone. */
        customerCode: string | null,
        /** The quote as last saved: what its typed prices were typed against. */
        last: Parameters<typeof withWorkedPrices>[2] = null,
      ) {
        const ctx = withQuoteRates(forCustomer(setupCtx, customerCode), rates);
        const run = engines.run(quoteType, rawInputs, ctx);
        const breaks = priceBreaks(run.result, typed);
        const tooMuch = tooMuchOnQuote(breaks, run.result.oneTime);
        if (tooMuch !== null) return yield* new ValidationFailed({ message: tooMuch });
        const overrides = withWorkedPrices(typed, breaks, last);
        const description = [run.description.title, run.description.boardLabel]
          .filter((s): s is string => !!s)
          .join(" · ");
        const size = sizeColumns(run.description.dims);
        yield* sql`
          UPDATE quotes
          SET inputs = ${JSON.stringify(run.inputs)}::jsonb,
              results = ${JSON.stringify(run.result)}::jsonb,
              price_overrides = ${JSON.stringify(overrides)}::jsonb,
              fx_usdcad = ${rates?.fxUSDCAD ?? null},
              usd_sell = ${rates?.usdSell ?? null},
              description = ${description},
              length_16ths = ${size.length},
              width_16ths = ${size.width},
              depth_16ths = ${size.depth}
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
          delivered_unit_price: b.deliveredUnitPrice,
        }));
        if (Arr.isReadonlyArrayNonEmpty(rows)) {
          yield* sql`INSERT INTO quote_breaks ${sql.insert(rows)}`.pipe(Effect.orDie);
        }
        return { inputs: run.inputs, result: run.result as CalcResult, breaks };
      });

      /**
       * The number a quote takes (shared/ItemNumbers.ts): the customer's next item number, or
       * for a requote the next decimal of the quote it replaces. A quote with no customer
       * shows XXX and its key until it has one.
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
        /** New die or plates to make. */
        readonly tooling?: QuoteTooling;
        /** The customer's copy fields to start with. */
        readonly copy?: QuoteCopyPatch;
        /** The quote this one replaces: its next version, for the same customer. */
        readonly requoteOf?: QuoteRow;
        /** Read from an old file by AI. */
        readonly aiConversion?: AiConversionInput;
        /** A copy of this quote: a conversion nobody has checked comes too, still unchecked. */
        readonly copyOf?: QuoteRow;
        /** The number an old quote already has, in place of the customer's next one. */
        readonly itemNo?: string;
        /** The quote request it answers. */
        readonly requestNo?: number | null;
        /** Terms typed for this quote alone. */
        readonly ownTerms?: string | null;
        readonly ordering?: ItemOrdering;
        /** The item version it rebuilds, whose number it takes the next version of. */
        readonly rebuild?: { readonly itemNo: string; readonly versionId: number };
        readonly rebuildNotes?: ReadonlyArray<string>;
      }) {
        const user = yield* CurrentUser;
        // The quote's key, past any number a quote from before item numbers holds.
        let quoteNo = yield* sequences.next("quote");
        while (
          (yield* sql`SELECT 1 FROM quotes WHERE quote_no = ${quoteNo}`.pipe(Effect.orDie)).length >
          0
        ) {
          quoteNo = yield* sequences.next("quote");
        }
        const [row] = yield* sql`
          INSERT INTO quotes ${sql.insert({
            quote_no: quoteNo,
            ...(fields.rebuild !== undefined
              ? {
                  item_no: fields.rebuild.itemNo,
                  item_version: yield* itemNumbers.nextVersion(fields.rebuild.itemNo),
                  quote_code: null,
                  rebuild_spec_version_id: fields.rebuild.versionId,
                  rebuild_notes: [...(fields.rebuildNotes ?? [])],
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
            ...(fields.tooling === undefined ? {} : toolingColumns(fields.tooling)),
            ...(fields.copy === undefined ? {} : copyColumns(fields.copy)),
            ...aiInsertColumns(fields.aiConversion),
            ...(fields.copyOf === undefined ? {} : uncheckedAiOf(fields.copyOf)),
            quote_request_id: fields.requestNo ?? fields.requoteOf?.quoteRequestNo ?? null,
            own_terms: fields.ownTerms ?? null,
            ...(fields.ordering === undefined ? {} : orderingColumns(fields.ordering)),
            created_by: user.id,
            updated_by: user.id,
          })}
          RETURNING id
        `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
        return { id: row!.id, quoteNo };
      });

      /**
       * Every file of quote `from` on quote `to`, its next version or its copy, sharing the
       * stored content: an item takes the files of the version it is made from
       * (docs/attachments.md, "A quote's files on its next version").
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

      const quoteKey = (row: QuoteRow) => row.reference;

      /**
       * Refuses `doing` on a quote converted by AI that nobody has checked: it goes nowhere
       * (approval, the customer, an item) until someone has compared it with its file.
       */
      const refuseUnchecked = (row: QuoteRow, doing: string) =>
        row.aiSourceFile !== null && row.aiReviewedAt === null
          ? Effect.fail(
              new InvalidState({
                entity: "Quote",
                key: quoteKey(row),
                message: `The quote was converted by AI and nobody has checked it; check it against its file and mark it checked before it is ${doing}`,
              }),
            )
          : Effect.void;

      /**
       * Refuses to quote a break whose board has no price (`CalcColumn.unpriced`): its cost
       * leaves the board out. Only the breaks the customer's copy shows count.
       */
      const refuseUnpriced = (locked: LockedQuote, doing: string) => {
        const shown = breaksSent(locked.breaks, locked.row.hiddenQuantities).map((b) => b.quantity);
        const message = unpricedBoardMessage(locked.row.results, shown);
        // An approver who said yes to the missing cost lets it go.
        return message === null || locked.row.approvedWithoutCost
          ? Effect.void
          : Effect.fail(
              new InvalidState({
                entity: "Quote",
                key: quoteKey(locked.row),
                message: `${message} The quote cannot be ${doing} until then${
                  approvalOn(locked.rules)
                    ? ", unless you submit it for approval and an approver accepts it without that cost"
                    : ""
                }.`,
              }),
            );
      };

      /** Refuses to send a quote with no size: "0 × 9 × 13" is no box. */
      const refuseUnsized = (row: QuoteRow) => {
        const missing = missingQuoteSize(row.quoteType as QuoteTypeId, row.inputs);
        return missing === null
          ? Effect.void
          : Effect.fail(
              new InvalidState({
                entity: "Quote",
                key: quoteKey(row),
                message: `${missing}. Enter it and save the quote before it is sent.`,
              }),
            );
      };

      /** Refuses to send a price an approver did not approve; it is off the quote until ticked. */
      const refuseRefusedPrices = (locked: LockedQuote, doing: string) => {
        const refused = breaksSent(locked.breaks, locked.row.hiddenQuantities).filter((b) =>
          refusedQuantities(locked).some((q) => sameQuantity(q, b.quantity)),
        );
        return refused.length === 0
          ? Effect.void
          : Effect.fail(
              new InvalidState({
                entity: "Quote",
                key: quoteKey(locked.row),
                message: `The price at ${refused.map((b) => intText(b.quantity)).join(", ")} was not approved: ${locked.row.status === "draft" ? "untick it" : "requote without it"}, or have it approved, before the quote is ${doing}`,
              }),
            );
      };

      const lock = Effect.fn("QuoteRepo.lock")(function* (quoteNo: number) {
        const row = yield* settleTooling(yield* findRow(quoteNo, true));
        const [breaks, rules, [approvalRow]] = yield* Effect.all(
          [
            breaksOf([row.id]),
            rulesNow,
            sql`
              SELECT ${sql.literal(PRICE_APPROVALS_JSON)} AS rows FROM quotes q WHERE q.id = ${row.id}
            `.pipe(Effect.orDie),
          ],
          { concurrency: "unbounded" },
        );
        return {
          row,
          breaks,
          rules,
          priceApprovals:
            row.approvalStatus === "approved"
              ? yield* decodeJsonPriceApprovals(approvalRow!.rows)
              : [],
          needsApproval: needsApproval(rules, { ...row, ...worthOf(breaks) }),
        } satisfies LockedQuote;
      });

      /** Refuses a change by anyone but an approver while the quote waits for approval. */
      const refuseWhileSubmitted = (
        locked: LockedQuote,
        user: Parameters<typeof actsAsApprover>[1],
        doing: string,
      ) =>
        locked.row.approvalStatus === "submitted" &&
        locked.needsApproval &&
        !actsAsApprover(locked.rules, user)
          ? Effect.fail(
              new InvalidState({
                entity: "Quote",
                key: quoteKey(locked.row),
                message: `The quote is waiting for approval; only an approver can ${doing} it now`,
              }),
            )
          : Effect.void;

      /**
       * An old quote the import made belongs to nobody, until someone changes, checks or submits
       * it: from then on it is theirs, as if they had started it (whose prices approval goes by,
       * their Mine list, its follow-ups). Its "created" event still says where it came from.
       */
      const claim = Effect.fn("QuoteRepo.claim")(function* (locked: LockedQuote) {
        const user = yield* CurrentUser;
        const { row } = locked;
        if (row.createdBy !== IMPORT_USER.id || user.id === IMPORT_USER.id) return locked;
        yield* sql`UPDATE quotes SET created_by = ${user.id} WHERE id = ${row.id}`.pipe(
          Effect.orDie,
        );
        const mine: QuoteRow = {
          ...row,
          createdBy: user.id,
          createdByName: user.name,
          createdByEmail: user.email,
          ...(row.pricedBy === IMPORT_USER.id
            ? { pricedBy: user.id, pricedByEmail: user.email }
            : {}),
        };
        return {
          ...locked,
          row: mine,
          needsApproval: needsApproval(locked.rules, {
            ...mine,
            ...worthOf(locked.breaks),
          }),
        } satisfies LockedQuote;
      });

      /** The multi-part quote it is in; null on its own. */
      const setOf = (quoteId: number) =>
        sql<{ setId: number }>`
          SELECT set_id AS "setId" FROM quote_set_parts WHERE quote_id = ${quoteId}
        `.pipe(
          Effect.map((rows) => rows[0]?.setId ?? null),
          Effect.orDie,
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

      /** Keeps the terms the quote is going out with, for its reprints (`Quote.sentTerms`). */
      const keepTerms = Effect.fn("QuoteRepo.keepTerms")(function* (row: QuoteRow) {
        const terms = yield* termsToSend(sql, yield* setup.settings(), row.ownTerms);
        yield* sql`
          UPDATE quotes SET sent_terms = ${JSON.stringify(terms)}::jsonb WHERE id = ${row.id}
        `.pipe(Effect.orDie);
      });

      const clearPriceApprovals = (quoteId: number) =>
        sql`DELETE FROM quote_price_approvals WHERE quote_id = ${quoteId}`.pipe(Effect.orDie);

      /** Who submitted the quote for approval last. */
      const submitterOf = (quoteId: number) =>
        sql<{ createdBy: string | null }>`
          SELECT created_by AS "createdBy" FROM quote_events
          WHERE quote_id = ${quoteId} AND action = 'submitted' ORDER BY id DESC LIMIT 1
        `.pipe(
          Effect.map((rows) => rows[0]?.createdBy ?? null),
          Effect.orDie,
        );

      /** Tells the quote's author, whoever priced it and whoever submitted it what became of it. */
      const tellOwners = (row: QuoteRow, what: string) =>
        Effect.gen(function* () {
          const submitter = yield* submitterOf(row.id);
          const asker = yield* askerOf(row.id);
          yield* approvals.answered(
            row,
            [row.createdBy, row.pricedBy, submitter, asker?.askedBy ?? null],
            what,
          );
        });

      /** The request a quote, or a version before it, answers, and whoever logged it. */
      const askerOf = (quoteId: number) =>
        sql<{ readonly requestNo: number; readonly askedBy: string | null }>`
          SELECT qr.id AS "requestNo", qr.created_by AS "askedBy"
          FROM quotes q
          JOIN quotes f ON coalesce(f.family_id, f.id) = coalesce(q.family_id, q.id)
          JOIN quote_requests qr ON qr.id = f.quote_request_id
          WHERE q.id = ${quoteId} ORDER BY f.quote_no DESC LIMIT 1
        `.pipe(
          Effect.map((rows) => rows[0]),
          Effect.orDie,
        );

      /**
       * Tells whoever logged the request that the quote has prices, once: they answer the
       * customer, and may not have made the quote.
       */
      const tellPriced = Effect.fnUntraced(function* (row: QuoteRow, what: string) {
        const asked = yield* askerOf(row.id);
        if (asked === undefined) return;
        const told = yield* sql`
          UPDATE quotes SET asker_told_at = now()
          WHERE id = ${row.id} AND asker_told_at IS NULL RETURNING id
        `.pipe(Effect.orDie);
        if (told.length > 0) yield* approvals.priced(row, asked.askedBy, what);
      });

      const context = Effect.fn("QuoteRepo.context")(function* (quote?: SavedRates) {
        const { ctx } = yield* setup.context();
        return quote === undefined
          ? ctx
          : withQuoteRates(forCustomer(ctx, quote.customerCode ?? null), savedRatesOf(quote));
      });

      // -- Writing ----------------------------------------------------------------------

      const create = Effect.fn("QuoteRepo.create")(function* (
        input: CreateQuoteInput,
        asked?: AskedFor,
      ) {
        const quoteNo = yield* transaction(
          Effect.gen(function* () {
            const request =
              input.requestNo === undefined
                ? null
                : yield* requestForQuote(input.requestNo).pipe(
                    Effect.provideService(SqlClient.SqlClient, sql),
                  );
            const customerCode =
              input.customerCode === undefined
                ? (request?.customerCode ?? null)
                : input.customerCode;
            const asking =
              input.contactId === undefined
                ? // Its contact is its own customer's, not another's picked here.
                  customerCode === request?.customerCode
                  ? (request?.contactId ?? null)
                  : null
                : input.contactId;
            yield* checkParty(customerCode, asking);
            // An old quote read from its letter names who it was for; nobody is added to it.
            const contactId =
              asking ??
              (input.aiConversion === undefined ? yield* onlyContactOf(customerCode) : null);
            const intake = request?.intake ?? asked?.intake;
            const { ctx } = yield* setup.context();
            const created = yield* insertQuote({
              quoteType: input.quoteType,
              customerCode,
              contactId,
              title: input.title ?? request?.title ?? "",
              validDays: ctx.settings.defaultValidDays,
              ...(request === null
                ? {}
                : {
                    internalNotes: request.internalNotes,
                    requestNo: input.requestNo,
                    ordering: request.ordering,
                  }),
              copy: {
                ...(input.yourRef === undefined ? {} : { yourRef: input.yourRef }),
                // A quote read from an old file keeps what was offered: no charge it never named.
                ...(input.aiConversion === undefined
                  ? {
                      palletPrice: defaultPalletPrice(ctx.settings.palletPrices),
                      palletSize: defaultPalletSize(ctx.settings.palletPrices),
                    }
                  : { palletPrice: null }),
              },
              ...(input.aiConversion === undefined ? {} : { aiConversion: input.aiConversion }),
            });
            const classification = yield* classificationOf(customerCode);
            const raw =
              input.inputs === undefined
                ? (() => {
                    try {
                      const defaults = engines.engine(input.quoteType).defaults(ctx);
                      return withStartingMargin(
                        intake === undefined
                          ? defaults
                          : withIntake(
                              defaults,
                              intake,
                              asked?.quantities,
                              `${input.title ?? request?.title ?? ""} ${request?.internalNotes ?? ""}`,
                            ),
                        startingMarginFor(
                          ctx.settings.startingMargins,
                          classification,
                          input.quoteType,
                        ),
                      );
                    } catch {
                      return undefined;
                    }
                  })()
                : input.inputs;
            yield* price(
              created.id,
              input.quoteType,
              raw,
              {},
              ctx,
              setupRates(ctx.settings),
              customerCode,
            );
            if (input.requestNo !== undefined) {
              yield* requestNotices.started(input.requestNo);
              // What was sent with the request comes too: drawings, samples, their email.
              yield* sql
                .unsafe(copyFilesSql("quote_id", "int", "a.quote_request_id = $3::int"), [
                  created.id,
                  null,
                  input.requestNo,
                ])
                .pipe(Effect.orDie);
            }
            yield* event(created.id, "created");
            return created.quoteNo;
          }),
        );
        return yield* get(quoteNo).pipe(Effect.orDie);
      });

      const createRebuild = Effect.fn("QuoteRepo.createRebuild")(function* (
        input: ItemRebuildDraft,
      ) {
        const quoteNo = yield* transaction(
          Effect.gen(function* () {
            const { ctx } = yield* setup.context();
            const { inputs } = yield* paidToolingOf(sql, input.inputs, {
              familyId: null,
              specId: input.specId,
            });
            const created = yield* insertQuote({
              quoteType: input.quoteType,
              customerCode: input.customerCode,
              contactId: input.contactId,
              title: input.title,
              validDays: ctx.settings.defaultValidDays,
              copy: input.copy,
              ordering: input.ordering,
              rebuild: { itemNo: input.itemNo, versionId: input.versionId },
              rebuildNotes: input.notes,
            });
            yield* price(
              created.id,
              input.quoteType,
              input.newlyPriced
                ? withStartingMargin(
                    inputs,
                    startingMarginFor(
                      ctx.settings.startingMargins,
                      yield* classificationOf(input.customerCode),
                      input.quoteType,
                    ),
                  )
                : inputs,
              {},
              ctx,
              setupRates(ctx.settings),
              input.customerCode,
            ).pipe(Effect.orDie);
            yield* event(created.id, "created", `To rebuild item ${input.item}`);
            return created.quoteNo;
          }),
        );
        return yield* get(quoteNo).pipe(Effect.orDie);
      });

      const importOld = Effect.fn("QuoteRepo.importOld")(function* (
        input: OldQuoteInput,
        ctx: QuotingContext,
      ) {
        const { shape } = input;
        const created = yield* insertQuote({
          quoteType: shape.quoteType,
          customerCode: input.customerCode,
          contactId: null,
          itemNo: input.itemNo,
          title: input.title,
          validDays: ctx.settings.defaultValidDays,
          customerNotes: input.customerNotes,
          internalNotes: shape.internalNotes,
          // It keeps what was offered: no pallet charge its letter never named.
          copy: { yourRef: input.yourRef, priceUnit: shape.priceUnit, palletPrice: null },
          aiConversion: input.aiConversion,
        });
        yield* sql`
          UPDATE quotes
          SET quote_date = coalesce(${input.quoteDate}::date, quote_date),
              ai_converted_at = coalesce(${input.convertedAt ?? null}::timestamptz, ai_converted_at)
          WHERE id = ${created.id}
        `.pipe(Effect.orDie);
        yield* price(
          created.id,
          shape.quoteType,
          shape.inputs,
          shape.priceOverrides,
          ctx,
          setupRates(ctx.settings),
          input.customerCode,
        ).pipe(Effect.orDie);
        yield* event(created.id, "created", `Read from ${input.aiConversion.sourceFile}`);
        return created;
      });

      /** A Custom quote as another type: `to`, or where its style says when none is given. */
      const moveOf = (row: QuoteRow, to: QuoteMoveType | undefined, setupCtx: QuotingContext) => {
        const ctx = withQuoteRates(forCustomer(setupCtx, row.customerCode), savedRatesOf(row));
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

      /** Why a quote's type cannot change; null when it can. */
      const typeKept = (row: QuoteRow): string | null =>
        row.quoteType !== "custom"
          ? `Only a Custom quote is moved to another type; this one is ${engines.engine(row.quoteType as QuoteTypeId).title}`
          : row.status !== "draft"
            ? `The quote is ${row.status} and kept as sent; requote it to change it`
            : null;

      const previewTypeChange = Effect.fn("QuoteRepo.previewTypeChange")(function* (
        quoteNos: ReadonlyArray<number>,
        to?: QuoteMoveType,
      ) {
        const user = yield* CurrentUser;
        const rows = yield* sql`
          SELECT ${select} FROM ${rowFrom} WHERE q.quote_no IN ${sql.in(quoteNos)}
        `.pipe(Effect.flatMap(decodeQuoteRows), Effect.orDie);
        if (rows.length === 0) return [];
        const allBreaks = yield* breaksOf(rows.map((r) => r.id));
        const rules = yield* rulesNow;
        const { ctx: setupCtx } = yield* setup.context();
        const byNo = new Map(rows.map((r) => [r.quoteNo, r]));
        return yield* Effect.forEach(
          [...new Set(quoteNos)].flatMap((no) => byNo.get(no) ?? []),
          (row) =>
            Effect.gen(function* () {
              const base = {
                quoteNo: row.quoteNo,
                reference: row.reference,
                title: row.title || row.description,
                quoteType: row.quoteType as QuoteTypeId,
              };
              const nothing = { lost: [], check: [], breaks: [], clearsApproval: false };
              const breaks = allBreaks.filter((b) => b.quoteId === row.id);
              const locked: LockedQuote = {
                row,
                breaks,
                rules,
                needsApproval: needsApproval(rules, { ...row, ...worthOf(breaks) }),
                priceApprovals: [],
              };
              const waiting = yield* Effect.match(refuseWhileSubmitted(locked, user, "change"), {
                onFailure: (e: InvalidState) => e.message,
                onSuccess: () => null,
              });
              const kept = typeKept(row) ?? waiting;
              if (row.quoteType !== "custom") {
                return new QuoteTypeChange({
                  ...base,
                  ...nothing,
                  style: "",
                  to: to ?? null,
                  blocked: kept,
                });
              }
              const { ctx, style, target, move } = moveOf(row, to, setupCtx);
              if (target === null || move === null) {
                return new QuoteTypeChange({
                  ...base,
                  ...nothing,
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
                ...base,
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
                // As `save` decides it, for a change to what is priced.
                clearsApproval:
                  row.approvalStatus === "approved" &&
                  !actsAsApprover(rules, user) &&
                  !isApprover(
                    rules,
                    isApprover(rules, user.email) ? row.pricedByEmail : user.email,
                  ),
              });
            }),
        );
      });

      const save = Effect.fn("QuoteRepo.save")(function* (
        input: SaveQuoteInput,
        /** Move the quote to this type as well (`changeType`), its inputs mapped to it. */
        to?: QuoteMoveType,
      ) {
        yield* transaction(
          Effect.gen(function* () {
            const user = yield* CurrentUser;
            const locked = yield* claim(yield* lock(input.quoteNo));
            const { row } = locked;
            if (
              input.seenUpdatedAt !== undefined &&
              input.seenUpdatedAt.getTime() !== row.updatedAt.getTime()
            ) {
              return yield* new InvalidState({
                entity: "Quote",
                key: quoteKey(row),
                message:
                  "Someone else saved this quote while you had it open, so nothing was saved. Your changes are still here: load theirs, then save again",
              });
            }
            // A quote that went out is kept as sent (rl-erp round 26): only the internal notes
            // and the requirements page change; anything else is a requote.
            if (row.status !== "draft") {
              const keptAsSent = [
                input.customerCode,
                input.contactId,
                input.title,
                input.quoteDate,
                input.validDays,
                input.customerNotes,
                input.inputs,
                input.priceOverrides,
                input.fxUSDCAD,
                input.usdSell,
                input.copy,
                input.ownTerms,
                input.ordering,
              ].some((v) => v !== undefined);
              if (keptAsSent || to !== undefined) {
                return yield* new InvalidState({
                  entity: "Quote",
                  key: quoteKey(row),
                  message: `The quote is ${row.status} and kept as sent; requote it to change it`,
                });
              }
              const notes: Record<string, unknown> = {};
              if (input.internalNotes !== undefined) notes.internal_notes = input.internalNotes;
              if (input.tooling !== undefined) Object.assign(notes, toolingColumns(input.tooling));
              if (input.notesDoc !== undefined) notes.notes_doc = JSON.stringify(input.notesDoc);
              yield* touch(row.id, notes);
              return;
            }
            yield* refuseWhileSubmitted(locked, user, "change");
            const kept = to === undefined ? null : typeKept(row);
            if (kept !== null) {
              return yield* new InvalidState({
                entity: "Quote",
                key: quoteKey(row),
                message: kept,
              });
            }
            if (input.quoteType !== undefined && input.quoteType !== row.quoteType) {
              return yield* new InvalidState({
                entity: "Quote",
                key: quoteKey(row),
                message: `The quote was moved to ${engines.engine(row.quoteType as QuoteTypeId).title} since you opened it; reload the page`,
              });
            }

            const customerCode =
              input.customerCode === undefined ? row.customerCode : input.customerCode;
            if (customerCode !== row.customerCode && row.rebuildSpecNo !== null) {
              return yield* new ValidationFailed({
                message: `The quote rebuilds item ${row.rebuildSpecNo}, so it stays with the item's customer. Copy it to quote another customer`,
              });
            }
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
            if (contactId === null && customerCode !== row.customerCode) {
              contactId = yield* onlyContactOf(customerCode);
            }
            if (customerCode !== row.customerCode && (yield* setOf(row.id)) !== null) {
              return yield* new ValidationFailed({
                message:
                  "The quote is a part of a multi-part quote: take it out before giving it to another customer",
              });
            }

            // A typed price of $0 would give the goods away (the editor refuses it too).
            const zero = Object.entries(input.priceOverrides ?? {}).find(([, v]) => !(v > 0));
            if (zero !== undefined) {
              return yield* new ValidationFailed({
                message: `A typed price must be more than $0 (the ${zero[0]} break): clear it to use the calculated price`,
              });
            }
            const { ctx } = yield* setup.context();
            const overrides =
              input.priceOverrides === undefined
                ? overridesOf(row.priceOverrides)
                : overridesOf(input.priceOverrides);
            // A rate typed on the quote is its own from then on; a quote from before quotes
            // kept their rates keeps following Setup's until one is typed.
            const rates: QuoteRates | null =
              input.fxUSDCAD === undefined && input.usdSell === undefined
                ? savedRatesOf(row)
                : {
                    ...ratesOfQuote(row, ctx.settings),
                    ...(input.fxUSDCAD === undefined ? {} : { fxUSDCAD: input.fxUSDCAD }),
                    ...(input.usdSell === undefined ? {} : { usdSell: input.usdSell }),
                  };
            const move = to === undefined ? null : moveOf(row, to, ctx).move;
            // The screen may not have heard yet of an order that paid for the die; and a move to
            // another type keeps which orders were counted.
            const counted = row.inputs as Pick<
              BaseInputs,
              "toolingPaidOn" | "toolingPaidFrom" | "toolingBilledAgain"
            > | null;
            const given =
              move === null
                ? input.inputs
                : {
                    ...(move.inputs as object),
                    ...(counted?.toolingPaidOn === undefined
                      ? {}
                      : { toolingPaidOn: counted.toolingPaidOn }),
                    ...(counted?.toolingPaidFrom === undefined
                      ? {}
                      : { toolingPaidFrom: counted.toolingPaidFrom }),
                    ...(counted?.toolingBilledAgain === undefined
                      ? {}
                      : { toolingBilledAgain: counted.toolingBilledAgain }),
                  };
            const paid =
              given === undefined || customerCode !== row.customerCode
                ? { inputs: given ?? row.inputs, die: false, plates: false }
                : yield* paidToolingOf(sql, given, itemOfQuote(row));
            const { inputs } = paid;
            // A save that touches nothing the price goes by leaves the prices as they are: costs
            // may have moved since, and a note must not reprice the quote unsaid. A new quote date
            // is today's prices, as the notice on an expired quote says.
            const reprice =
              to !== undefined ||
              input.inputs !== undefined ||
              input.priceOverrides !== undefined ||
              input.fxUSDCAD !== undefined ||
              input.usdSell !== undefined ||
              (input.quoteDate !== undefined && input.quoteDate !== row.quoteDate) ||
              customerCode !== row.customerCode ||
              locked.breaks.length === 0;
            const priced = !reprice
              ? { inputs: row.inputs, breaks: locked.breaks }
              : yield* price(
                  row.id,
                  to ?? (row.quoteType as QuoteTypeId),
                  customerCode === row.customerCode
                    ? inputs
                    : // Another customer's order did not pay for their die.
                      withToolingUnpaid(inputs),
                  overrides,
                  ctx,
                  rates,
                  customerCode,
                  { overrides: overridesOf(row.priceOverrides), breaks: locked.breaks },
                );
            if (to !== undefined) {
              const moved = typedPricesMoved(locked.breaks, priced.breaks);
              if (moved.length > 0) {
                return yield* new InvalidState({
                  entity: "Quote",
                  key: quoteKey(row),
                  message: typedMovedMessage(moved),
                });
              }
            }

            const patch: Record<string, unknown> = {
              customer_code: customerCode,
              contact_id: contactId,
              // Another customer's number: the quote takes the next one of its new customer.
              ...(customerCode === row.customerCode ? {} : yield* numberFor(customerCode)),
            };
            if (to !== undefined) {
              patch.quote_type = to;
              const lost = move?.lost ?? [];
              yield* event(
                row.id,
                "type_changed",
                `From Custom to ${engines.engine(to).title}${lost.length > 0 ? TYPE_CHANGE_LOST + lost.join("; ") : ""}`,
              );
            }
            if (input.title !== undefined) patch.title = input.title;
            if (input.quoteDate !== undefined) patch.quote_date = input.quoteDate;
            if (input.validDays !== undefined) patch.valid_days = input.validDays;
            if (input.customerNotes !== undefined) patch.customer_notes = input.customerNotes;
            if (input.internalNotes !== undefined) patch.internal_notes = input.internalNotes;
            if (input.notesDoc !== undefined) patch.notes_doc = JSON.stringify(input.notesDoc);
            if (input.tooling !== undefined) {
              const { newDie, newPlates, plateColours } = input.tooling;
              Object.assign(
                patch,
                toolingColumns({
                  newDie: newDie && !paid.die,
                  newPlates: newPlates && !paid.plates,
                  plateColours,
                }),
              );
            }
            if (row.customerCode !== null && customerCode !== row.customerCode) {
              // The old customer's reference, buyer and terms; the save may bring the new one's.
              Object.assign(patch, { your_ref: "", copy_attention: "", own_terms: null });
            }
            if (input.copy !== undefined) Object.assign(patch, copyColumns(input.copy));
            if (input.ownTerms !== undefined) patch.own_terms = input.ownTerms;
            if (input.ordering !== undefined) {
              Object.assign(patch, orderingColumns(input.ordering));
            }
            // Ship to is one of the customer's delivery addresses; a new customer drops the
            // old customer's.
            const shipTo =
              input.copy?.shipToAddressId === undefined
                ? row.shipToAddressId
                : input.copy.shipToAddressId;
            if (shipTo !== null && !(yield* addressBelongs(shipTo, customerCode))) {
              if (input.copy?.shipToAddressId !== undefined) {
                return yield* new ValidationFailed({
                  message: "Ship to must be one of the customer's delivery addresses",
                });
              }
              patch.ship_to_address_id = null;
            }

            // A non-approver's change to customer, inputs or any price makes the prices theirs, and
            // clears an approval already given. An approver's leaves whose they are, so a quote
            // that needed approval still gets it from an approver.
            const changed =
              customerCode !== row.customerCode ||
              priceSignature(
                row.inputs,
                overridesOf(row.priceOverrides),
                locked.breaks,
                savedRatesOf(row),
              ) !== priceSignature(priced.inputs, overrides, priced.breaks, rates) ||
              // What a pallet is charged at is a price the customer is quoted too.
              ("pallet_price" in patch && patch.pallet_price !== row.palletPrice);
            // Only prices changed, each still at its approved price or at or above the minimum an
            // approver gave it: the approval stands.
            const hidden =
              (patch.copy_hidden_quantities as ReadonlyArray<string> | undefined)?.map(Number) ??
              row.hiddenQuantities;
            const withinApproval =
              changed &&
              customerCode === row.customerCode &&
              !("pallet_price" in patch && patch.pallet_price !== row.palletPrice) &&
              stable(row.inputs) === stable(priced.inputs) &&
              stable(savedRatesOf(row)) === stable(rates) &&
              pricesStayApproved(
                locked.priceApprovals,
                priced.breaks,
                (quantity) => !hidden.some((q) => sameQuantity(q, quantity)),
              );
            const reprices =
              changed &&
              !isApprover(locked.rules, user.email) &&
              !actsAsApprover(locked.rules, user);
            if (reprices) patch.priced_by = user.id;
            if (
              row.approvalStatus === "approved" &&
              changed &&
              !withinApproval &&
              !actsAsApprover(locked.rules, user) &&
              !isApprover(locked.rules, reprices ? user.email : row.pricedByEmail)
            ) {
              patch.approval_status = "none";
              yield* event(row.id, "edited_after_approval", "Changed after approval");
              yield* clearPriceApprovals(row.id);
            }
            // An approver's change can take it under the auto-approve limit, or its margins over the
            // minimum, while it waits.
            if (
              row.approvalStatus === "submitted" &&
              !needsApproval(locked.rules, {
                ...row,
                pricedByEmail: reprices ? user.email : row.pricedByEmail,
                ...worthOf(priced.breaks),
                costMissing:
                  unpricedColumns("result" in priced ? priced.result : row.results).length > 0,
              })
            ) {
              patch.approval_status = "none";
              yield* event(row.id, "withdrawn", NOT_NEEDED);
            }
            // A blank size set by hand (the score editor's Change sheet size) is in History.
            const sheetSize =
              input.inputs === undefined ? null : blankOverrideChange(row.inputs, input.inputs);
            if (sheetSize !== null) yield* event(row.id, "sheet_size", sheetSize);
            yield* touch(row.id, patch);
            if (row.approvalStatus === "submitted" && patch.approval_status === "none") {
              yield* tellOwners(row, NOT_NEEDED);
            }
            if (row.status === "draft" && priced.breaks.some((b) => b.total > 0)) {
              yield* tellPriced(
                { ...row, reference: (patch.reference as string | undefined) ?? row.reference },
                "Not sent yet",
              );
            }
          }),
        );
        return yield* get(input.quoteNo);
      });

      const changeType = (quoteNo: number, to: QuoteMoveType) => save({ quoteNo }, to);

      const duplicate = Effect.fn("QuoteRepo.duplicate")(function* (
        quoteNo: number,
        customerCode: string | null | undefined,
        keepRates = false,
        requestNo?: number,
      ) {
        const newNo = yield* transaction(
          Effect.gen(function* () {
            if (requestNo !== undefined) {
              yield* requestForQuote(requestNo).pipe(
                Effect.provideService(SqlClient.SqlClient, sql),
              );
            }
            const source = yield* findRow(quoteNo);
            const customer = customerCode === undefined ? source.customerCode : customerCode;
            // For another customer than the quote's. One with none yet holds nothing of anybody's.
            const theirs = source.customerCode !== null && customer !== source.customerCode;
            if (customer !== null) {
              const rows = yield* sql`SELECT 1 FROM customers WHERE code = ${customer}`.pipe(
                Effect.orDie,
              );
              if (rows.length === 0) {
                return yield* new UnknownReference({ field: "customerCode", value: customer });
              }
            }
            const { ctx } = yield* setup.context();
            const inputs = engines.atTodaysRates(
              source.quoteType as QuoteTypeId,
              source.inputs,
              ctx,
            );
            // What this customer's order paid for is not billed again; another's pays its own.
            const paid =
              customer === source.customerCode
                ? yield* paidToolingOf(sql, inputs, {
                    familyId: source.familyId ?? source.id,
                    specId: source.specId,
                  })
                : { inputs: withToolingUnpaid(inputs), die: false, plates: false };
            const created = yield* insertQuote({
              quoteType: source.quoteType as QuoteTypeId,
              customerCode: customer,
              contactId: customer === source.customerCode ? source.contactId : null,
              title: `Copy of ${source.title || `quote ${source.reference}`}`,
              validDays: source.validDays,
              // What was written for or about one customer isn't said to another.
              customerNotes: theirs ? "" : source.customerNotes,
              internalNotes: theirs ? "" : source.internalNotes,
              tooling: toolingToMake(source, paid),
              notesDoc:
                theirs || !Array.isArray(source.notesDoc)
                  ? []
                  : (source.notesDoc as ReadonlyArray<QuoteNoteBlock>),
              copy: theirs
                ? {
                    ...copyOf(source),
                    ...NOBODYS,
                    palletPrice: defaultPalletPrice(ctx.settings.palletPrices),
                    palletSize: defaultPalletSize(ctx.settings.palletPrices),
                  }
                : copyOf(source),
              copyOf: source,
              requestNo: requestNo ?? null,
              // What was agreed with one customer stays with them.
              ...(customer === source.customerCode
                ? { ownTerms: source.ownTerms, ordering: orderingOf(source) }
                : {}),
            });
            // Manual prices stay with the original (rl-erp): the copy is priced afresh.
            yield* price(
              created.id,
              source.quoteType as QuoteTypeId,
              paid.inputs,
              {},
              ctx,
              keepRates ? ratesOfQuote(source, ctx.settings) : setupRates(ctx.settings),
              customer,
            );
            // Another customer's artwork and letters stay with them.
            if (customer === source.customerCode) yield* copyQuoteFiles(source.id, created.id);
            if (requestNo !== undefined) yield* requestNotices.started(requestNo);
            const typed = (yield* breaksOf([source.id])).filter((b) => b.priceOverride);
            yield* event(
              created.id,
              "duplicated",
              `Copied from quote ${source.reference}${
                typed.length === 0
                  ? ""
                  : `. Prices are worked out afresh: the one${typed.length === 1 ? "" : "s"} typed at ${typed.map((b) => intText(b.quantity)).join(", ")} stayed on ${source.reference}`
              }`,
            );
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
            yield* refuseWhileSubmitted(locked, user, "delete");
            const samples = yield* sql`
              SELECT 1 FROM spec_samples WHERE quote_id = ${row.id} LIMIT 1
            `.pipe(Effect.orDie);
            if (samples.length > 0) {
              return yield* new InvalidState({
                entity: "Quote",
                key: quoteKey(row),
                message: "A sample was asked for from this quote; mark it lost instead",
              });
            }
            const set = yield* setOf(row.id);
            yield* sql`DELETE FROM quotes WHERE id = ${row.id}`.pipe(Effect.orDie);
            if (set !== null) {
              yield* sql`
                DELETE FROM quote_sets s WHERE s.id = ${set}
                  AND NOT EXISTS (SELECT 1 FROM quote_set_parts sp WHERE sp.set_id = s.id)
              `.pipe(Effect.orDie);
            }
          }),
        );
      });

      /**
       * Sends one quote, however it went: after every check a send makes, marks a
       * draft sent, raises its follow-ups, logs the send with its prices, adds the customer's
       * contact log entry and moves a lead or prospect to Quoted, in the caller's transaction.
       * Returns the quote's id and the `quote_sends` row.
       */
      const recordOne = (input: {
        readonly quoteNo: number;
        readonly method: QuoteSendMethod;
        readonly recipients: ReadonlyArray<string>;
        readonly note: string;
      }) => {
        const { recipients, note, method } = input;
        const to = recipients.length > 0 ? `to ${recipients.join(", ")}` : "";
        // Email goes without saying; a send marked without saying how says nothing.
        const how = method === "in_person" || method === "phone" ? SENT_HOW[method] : "";
        const way = [how, to].filter(Boolean).join(" ");
        const said = [way && `${way[0]!.toUpperCase()}${way.slice(1)}`, note]
          .filter(Boolean)
          .join(": ");
        return Effect.gen(function* () {
          const user = yield* CurrentUser;
          const locked = yield* lock(input.quoteNo);
          const { row } = locked;
          if (row.status === "won" || row.status === "lost") {
            return yield* new InvalidState({
              entity: "Quote",
              key: quoteKey(row),
              message: `The quote is ${row.status}; requote it to send new prices`,
            });
          }
          const sent = breaksSent(locked.breaks, row.hiddenQuantities);
          if (locked.breaks.length > 0 && sent.length === 0) {
            return yield* new InvalidState({
              entity: "Quote",
              key: quoteKey(row),
              message: "No quantity is ticked to send; tick at least one",
            });
          }
          if (row.status === "draft") {
            yield* changeStatus({ quoteNo: input.quoteNo, status: "sent", note: said }).pipe(
              Effect.catchTag("UnknownReference", (e) => Effect.die(e)),
            );
          } else {
            yield* refuseUnchecked(row, "sent");
            yield* refuseUnsized(row);
            yield* refuseUnpriced(locked, "sent");
            yield* refuseRefusedPrices(locked, "sent");
            yield* refuseWhileSubmitted(locked, user, "send");
            yield* touch(row.id);
            // A quote sent before its terms were kept has them from this send on.
            if (row.sentTerms === null) yield* keepTerms(row);
            yield* event(row.id, "sent", said ? `Sent again. ${said}` : "Sent again");
            yield* raiseFollowUp(row);
          }
          const [inserted] = yield* sql<{ readonly id: number }>`
              INSERT INTO quote_sends ${sql.insert({
                quote_id: row.id,
                method,
                recipients,
                note,
                prices: JSON.stringify(pricesSent(sent, row).map(sentPrice)),
                sent_by: user.id,
              })}
              RETURNING id
            `.pipe(Effect.orDie);
          if (row.customerCode !== null) {
            yield* logContact(row, row.customerCode, { method, recipients, note });
            if (row.status === "draft") yield* moveToQuoted(row.customerCode);
          }
          return { quoteId: row.id, sendId: inserted!.id, reference: row.reference };
        });
      };

      /**
       * The one way a quote is sent (`recordOne`). The parts of a multi-part quote go together:
       * each one still open is sent the same way, all or none. Returns the quote's own send.
       */
      const recordSend = Effect.fn("QuoteRepo.recordSend")(function* (
        input: Parameters<typeof recordOne>[0],
      ) {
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
        if (problem !== null) {
          return yield* new InvalidState({
            entity: "Quote",
            key: String(input.quoteNo),
            message: problem,
          });
        }
        const sent = yield* recordOne(input);
        for (const part of set.parts) {
          if (part.quoteNo === input.quoteNo) continue;
          if (part.status !== "draft" && part.status !== "sent") continue;
          yield* recordOne({ ...input, quoteNo: part.quoteNo });
        }
        return sent;
      });

      /** The send in the customer's contact log. Email addresses stay in the sent log. */
      const logContact = (
        row: QuoteRow,
        customerCode: string,
        sent: {
          readonly method: QuoteSendMethod;
          readonly recipients: ReadonlyArray<string>;
          readonly note: string;
        },
      ) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;
          const names = sent.recipients.filter((r) => !r.includes("@"));
          const what = [
            `Quote ${row.reference}${row.title ? ` (${row.title})` : ""} sent`,
            sent.method === "other" ? "" : SENT_HOW[sent.method],
            names.length > 0 ? `to ${names.join(", ")}` : "",
          ]
            .filter(Boolean)
            .join(" ");
          const contactId =
            row.contactId !== null && (yield* contactBelongs(row.contactId, customerCode))
              ? row.contactId
              : null;
          yield* sql`
            INSERT INTO customer_activities ${sql.insert({
              customer_code: customerCode,
              occurred_on: businessDate(),
              contact_id: contactId,
              notes: [what, sent.note].filter(Boolean).join(": "),
              created_by: user.id,
            })}
          `.pipe(Effect.orDie);
        });

      /**
       * A lead or prospect still at the start of the pipeline is Quoted once a quote goes out.
       * A stage further on, or one that ended (Not a fit, Lost), stays as staff set it.
       */
      const moveToQuoted = (customerCode: string) =>
        sql`
          UPDATE customers SET pipeline_stage = 'quoted', updated_at = now()
          WHERE code = ${customerCode}
            AND (pipeline_stage IN ('lead', 'qualified')
                 OR (pipeline_stage IS NULL AND account_type = 'prospect'))
        `.pipe(Effect.orDie);

      const send = Effect.fn("QuoteRepo.send")(function* (input: {
        readonly quoteNo: number;
        readonly method?: QuoteSendMethod;
        readonly recipients: ReadonlyArray<string>;
        readonly note?: string;
      }) {
        const recipients = yield* cleanRecipients(input.recipients, true);
        yield* transaction(
          recordSend({
            quoteNo: input.quoteNo,
            method: input.method ?? (recipients.length > 0 ? "email" : "other"),
            recipients,
            note: input.note?.trim() ?? "",
          }),
        );
        return yield* get(input.quoteNo);
      });

      /** The id of quote `quoteNo`. */
      const quoteIdOf = (quoteNo: number) =>
        Effect.gen(function* () {
          const [row] = yield* sql<{ readonly id: number }>`
            SELECT id FROM quotes WHERE quote_no = ${quoteNo}
          `.pipe(Effect.orDie);
          if (!row) return yield* new NotFound({ entity: "Quote", key: String(quoteNo) });
          return row.id;
        });

      /**
       * Emails the quote as `emailDocument` does, recording the send exactly as `send` would: a
       * refusal of the send (won, unpriced, needs approval…) stops it before anything goes.
       */
      const email = Effect.fn("QuoteRepo.email")(function* (input: {
        readonly quoteNo: number;
        readonly recipients: ReadonlyArray<string>;
        readonly subject: string;
        readonly body: string;
        readonly note?: string;
        readonly pdf?: Uint8Array;
      }) {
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
          // The customer's copy, as the browser made it (the RPC checked it is a PDF).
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

      /** What the item a quote became charges for a pallet now; null with no item or charge. */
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

      const requote = Effect.fn("QuoteRepo.requote")(function* (input: {
        readonly quoteNo: number;
        readonly reason: RequoteReason;
        readonly detail?: string;
        readonly prices: RequotePrices;
        readonly keepRates?: boolean;
      }) {
        const newNo = yield* transaction(
          Effect.gen(function* () {
            const { row: source, breaks } = yield* lock(input.quoteNo);
            if (source.status === "draft") {
              return yield* new InvalidState({
                entity: "Quote",
                key: quoteKey(source),
                message: "A draft is changed in place; requote a quote once it has been sent",
              });
            }
            const reason = [REQUOTE_REASON[input.reason], input.detail?.trim()]
              .filter(Boolean)
              .join(": ");
            const { ctx } = yield* setup.context();
            // What the item's first order paid for is not billed again.
            const paid = yield* paidToolingOf(
              sql,
              engines.atTodaysRates(source.quoteType as QuoteTypeId, source.inputs, ctx),
              { familyId: source.familyId ?? source.id, specId: source.specId },
            );
            const created = yield* insertQuote({
              quoteType: source.quoteType as QuoteTypeId,
              requoteOf: source,
              customerCode: source.customerCode,
              contactId: source.contactId,
              title: source.title,
              validDays: source.validDays,
              customerNotes: source.customerNotes,
              internalNotes: source.internalNotes,
              tooling: toolingToMake(source, paid),
              notesDoc: Array.isArray(source.notesDoc)
                ? (source.notesDoc as ReadonlyArray<QuoteNoteBlock>)
                : [],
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
              // Requoted before it was applied, it is still the item's rebuild.
              ...(source.specId === null &&
              source.rebuildVersionId !== null &&
              source.rebuildSpecNo !== null
                ? {
                    rebuild: { itemNo: source.rebuildSpecNo, versionId: source.rebuildVersionId },
                    rebuildNotes: source.rebuildNotes,
                  }
                : {}),
            });
            // "As sent": the sent prices become manual prices, so today's calculated price
            // shows beneath each one. "With the increase": those prices raised by the
            // customer's increases since the quote date, each rounded once as a unit price
            // (rl-erp's `raise`). "Today": priced afresh.
            let factor = 1;
            if (input.prices === "with_increase") {
              const since = yield* increaseSince(source.customerCode, source.quoteDate);
              if (since === null) {
                return yield* new InvalidState({
                  entity: "Quote",
                  key: quoteKey(source),
                  message: "No customer price increase has taken effect since this quote's date",
                });
              }
              factor = since.factor;
            }
            const overrides: Record<string, number> =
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
            // Setup's exchange rates today, unless the quoter keeps the quote's.
            yield* price(
              created.id,
              source.quoteType as QuoteTypeId,
              paid.inputs,
              overrides,
              ctx,
              input.keepRates === true
                ? ratesOfQuote(source, ctx.settings)
                : setupRates(ctx.settings),
              source.customerCode,
            );
            // The new version takes its place in a multi-part quote.
            yield* sql`
              UPDATE quote_set_parts SET quote_id = ${created.id} WHERE quote_id = ${source.id}
            `.pipe(Effect.orDie);
            yield* sql`
              UPDATE quotes
              SET requote_of_id = ${source.id}, family_id = ${source.familyId ?? source.id},
                  requote_reason = ${reason}, win_rating_pct = ${source.winRatingPct}
              WHERE id = ${created.id}
            `.pipe(Effect.orDie);
            yield* copyQuoteFiles(source.id, created.id);
            const [made] = yield* sql`SELECT reference FROM quotes WHERE id = ${created.id}`.pipe(
              Effect.flatMap(decodeReferences),
              Effect.orDie,
            );
            yield* event(
              created.id,
              "created",
              `New version of quote ${source.reference}${reason ? `: ${reason}` : ""}`,
            );
            yield* touch(source.id);
            yield* event(
              source.id,
              "requoted",
              `Requoted as ${made!.reference}${reason ? `: ${reason}` : ""}`,
            );
            return created.quoteNo;
          }),
        );
        return yield* get(newNo).pipe(Effect.orDie);
      });

      const setStatus = Effect.fn("QuoteRepo.setStatus")(function* (input: {
        readonly quoteNo: number;
        readonly status: QuoteStatus;
        readonly lostReasonCode?: string;
        readonly note?: string;
      }) {
        if (input.status !== "sent") {
          yield* changeStatus(input);
          return yield* get(input.quoteNo);
        }
        const note = input.note?.trim() ?? "";
        yield* transaction(
          Effect.gen(function* () {
            const { row } = yield* lock(input.quoteNo);
            // Only a draft is marked sent: anything else is refused as any other change is.
            if (row.status !== "draft") return yield* changeStatus({ ...input, note });
            yield* recordSend({ quoteNo: input.quoteNo, method: "other", recipients: [], note });
          }),
        );
        return yield* get(input.quoteNo);
      });

      /** The change of status itself, with its checks, history and follow-ups. */
      const changeStatus = Effect.fn("QuoteRepo.changeStatus")(function* (input: {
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
            yield* refuseWhileSubmitted(locked, user, "change");
            // Won or lost by mistake: back to where it was, out with the customer.
            const backToSent = row.status !== "draft" && to === "sent";
            if (row.status === "won" && row.specId !== null) {
              return yield* new InvalidState({
                entity: "Quote",
                key,
                message: "The quote has been converted to an item and stays won",
              });
            }
            if (backToSent && row.sentAt === null) {
              return yield* new InvalidState({
                entity: "Quote",
                key,
                message: "The quote was never sent; reopen it as a draft",
              });
            }
            if (!backToSent && (to === "sent" || to === "won")) {
              yield* refuseUnchecked(row, `marked ${to}`);
              if (to === "sent") yield* refuseUnsized(row);
              yield* refuseUnpriced(locked, `marked ${to}`);
              yield* refuseRefusedPrices(locked, `marked ${to}`);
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

            if (backToSent) {
              yield* touch(row.id, { status: "sent", lost_reason_code: null, lost_note: "" });
              yield* sql`UPDATE quotes SET decided_at = NULL WHERE id = ${row.id}`.pipe(
                Effect.orDie,
              );
              const was = row.status === "won" ? "Not won yet" : "Not lost";
              yield* event(row.id, "reopened", [was, note].filter(Boolean).join(": "));
              yield* raiseFollowUp(row);
            } else if (to === "sent") {
              yield* touch(row.id, { status: "sent" });
              yield* sql`UPDATE quotes SET sent_at = now() WHERE id = ${row.id}`.pipe(Effect.orDie);
              yield* keepTerms(row);
              yield* event(row.id, "sent", note);
              yield* raiseFollowUp(row);
              if (row.quoteRequestNo !== null) {
                yield* requestNotices.quoted(row.quoteRequestNo, row.reference);
              }
            } else if (to === "won") {
              yield* touch(row.id, { status: "won" });
              yield* sql`UPDATE quotes SET decided_at = now() WHERE id = ${row.id}`.pipe(
                Effect.orDie,
              );
              if (row.sentTerms === null) yield* keepTerms(row);
              yield* event(row.id, "won", note);
              yield* closeOnWin(row);
            } else if (to === "lost") {
              if (input.lostReasonCode === undefined) {
                const reasons = yield* sql`
                  SELECT 1 AS ok FROM reference_codes WHERE kind = 'lost_reason' AND active LIMIT 1
                `.pipe(Effect.orDie);
                if (reasons.length > 0) {
                  return yield* new InvalidState({
                    entity: "Quote",
                    key,
                    message: "Pick why the quote was lost",
                  });
                }
              }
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
              // The versions it replaced are chased no more either; a newer one still is.
              yield* closeFollowUps(
                (yield* familyIds(row)).filter((id) => id <= row.id),
                [`Quote ${row.reference} lost`, reason].filter(Boolean).join(": "),
              );
            } else {
              yield* touch(row.id, {
                status: "draft",
                lost_reason_code: null,
                lost_note: "",
              });
              // Its terms can change again until it is sent.
              yield* sql`
                UPDATE quotes SET decided_at = NULL, sent_terms = NULL WHERE id = ${row.id}
              `.pipe(Effect.orDie);
              yield* event(row.id, "reopened", note);
            }
          }),
        );
      });

      const submit = Effect.fn("QuoteRepo.submit")(function* (
        quoteNo: number,
        note: string | undefined,
      ) {
        yield* transaction(
          Effect.gen(function* () {
            const locked = yield* claim(yield* lock(quoteNo));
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
            // One the rules let through (an approver's own) can be submitted all the same.
            if (!approvalOn(locked.rules)) {
              return yield* refuse(
                "Quotes need no approval: Quoting rates has it off, or names no approver",
              );
            }
            if (row.customerCode === null) {
              return yield* refuse("Pick a customer before submitting the quote");
            }
            if (locked.breaks.length === 0) {
              return yield* refuse("The quote has no prices yet");
            }
            yield* refuseUnchecked(row, "submitted for approval");
            yield* touch(row.id, {
              approval_status: "submitted",
              approval_asked: !approvalApplies(locked.rules, row.pricedByEmail, {
                ...worthOf(locked.breaks),
                costMissing: row.costMissing,
              }),
            });
            const said = note?.trim() ?? "";
            yield* event(row.id, "submitted", said);
            yield* approvals.submitted(row, locked.rules, said);
            yield* tellPriced(row, "Waiting for approval");
          }),
        );
        return yield* get(quoteNo);
      });

      /** Whoever wrote, priced or submitted it, or an approver, takes a quote out of approval. */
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
            if (
              row.createdBy !== user.id &&
              row.pricedBy !== user.id &&
              !actsAsApprover(locked.rules, user) &&
              (yield* submitterOf(row.id)) !== user.id
            ) {
              return yield* refuse(
                "Only its author, whoever submitted it or last changed its prices, or an approver can withdraw the quote",
              );
            }
            const said = note?.trim() ?? "";
            yield* touch(row.id, { approval_status: "none" });
            yield* event(row.id, "withdrawn", said);
            yield* tellOwners(row, answerText("Withdrawn from approval", user, said));
          }),
        );
        return yield* get(quoteNo);
      });

      const decide = Effect.fn("QuoteRepo.decide")(function* (
        quoteNo: number,
        decision: "approved" | "changes" | "rejected",
        note: string | undefined,
        prices: ReadonlyArray<QuotePriceDecision> = [],
        acceptNoCost = false,
      ) {
        yield* transaction(
          Effect.gen(function* () {
            const user = yield* CurrentUser;
            const locked = yield* lock(quoteNo);
            const { row } = locked;
            const key = quoteKey(row);
            const refuse = (message: string) =>
              Effect.fail(new InvalidState({ entity: "Quote", key, message }));
            if (!actsAsApprover(locked.rules, user)) {
              return yield* refuse("Only an approver can decide a quote's approval");
            }
            if (!locked.needsApproval) {
              return yield* refuse(
                row.approvalStatus === "approved"
                  ? "The quote is already approved"
                  : "The quote does not need approval",
              );
            }
            if (decision === "approved") yield* refuseUnchecked(row, "approved");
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
            if (decision !== "approved") {
              if (prices.length > 0) {
                return yield* new ValidationFailed({
                  message: "Prices are answered one by one only when the quote is approved",
                });
              }
              yield* clearPriceApprovals(row.id);
              yield* touch(row.id, { approval_status: decision });
              yield* event(row.id, decision, comment);
              yield* tellOwners(row, answerText(DECISIONS[decision], user, comment));
              return;
            }
            const unknown = prices.find(
              (p) => !locked.breaks.some((b) => sameQuantity(b.quantity, p.quantity)),
            );
            if (unknown) {
              return yield* new ValidationFailed({
                message: `The quote has no price for ${intText(unknown.quantity)} any more: look at its prices again`,
              });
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
            if (!answers.some((a) => a.approved)) {
              return yield* new ValidationFailed({
                message: "No price is approved: send the quote back or reject it instead",
              });
            }
            const over = answers.find(
              (a) => a.min_unit_price !== null && a.min_unit_price > a.unit_price,
            );
            if (over) {
              return yield* new ValidationFailed({
                message: `The minimum at ${intText(over.quantity)} is over the price being approved`,
              });
            }
            // Its margin can't be worked out, so nobody approves it without saying they know.
            const missing = missingCostReason(
              row.results,
              answers
                .filter(
                  (a) =>
                    a.approved && !row.hiddenQuantities.some((h) => sameQuantity(h, a.quantity)),
                )
                .map((a) => a.quantity),
            );
            if (missing !== null && !acceptNoCost) {
              return yield* refuse(
                `The margin can't be worked out: ${missing}. Tick that you approve it without that cost, or send it back`,
              );
            }
            yield* clearPriceApprovals(row.id);
            for (const answer of answers) {
              yield* sql`INSERT INTO quote_price_approvals ${sql.insert(answer)}`.pipe(
                Effect.orDie,
              );
            }
            // A price that is not approved comes off what the customer gets.
            const refused = answers.filter((a) => !a.approved).map((a) => a.quantity);
            const hidden = [
              ...row.hiddenQuantities,
              ...refused.filter((q) => !row.hiddenQuantities.some((h) => sameQuantity(h, q))),
            ];
            yield* touch(row.id, {
              approval_status: decision,
              approved_without_cost: missing !== null,
              ...(refused.length === 0 || row.status !== "draft"
                ? {}
                : copyColumns({ hiddenQuantities: hidden })),
            });
            const minimums = answers.filter((a) => a.min_unit_price !== null);
            const detail = [
              missing === null ? "" : "without knowing the margin",
              refused.length > 0 ? `not at ${refused.map((q) => intText(q)).join(", ")}` : "",
              minimums.length > 0
                ? `with a minimum price at ${minimums.map((a) => intText(a.quantity)).join(", ")}`
                : "",
            ]
              .filter((s) => s !== "")
              .join("; ");
            const said = [detail === "" ? "" : `Approved ${detail}`, comment]
              .filter((s) => s !== "")
              .join(". ");
            yield* event(row.id, decision, said);
            yield* tellOwners(
              row,
              answerText(
                detail === "" ? DECISIONS.approved : `Approved, ${detail},`,
                user,
                comment,
              ),
            );
          }),
        );
        return yield* get(quoteNo);
      });

      const takeBackApproval = Effect.fn("QuoteRepo.takeBackApproval")(function* (
        quoteNo: number,
        note: string | undefined,
      ) {
        yield* transaction(
          Effect.gen(function* () {
            const user = yield* CurrentUser;
            const locked = yield* lock(quoteNo);
            const { row } = locked;
            const refuse = (message: string) =>
              Effect.fail(new InvalidState({ entity: "Quote", key: quoteKey(row), message }));
            if (!actsAsApprover(locked.rules, user)) {
              return yield* refuse("Only an approver can take a quote's approval back");
            }
            if (row.approvalStatus !== "approved") {
              return yield* refuse("The quote is not approved");
            }
            if (row.status !== "draft" && row.status !== "sent") {
              return yield* refuse(`The quote is ${row.status}; its approval stays`);
            }
            // Waiting again, it would have to be held: by the rules, or because it was asked for.
            if (
              !needsApproval(locked.rules, {
                ...row,
                ...worthOf(locked.breaks),
                approvalStatus: "submitted",
              })
            ) {
              return yield* refuse(
                "The quote does not need approval, so there is none to take back",
              );
            }
            const said = note?.trim() ?? "";
            yield* clearPriceApprovals(row.id);
            yield* touch(row.id, { approval_status: "submitted" });
            yield* event(row.id, "approval_taken_back", said);
            yield* tellOwners(row, answerText("Approval taken back", user, said));
          }),
        );
        return yield* get(quoteNo);
      });

      const releaseUnneeded = Effect.fn("QuoteRepo.releaseUnneeded")(function* () {
        yield* transaction(
          Effect.gen(function* () {
            const rules = yield* rulesNow;
            const rows = yield* sql`
              SELECT ${select} FROM ${rowFrom}
              WHERE q.approval_status = 'submitted' AND q.status IN ('draft', 'sent')
                AND NOT ${needsApprovalSql(rules)}
              ORDER BY q.id
              FOR UPDATE OF q
            `.pipe(Effect.flatMap(decodeQuoteRows), Effect.orDie);
            for (const row of rows) {
              yield* touch(row.id, { approval_status: "none" });
              yield* event(row.id, "withdrawn", NOT_NEEDED);
              yield* tellOwners(row, NOT_NEEDED);
            }
          }),
        );
      });

      const markAiReviewed = Effect.fn("QuoteRepo.markAiReviewed")(function* (quoteNo: number) {
        yield* transaction(
          Effect.gen(function* () {
            const user = yield* CurrentUser;
            const { row } = yield* claim(yield* lock(quoteNo));
            const refuse = (message: string) =>
              Effect.fail(new InvalidState({ entity: "Quote", key: quoteKey(row), message }));
            if (row.aiSourceFile === null) {
              return yield* refuse("The quote was not converted by AI; there is nothing to check");
            }
            if (row.aiReviewedAt !== null) {
              return yield* refuse("The quote's AI conversion is already checked");
            }
            yield* touch(row.id, { ai_reviewed_at: new Date(), ai_reviewed_by: user.id });
            yield* event(row.id, "ai_reviewed", `Checked against ${row.aiSourceFile}`);
          }),
        );
        return yield* get(quoteNo);
      });

      /**
       * The samples asked for from any version of the quote go on the item it became, numbered on
       * from the ones the item has. They were of what was quoted, so of the version just made.
       */
      const linkSamples = (
        row: QuoteRow,
        result: { readonly specId: number; readonly versionNo: number },
      ) =>
        sql`
          UPDATE spec_samples sa
          SET spec_id = ${result.specId}, version_no = ${result.versionNo}, sample_no = n.sample_no
          FROM (
            SELECT w.id, row_number() OVER (ORDER BY w.sample_no, w.id)
                         + coalesce((SELECT max(x.sample_no) FROM spec_samples x
                                     WHERE x.spec_id = ${result.specId}), 0) AS sample_no
            FROM spec_samples w JOIN quotes f ON f.id = w.quote_id
            WHERE w.spec_id IS NULL AND coalesce(f.family_id, f.id) = ${row.familyId ?? row.id}
          ) n
          WHERE sa.id = n.id
        `.pipe(Effect.orDie);

      const recordConverted = Effect.fn("QuoteRepo.recordConverted")(function* (
        row: QuoteRow,
        result: {
          readonly specId: number;
          readonly versionNo: number;
          readonly item: string;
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
        yield* closeOnWin(row);
        yield* linkSamples(row, result);
        // What the quote says of how it is ordered goes on the item; blanks leave the item's own.
        yield* sql`
          UPDATE specs SET min_order_qty = coalesce(${row.minOrderQty}, min_order_qty),
                 reorder_frequency = coalesce(nullif(${row.reorderFrequency}, ''), reorder_frequency),
                 lead_time_days = coalesce(${row.leadTimeDays}, lead_time_days)
          WHERE id = ${result.specId}
        `.pipe(Effect.orDie);
        yield* event(
          row.id,
          "converted",
          result.orderNo === null
            ? `Item ${result.item}`
            : `Item ${result.item}, sales order ${result.orderNo}`,
        );
      });

      return QuoteRepo.of({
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
        save: (input) => save(input),
        previewTypeChange,
        changeType,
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
      });
    }),
  ).pipe(Layer.provide([TaskNotices.layer, ApprovalNotices.layer, QuoteRequestNotices.layer]));
}
