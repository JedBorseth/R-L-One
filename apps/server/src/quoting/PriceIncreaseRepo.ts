import {
  businessDate,
  type CurrentUser,
  dateText,
  InvalidState,
  ItemNo,
  NotFound,
  PriceIncrease,
  type PriceIncreaseDraft,
  PriceIncreaseGradeChange,
  PriceIncreaseImpact,
  PriceIncreaseImpactRow,
  type PriceIncreaseKind,
  PriceIncreaseLetter,
  PriceIncreaseLetterItem,
  type PriceIncreaseRounding,
  type SavePriceIncreaseInput,
  UnknownReference,
  ValidationFailed,
} from "@rl-one/domain";
import { quotingSettings, r2, r4 } from "@rl-one/domain/quoting";
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { decodeRows } from "../estimating/sqlSupport.ts";
import { accountCurrency, HOME_CURRENCY, piecePriceIn } from "../sales/currency.ts";
import { actorId } from "../shared/Actor.ts";

/**
 * Price increases (docs/quoting.md, rl-erp `legacy/js/modules/increases.js`, CONTRACT-8;
 * programs PCKm004 and PCKs005), done rl-erp's way.
 *
 * - A **supplier increase** raises one board price book by a %: grade prices (and their KSM
 *   reference prices), $/MSF and per-1000-lineal-ft adders and the small-sheet size adders;
 *   per-order set-up charges (book set-ups, adder set-ups, the insert-charge minimum) only
 *   with `includeSetup`; % surcharges never. Each price is rounded to 4 dp as rl-erp does.
 *   The previous body goes to `board_price_book_history`. `recordOnly` records an increase
 *   the list already has (it counts in the impact check) without touching the book.
 * - A **customer increase** raises each covered customer's current selling prices: the
 *   quantity-break `price_each` of the newest live or approved version of every unarchived
 *   spec (the markup is recomputed from the cost snapshot when there is one), and the bands
 *   of their live customer prices (with a `customer_price_history` row each). A newer version
 *   still being worked on has each break raised that is at the price on sale; one priced
 *   again since is left as it is. A price each is rounded like `roundUnitPrice` (3 dp).
 *   `recordOnly` records an increase the prices already include, such as one from before
 *   RL One: it changes no price and sends no letter, takes no part in the date order below,
 *   and counts in the increases since a quote or a last order (`customerIncreasesSince`).
 *
 * A supplier increase applied before its effective date is approved but leaves its book alone
 * (`book_pending`); `applyDue` raises the book on the day, from the prices it has by then.
 *
 * The limits OrderlineBOX's global changes offer (PCKs005, PCKm004): a supplier increase can
 * raise only some of its book's grades (`grade_ids`; then adders, size adders and set-ups stay)
 * and round the new grade prices to whole currency units (`rounding`). A customer increase can
 * raise only the specs of one style, corrugated or non-corrugated products, specs with stock,
 * live or pending specs, and specs raised before a date (`specScope`); RL One adds a list of
 * items and board grades to leave alone (`excluded`); a price list follows its
 * part's spec. Prospects can be covered only when the increase says so (`include_prospects`).
 *
 * Every changed price is kept in `price_increase_changes`, so undo restores exactly what was
 * there. Undo refuses (InvalidState) when any of those prices has changed since, which also
 * covers a later increase on the same prices: only the most recent one can be undone. A
 * version or copy made after the increase carries its changes (`SpecRepo.copyIncreases`), so
 * undo puts that back too.
 *
 * A customer increase takes effect on its effective date (go-live questionnaire Q7): it is
 * drafted, then approved (`apply`, status `applied`), which writes the new prices and the
 * change rows at once; order entry reads prices through the `price_on` SQL function, which
 * gives the old price to an order dated before the effective date. What such an order has
 * not shipped by that date bills the new price (`OpenOrderIncreases`). Customer increases take
 * effect in date order, so one cannot be approved with an effective date before another
 * approved increase for the same customer. `letters` gives the customer letter.
 */

export interface PriceIncreaseFilter {
  readonly kind?: PriceIncreaseKind;
}

/** Undo or apply wording in book history and customer price history. */
const reasonFor = (name: string) => `Price increase: ${name}`;
const undoReasonFor = (name: string) => `Undo price increase: ${name}`;

/** Percentages outside this are a typo (rl-erp refuses them too). */
const pctProblem = (pct: number, what: string): string | null =>
  !Number.isFinite(pct) || pct <= -50 || pct > 100
    ? `${what}: ${pct}% looks wrong; enter a number like 8.95`
    : null;

const differs = (a: number, b: number) => Math.abs(a - b) > 1e-9;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * A price book body with its prices raised by `pct` %. Works on the raw JSON so every key
 * the book carries survives; only the price fields named in the header change.
 */
export const raiseBookBody = (
  body: unknown,
  pct: number,
  includeSetup: boolean,
  limits: {
    /** Only these grade rows (by `id`); adders, size adders and set-ups then stay. */
    readonly gradeIds?: ReadonlyArray<string>;
    readonly rounding?: PriceIncreaseRounding;
  } = {},
): unknown => {
  const f = 1 + pct / 100;
  const mul = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? r4(v * f) : v);
  const round = roundPrice(limits.rounding ?? "none");
  const gradePrice = (v: unknown) => (typeof v === "number" ? round(mul(v) as number) : v);
  const out: Record<string, unknown> = isRecord(body) ? structuredClone(body) : {};
  const rows = (key: string) =>
    Array.isArray(out[key]) ? (out[key] as Array<unknown>).filter(isRecord) : [];
  const only = limits.gradeIds?.length ? new Set(limits.gradeIds) : null;
  for (const g of rows("grades")) {
    if (only && !(typeof g.id === "string" && only.has(g.id))) continue;
    if (Array.isArray(g.prices)) g.prices = g.prices.map(gradePrice);
    if (Array.isArray(g.ksm)) g.ksm = g.ksm.map(mul);
  }
  if (only) return out;
  for (const a of rows("adders")) {
    if (a.perMSF !== undefined) a.perMSF = mul(a.perMSF);
    if (a.per1000lf !== undefined) a.per1000lf = mul(a.per1000lf);
    if (includeSetup && a.setup !== undefined) a.setup = mul(a.setup);
  }
  for (const z of rows("sizeAdders")) {
    if (z.SW !== undefined) z.SW = mul(z.SW);
    if (z.DW !== undefined) z.DW = mul(z.DW);
  }
  if (includeSetup) {
    for (const s of rows("setup")) if (s.amount !== undefined) s.amount = mul(s.amount);
    if (isRecord(out.insertCharge) && out.insertCharge.min !== undefined) {
      out.insertCharge.min = mul(out.insertCharge.min);
    }
  }
  return out;
};

/**
 * A raised grade price rounded as the increase says: to 4 dp (`none`), or to a whole unit of
 * the book's currency, nearest, up or down (OrderlineBOX PCKs005's rounding to the pound). The
 * 4 dp value is rounded, so 105.00000001 from float maths does not go up to 106.
 */
export const roundPrice =
  (rounding: PriceIncreaseRounding) =>
  (v: number): number => {
    const x = r4(v);
    switch (rounding) {
      case "nearest":
        return Math.round(x);
      case "up":
        return Math.ceil(x);
      case "down":
        return Math.floor(x);
      default:
        return x;
    }
  };

/** A price per 100 or 1,000: 3 dp under $10, else cents. */
const perManySql = (price: string) =>
  `CASE WHEN ${price} < 10 THEN round(${price}, 3) ELSE round(${price}, 2) END`;

/**
 * A price per piece, raised by `c.pct` and rounded as the price staff and the customer read, per
 * the item's price unit: a price each like `roundUnitPrice` (common.ts), to 3 dp. Rounding the piece instead
 * moved a price per 1,000 a dollar at a time ($10.40 + 4% was $11.00). A lot price is a sum of
 * money for `quantity`, so to the cent.
 */
const raisedSql = (price: string, unitCode: string, quantity: string) => {
  const raised = `(${price} * (1 + c.pct / 100))`;
  return `(SELECT round(CASE WHEN u.per = 1 THEN round(${raised}, 3)
                             WHEN u.per > 0 THEN (${perManySql(`${raised} * u.per`)}) / u.per
                             WHEN ${quantity} > 0 THEN round(${raised} * ${quantity}, 2) / ${quantity}
                             ELSE round(${raised}, 3) END, 8)
           FROM (SELECT coalesce((SELECT (r.attributes->>'perValue')::numeric FROM reference_codes r
                                  WHERE r.kind = 'unit' AND r.code = ${unitCode}), 1) AS per) u)`;
};

/** The price unit of a price list's part (`cp`): its item's, else the part's own. */
const BAND_UNIT = `(SELECT coalesce(bv.price_unit_code, bp.unit_code) FROM parts bp
                    LEFT JOIN spec_versions bv ON bv.id = bp.spec_version_id
                    WHERE bp.id = cp.part_id)`;

/** What a draft says, however it was sent, to tell whether two are the same. */
const draftKey = (d: PriceIncreaseDraft) =>
  JSON.stringify([
    d.kind,
    d.name.trim(),
    d.effectiveDate,
    d.defaultPct,
    d.bookCode ?? null,
    d.recordOnly ?? false,
    d.includeSetup ?? false,
    d.notes ?? "",
    [...(d.gradeIds ?? [])].sort(),
    d.rounding ?? "none",
    d.styleNo?.trim().toUpperCase() || null,
    d.productType ?? "all",
    d.specStatus ?? "current",
    d.stockedOnly ?? false,
    d.raisedBefore ?? null,
    d.includeProspects ?? false,
    [...(d.excludeItems ?? [])].sort(),
    [...(d.excludeGrades ?? [])].sort(),
    (d.customers ?? [])
      .map((c) => [c.customerCode, c.pct, differs(c.pct, d.defaultPct) ? c.reason.trim() : ""])
      .sort(([a], [b]) => (String(a) < String(b) ? -1 : 1)),
  ]);

const Header = Schema.Struct({
  id: Schema.Int,
  kind: Schema.Literals(["supplier", "customer"]),
  name: Schema.String,
  status: Schema.Literals(["draft", "applied"]),
  effectiveDate: Schema.String,
  defaultPct: Schema.Number,
  bookCode: Schema.NullOr(Schema.String),
  recordOnly: Schema.Boolean,
  includeSetup: Schema.Boolean,
  gradeIds: Schema.Array(Schema.String),
  rounding: Schema.Literals(["none", "nearest", "up", "down"]),
  styleNo: Schema.NullOr(Schema.String),
  productType: Schema.Literals(["all", "corrugated", "non_corrugated"]),
  specStatus: Schema.Literals(["current", "live", "pending"]),
  stockedOnly: Schema.Boolean,
  raisedBefore: Schema.NullOr(Schema.String),
  includeProspects: Schema.Boolean,
  excludeItems: Schema.Array(Schema.String),
  excludeGrades: Schema.Array(Schema.String),
  bookPending: Schema.Boolean,
});
type Header = typeof Header.Type;

/** The `price_increases` columns of a `Header`. */
const headerColumns = `
  id, kind, name, status, effective_date::text AS "effectiveDate",
  default_pct::float8 AS "defaultPct", book_code AS "bookCode",
  record_only AS "recordOnly", include_setup AS "includeSetup",
  grade_ids AS "gradeIds", rounding, style_no AS "styleNo", product_type AS "productType",
  spec_status AS "specStatus", stocked_only AS "stockedOnly",
  raised_before::text AS "raisedBefore", include_prospects AS "includeProspects",
  exclude_items AS "excludeItems", exclude_grades AS "excludeGrades", book_pending AS "bookPending"
`;

const BookRow = Schema.Struct({
  code: Schema.String,
  name: Schema.String,
  supplierCode: Schema.NullOr(Schema.String),
  body: Schema.Unknown,
});

const BookChange = Schema.Struct({
  bookCode: Schema.String,
  bookHistoryId: Schema.NullOr(Schema.Int),
  unchanged: Schema.Boolean,
  laterApplied: Schema.Boolean,
});

const Count = Schema.Struct({ n: Schema.Int });
const Account = Schema.Struct({ code: Schema.String, accountType: Schema.String });

/** The grade rows of a raw book body, as far as an increase needs them. */
const gradeRows = (body: unknown) =>
  (isRecord(body) && Array.isArray(body.grades) ? body.grades : []).filter(isRecord).map((g) => ({
    id: typeof g.id === "string" ? g.id : "",
    label: typeof g.label === "string" ? g.label : String(g.id ?? ""),
    prices: Array.isArray(g.prices)
      ? g.prices.map((p: unknown) => (typeof p === "number" ? p : null))
      : [],
  }));

/** The tier labels of a raw book body. */
const tierLabels = (body: unknown) =>
  (isRecord(body) && Array.isArray(body.tiers) ? body.tiers : [])
    .filter(isRecord)
    .map((t) => (typeof t.label === "string" ? t.label : String(t.key ?? "")));
const SupplierPct = Schema.Struct({ supplierCode: Schema.String, pct: Schema.Number });
const SupplierSpend = Schema.Struct({ supplierCode: Schema.String, spend: Schema.Number });
const ImpactBase = Schema.Struct({
  customerCode: Schema.String,
  customerName: Schema.String,
  pct: Schema.Number,
  annualSales: Schema.Number,
  specCount: Schema.Int,
});
const SettingsRow = Schema.Struct({ value: Schema.Unknown });
const WindowRow = Schema.Struct({ fromDate: Schema.String, toDate: Schema.String });
const LaterRow = Schema.Struct({
  name: Schema.String,
  effectiveDate: Schema.String,
  customerCode: Schema.String,
});
const LetterHead = Schema.Struct({
  customerCode: Schema.String,
  customerName: Schema.String,
  address: Schema.Struct({
    name: Schema.String,
    lines: Schema.Array(Schema.String),
    city: Schema.String,
    region: Schema.String,
    postcode: Schema.String,
    country: Schema.String,
    phone: Schema.String,
  }),
  currencyCode: Schema.String,
  pct: Schema.Number,
});
const LetterItemRow = Schema.Struct({
  customerCode: Schema.String,
  specId: Schema.NullOr(Schema.Int),
  partNo: Schema.String,
  specNo: Schema.NullOr(ItemNo),
  description: Schema.String,
  customerRef: Schema.String,
  basis: Schema.Literals(["band", "break"]),
  quantity: Schema.Number,
  oldPrice: Schema.Number,
  newPrice: Schema.Number,
  currencyCode: Schema.String,
  priceUnitCode: Schema.String,
});

type LetterItem = typeof LetterItemRow.Type;

/**
 * Which of a customer's raised prices their letter lists: the ones their orders are priced at
 * (docs/sales.md, "How a line is priced"). Every quantity break of an item, since an order for
 * that quantity takes it whatever the price list says, and the price list where it says something
 * more. The list a first order starts holds that one break's price for every quantity, so on its
 * own it would tell the customer the wrong price for the others. An account's own list in US
 * dollars comes before the breaks, so it replaces those it covers.
 */
const lettered = (items: ReadonlyArray<LetterItem>, accountCurrency: string) => {
  const ownBands = items.filter(
    (i) =>
      i.basis === "band" && accountCurrency !== HOME_CURRENCY && i.currencyCode === accountCurrency,
  );
  const breaks = items.filter(
    (i) =>
      i.basis === "break" &&
      !ownBands.some((band) => band.specId === i.specId && band.quantity <= i.quantity),
  );
  const saysNothingMore = (band: LetterItem) =>
    breaks.some(
      (b) =>
        b.specId === band.specId &&
        b.currencyCode === band.currencyCode &&
        b.oldPrice === band.oldPrice &&
        b.newPrice === band.newPrice,
    );
  return items.filter((i) => (i.basis === "break" ? breaks.includes(i) : !saysNothingMore(i)));
};

export class PriceIncreaseRepo extends Context.Service<
  PriceIncreaseRepo,
  {
    readonly list: (filter: PriceIncreaseFilter) => Effect.Effect<ReadonlyArray<PriceIncrease>>;
    readonly save: (
      input: SavePriceIncreaseInput,
    ) => Effect.Effect<
      PriceIncrease,
      NotFound | InvalidState | UnknownReference | ValidationFailed,
      CurrentUser
    >;
    readonly remove: (id: number) => Effect.Effect<void, NotFound | InvalidState>;
    readonly impact: (id: number) => Effect.Effect<PriceIncreaseImpact, NotFound>;
    readonly apply: (
      id: number,
    ) => Effect.Effect<PriceIncrease, NotFound | InvalidState | ValidationFailed, CurrentUser>;
    readonly undo: (
      id: number,
    ) => Effect.Effect<PriceIncrease, NotFound | InvalidState, CurrentUser>;
    /** Raises the books of approved supplier increases whose day is `day` or earlier. */
    readonly applyDue: (day: string) => Effect.Effect<number>;
    readonly letters: (
      id: number,
      customerCode?: string,
    ) => Effect.Effect<ReadonlyArray<PriceIncreaseLetter>, NotFound>;
  }
>()("rl-one/quoting/PriceIncreaseRepo") {
  static readonly layer = Layer.effect(
    PriceIncreaseRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const transaction = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        sql.withTransaction(effect).pipe(Effect.catchTag("SqlError", Effect.die));

      const decodeIncreases = decodeRows(PriceIncrease);
      const decodeHeaders = decodeRows(Header);
      const decodeBooks = decodeRows(BookRow);
      const decodeBookChanges = decodeRows(BookChange);
      const decodeCounts = decodeRows(Count);
      const decodeAccounts = decodeRows(Account);
      const decodeBodies = decodeRows(
        Schema.Struct({ before: Schema.Unknown, after: Schema.Unknown }),
      );
      const decodeActors = decodeRows(Schema.Struct({ actor: Schema.NullOr(Schema.String) }));
      const decodeIds = decodeRows(Schema.Struct({ id: Schema.Int }));
      const decodeCodes = decodeRows(Schema.Struct({ code: Schema.String }));
      const decodeSupplierPcts = decodeRows(SupplierPct);
      const decodeSpend = decodeRows(SupplierSpend);
      const decodeImpact = decodeRows(ImpactBase);
      const decodeSettings = decodeRows(SettingsRow);
      const decodeWindow = decodeRows(WindowRow);
      const decodeLater = decodeRows(LaterRow);
      const decodeLetterHeads = decodeRows(LetterHead);
      const decodeLetterItems = decodeRows(LetterItemRow);

      const select = sql`
        SELECT pi.id, pi.kind, pi.name, pi.status, pi.effective_date::text AS "effectiveDate",
               pi.default_pct::float8 AS "defaultPct", pi.book_code AS "bookCode",
               pi.record_only AS "recordOnly", pi.include_setup AS "includeSetup", pi.notes,
               coalesce((
                 SELECT json_agg(json_build_object(
                          'customerCode', c.customer_code, 'customerName', cu.name,
                          'prospect', cu.account_type = 'prospect',
                          'pct', c.pct::float8, 'reason', c.reason)
                        ORDER BY cu.name, c.customer_code)
                 FROM price_increase_customers c JOIN customers cu ON cu.code = c.customer_code
                 WHERE c.increase_id = pi.id
               ), '[]'::json) AS customers,
               pi.grade_ids AS "gradeIds", pi.rounding, pi.style_no AS "styleNo",
               pi.product_type AS "productType", pi.spec_status AS "specStatus",
               pi.stocked_only AS "stockedOnly", pi.raised_before::text AS "raisedBefore",
               pi.include_prospects AS "includeProspects",
               pi.exclude_items AS "excludeItems", pi.exclude_grades AS "excludeGrades",
               pi.book_pending AS "bookPending",
               pi.applied_at AS "appliedAt", coalesce(au.name, pi.applied_by) AS "appliedBy",
               (pi.status = 'applied' AND pi.effective_date <= current_date) AS "inEffect",
               pi.created_at AS "createdAt"
        FROM price_increases pi LEFT JOIN auth_user au ON au.id = pi.applied_by
      `;

      const byId = (id: number) =>
        Effect.gen(function* () {
          const [row] = yield* decodeIncreases(sql`${select} WHERE pi.id = ${id}`);
          if (!row) return yield* new NotFound({ entity: "PriceIncrease", key: String(id) });
          return row;
        });

      /** The increase's own columns, locked until the transaction ends. */
      const lockHeader = (id: number) =>
        Effect.gen(function* () {
          const [row] = yield* decodeHeaders(sql`
            SELECT ${sql.literal(headerColumns)} FROM price_increases WHERE id = ${id} FOR UPDATE
          `);
          if (!row) return yield* new NotFound({ entity: "PriceIncrease", key: String(id) });
          return row;
        });

      /**
       * Joins the version `v` of spec `s` an increase goes by: the newest that can be ordered,
       * which order entry sells while a newer one is worked on, else the latest. An increase
       * of pending specs goes by the latest.
       */
      const joinVersion = (h: Header) =>
        h.specStatus === "pending"
          ? sql`JOIN spec_versions v ON v.spec_id = s.id AND v.version_no = s.latest_version`
          : sql`JOIN LATERAL (
              SELECT * FROM spec_versions o WHERE o.spec_id = s.id
              ORDER BY o.status IN ('approved', 'live') DESC, o.version_no DESC LIMIT 1
            ) v ON true`;

      /**
       * The limits on the specs a customer increase raises, for a spec `s` and its version
       * `v` (`joinVersion`), without the status limit (OrderlineBOX PCKm004: style, corrugated
       * or not, stocked specs, specs raised before a date).
       */
      const specLimits = (h: Header) =>
        sql.and([
          h.styleNo === null
            ? sql`true`
            : sql`EXISTS (SELECT 1 FROM styles st WHERE st.id = v.style_id AND st.style_no = ${h.styleNo})`,
          h.productType === "all"
            ? sql`true`
            : sql`${h.productType === "corrugated" ? sql`NOT` : sql``} EXISTS (
                SELECT 1 FROM styles st WHERE st.id = v.style_id AND st.non_corrugated)`,
          h.stockedOnly
            ? sql`EXISTS (SELECT 1 FROM parts sp
                          JOIN spec_versions sv ON sv.id = sp.spec_version_id
                          JOIN pallets pa ON pa.part_id = sp.id
                          WHERE sv.spec_id = s.id AND pa.quantity > 0)`
            : sql`true`,
          h.raisedBefore === null ? sql`true` : sql`s.created_at < ${h.raisedBefore}::date`,
        ]);

      /**
       * Whether the increase leaves spec `s` alone at its version `v`: the item is on the list,
       * or its board (a supplier's grade or a stock board) is of a grade on it.
       */
      const excluded = (h: Header) => {
        const items = h.excludeItems.length === 0 ? null : sql.in(h.excludeItems);
        const grades = h.excludeGrades.length === 0 ? null : sql.in(h.excludeGrades);
        return sql.or([
          items === null ? sql`false` : sql`s.item_no IN ${items}`,
          grades === null
            ? sql`false`
            : sql`EXISTS (SELECT 1 FROM materials m
                          WHERE m.grade IN ${grades}
                            AND (m.id = (SELECT sm.material_id FROM supplier_materials sm
                                         WHERE sm.id = v.supplier_material_id)
                                 OR m.id = (SELECT bd.material_id FROM parts bd
                                            WHERE bd.id = v.stock_board_part_id)))`,
        ]);
      };

      /** The spec statuses a customer increase raises the quoted breaks of. */
      const statusScope = (h: Header) =>
        h.specStatus === "live"
          ? sql`v.status = 'live'`
          : h.specStatus === "pending"
            ? sql`v.status IN ('pending', 'unapproved')`
            : sql`v.status IN ('live', 'approved')`;

      /** Every limit on the specs whose quantity breaks a customer increase raises. */
      const specScope = (h: Header) =>
        sql`(${statusScope(h)} AND ${specLimits(h)} AND NOT ${excluded(h)})`;

      const hasSpecLimits = (h: Header) =>
        h.styleNo !== null ||
        h.productType !== "all" ||
        h.stockedOnly ||
        h.raisedBefore !== null ||
        h.specStatus !== "current";

      /**
       * Which live customer price lists `cp` a customer increase raises. With no limits, every
       * one (as before). With any, only those whose part's spec passes them: a pending-only
       * increase raises no list (pending specs have never been ordered), a live-only one those
       * of specs whose version on sale is live, and a list for a part with no spec is left
       * alone. A list for an item or material left out is never raised.
       */
      const bandScope = (h: Header) => sql`(${bandLimits(h)} AND NOT ${bandExcluded(h)})`;

      const bandExcluded = (h: Header) =>
        h.excludeItems.length === 0 && h.excludeGrades.length === 0
          ? sql`false`
          : sql`EXISTS (
              SELECT 1 FROM parts xp
              LEFT JOIN spec_versions v ON v.id = xp.spec_version_id
              LEFT JOIN specs s ON s.id = v.spec_id
              LEFT JOIN materials xm ON xm.id = xp.material_id
              WHERE xp.id = cp.part_id
                AND (${excluded(h)}
                     OR ${
                       h.excludeGrades.length === 0
                         ? sql`false`
                         : sql`xm.grade IN ${sql.in(h.excludeGrades)}`
                     }))`;

      const bandLimits = (h: Header) =>
        !hasSpecLimits(h)
          ? sql`true`
          : h.specStatus === "pending"
            ? sql`false`
            : sql`EXISTS (
                SELECT 1 FROM parts bp
                JOIN spec_versions pv ON pv.id = bp.spec_version_id
                JOIN specs s ON s.id = pv.spec_id
                ${joinVersion(h)}
                WHERE bp.id = cp.part_id
                  AND ${h.specStatus === "live" ? sql`v.status = 'live'` : sql`true`}
                  AND ${specLimits(h)})`;

      /** A prospect among the customers of an increase that does not include prospects. */
      const prospectProblem = (h: Header) =>
        Effect.gen(function* () {
          if (h.includeProspects) return null;
          const rows = yield* decodeCodes(sql`
            SELECT c.customer_code AS code FROM price_increase_customers c
            JOIN customers cu ON cu.code = c.customer_code
            WHERE c.increase_id = ${h.id} AND cu.account_type = 'prospect'
            ORDER BY c.customer_code
          `);
          return rows.length === 0
            ? null
            : `Tick "Include prospects" to cover prospects: ${rows.map((r) => r.code).join(", ")}`;
        });

      const stateError = (h: Header, message: string) =>
        new InvalidState({ entity: "PriceIncrease", key: String(h.id), message });

      // -- Reading ----------------------------------------------------------------------

      const list = Effect.fn("PriceIncreaseRepo.list")(function* (filter: PriceIncreaseFilter) {
        return yield* decodeIncreases(sql`
          ${select}
          WHERE ${filter.kind === undefined ? sql`true` : sql`pi.kind = ${filter.kind}`}
          ORDER BY pi.effective_date DESC, pi.id DESC
        `);
      });

      // -- Drafts -----------------------------------------------------------------------

      const save = Effect.fn("PriceIncreaseRepo.save")(function* (input: SavePriceIncreaseInput) {
        const name = input.name.trim();
        if (name === "") {
          return yield* new ValidationFailed({ message: "Enter a name for the price increase" });
        }
        const defaultProblem = pctProblem(input.defaultPct, "Increase");
        if (defaultProblem) return yield* new ValidationFailed({ message: defaultProblem });
        const supplier = input.kind === "supplier";
        const bookCode = supplier ? (input.bookCode ?? null) : null;
        if (supplier && bookCode === null) {
          return yield* new ValidationFailed({
            message: "A supplier increase needs the price book it raises",
          });
        }
        const customers = supplier ? [] : (input.customers ?? []);
        const codes = customers.map((c) => c.customerCode);
        if (new Set(codes).size !== codes.length) {
          return yield* new ValidationFailed({ message: "A customer is listed twice" });
        }
        for (const c of customers) {
          const problem = pctProblem(c.pct, c.customerCode);
          if (problem) return yield* new ValidationFailed({ message: problem });
        }
        const missing = customers.filter(
          (c) => differs(c.pct, input.defaultPct) && c.reason.trim() === "",
        );
        if (missing.length > 0) {
          return yield* new ValidationFailed({
            message: `Give a reason for every customer not at the default %: ${missing
              .map((c) => c.customerCode)
              .join(", ")}`,
          });
        }

        const gradeIds = supplier ? [...new Set(input.gradeIds ?? [])] : [];
        const includeSetup = supplier ? (input.includeSetup ?? false) : false;
        if (gradeIds.length > 0 && includeSetup) {
          return yield* new ValidationFailed({
            message:
              "Set-up charges belong to the whole book: raise every grade to include them, or leave them out",
          });
        }
        const styleNo = supplier ? null : input.styleNo?.trim().toUpperCase() || null;
        const includeProspects = supplier ? false : (input.includeProspects ?? false);

        const listed = (values: ReadonlyArray<string> | undefined) =>
          supplier ? [] : [...new Set((values ?? []).map((v) => v.trim()).filter((v) => v !== ""))];
        const excludeItems = listed(input.excludeItems?.map((v) => v.toUpperCase()));
        const excludeGrades = listed(input.excludeGrades);

        const createdBy = yield* actorId;
        const id = yield* transaction(
          Effect.gen(function* () {
            if (bookCode !== null) {
              const [book] = yield* decodeBooks(sql`
                SELECT code, name, supplier_code AS "supplierCode", body
                FROM board_price_books WHERE code = ${bookCode}
              `);
              if (!book) {
                return yield* new UnknownReference({ field: "bookCode", value: bookCode });
              }
              const inBook = new Set(gradeRows(book.body).map((g) => g.id));
              const unknownGrade = gradeIds.find((g) => !inBook.has(g));
              if (unknownGrade !== undefined) {
                return yield* new UnknownReference({ field: "gradeIds", value: unknownGrade });
              }
            }
            if (styleNo !== null) {
              const style = yield* decodeCounts(
                sql`SELECT count(*)::int AS n FROM styles WHERE style_no = ${styleNo}`,
              );
              if (style[0]!.n === 0) {
                return yield* new UnknownReference({ field: "styleNo", value: styleNo });
              }
            }
            if (excludeItems.length > 0) {
              const found = yield* decodeCodes(
                sql`SELECT item_no AS code FROM specs WHERE item_no IN ${sql.in(excludeItems)}`,
              );
              const known = new Set(found.map((r) => r.code));
              const unknown = excludeItems.find((i) => !known.has(i));
              if (unknown !== undefined) {
                return yield* new UnknownReference({ field: "excludeItems", value: unknown });
              }
            }
            if (excludeGrades.length > 0) {
              const found = yield* decodeCodes(
                sql`SELECT DISTINCT grade AS code FROM materials WHERE grade IN ${sql.in(excludeGrades)}`,
              );
              const known = new Set(found.map((r) => r.code));
              const unknown = excludeGrades.find((g) => !known.has(g));
              if (unknown !== undefined) {
                return yield* new UnknownReference({ field: "excludeGrades", value: unknown });
              }
            }
            if (Arr.isReadonlyArrayNonEmpty(codes)) {
              const accounts = yield* decodeAccounts(
                sql`SELECT code, account_type AS "accountType" FROM customers WHERE ${sql.in("code", codes)}`,
              );
              const found = new Map(accounts.map((r) => [r.code, r.accountType]));
              const unknown = codes.find((c) => !found.has(c));
              if (unknown !== undefined) {
                return yield* new UnknownReference({ field: "customerCode", value: unknown });
              }
              const prospects = codes.filter((c) => found.get(c) === "prospect");
              if (prospects.length > 0 && !includeProspects) {
                return yield* new ValidationFailed({
                  message: `Tick "Include prospects" to cover prospects: ${prospects.join(", ")}`,
                });
              }
            }
            const columns = {
              kind: input.kind,
              name,
              effective_date: input.effectiveDate,
              default_pct: input.defaultPct,
              book_code: bookCode,
              record_only: input.recordOnly ?? false,
              include_setup: includeSetup,
              notes: input.notes ?? "",
              grade_ids: gradeIds,
              rounding: supplier ? (input.rounding ?? "none") : "none",
              style_no: styleNo,
              product_type: supplier ? "all" : (input.productType ?? "all"),
              spec_status: supplier ? "current" : (input.specStatus ?? "current"),
              stocked_only: supplier ? false : (input.stockedOnly ?? false),
              raised_before: supplier ? null : (input.raisedBefore ?? null),
              include_prospects: includeProspects,
              exclude_items: excludeItems,
              exclude_grades: excludeGrades,
            };
            let id: number;
            if (input.id !== undefined) {
              const header = yield* lockHeader(input.id);
              if (header.status !== "draft") {
                return yield* stateError(
                  header,
                  "An applied increase cannot be changed; undo it first",
                );
              }
              id = header.id;
              // Somebody else saved the draft since this one was opened: refuse to undo that,
              // unless it is this same save sent again after a lost answer.
              if (input.seen !== undefined) {
                const now = draftKey(yield* byId(id));
                if (now !== draftKey(input.seen) && now !== draftKey(input)) {
                  return yield* stateError(
                    header,
                    "Someone else changed this draft since you opened it, so yours was not saved. Note your changes, then press Discard to see theirs",
                  );
                }
              }
              yield* sql`UPDATE price_increases SET ${sql.update(columns)} WHERE id = ${id}`.pipe(
                Effect.orDie,
              );
              yield* sql`DELETE FROM price_increase_customers WHERE increase_id = ${id}`.pipe(
                Effect.orDie,
              );
            } else {
              const [row] = yield* decodeIds(sql`
                INSERT INTO price_increases ${sql.insert({ ...columns, created_by: createdBy })}
                RETURNING id
              `);
              id = row!.id;
            }
            const rows: Array<Record<string, unknown>> = customers.map((c) => ({
              increase_id: id,
              customer_code: c.customerCode,
              pct: c.pct,
              reason: differs(c.pct, input.defaultPct) ? c.reason.trim() : "",
            }));
            if (Arr.isReadonlyArrayNonEmpty(rows)) {
              yield* sql`INSERT INTO price_increase_customers ${sql.insert(rows)}`.pipe(
                Effect.orDie,
              );
            }
            return id;
          }),
        );
        return yield* byId(id);
      });

      const remove = Effect.fn("PriceIncreaseRepo.remove")(function* (id: number) {
        yield* transaction(
          Effect.gen(function* () {
            const header = yield* lockHeader(id);
            if (header.status !== "draft") {
              return yield* stateError(
                header,
                "An applied increase cannot be deleted; undo it first",
              );
            }
            yield* sql`DELETE FROM price_increases WHERE id = ${id}`.pipe(Effect.orDie);
          }),
        );
      });

      // -- Impact -----------------------------------------------------------------------

      const fxUSDCAD = Effect.gen(function* () {
        const [row] = yield* decodeSettings(sql`SELECT value FROM quoting_settings WHERE id = 1`);
        return quotingSettings(row?.value).fxUSDCAD;
      });

      /**
       * Board bought per supplier in the last 12 months, CAD: goods received on board purchase
       * orders, valued at the order line's price (per MSF, per ton or per unit, less discount), US$
       * orders at the quoting FX rate.
       */
      const boardSpend = (fx: number, supplierCode?: string) =>
        Effect.gen(function* () {
          const rows = yield* decodeSpend(sql`
            SELECT po.supplier_code AS "supplierCode",
                   sum(round((CASE WHEN l.price_basis = 'per_msf'
                                   THEN r.quantity * l.sheet_ft2 / 1000 * l.price
                                   WHEN l.price_basis = 'per_ton'
                                   THEN r.quantity / 2000 * l.price
                                   ELSE purchase_value(r.quantity, l.price, l.unit_code) END)
                             * (1 - l.discount_pct / 100), 2)
                       * CASE WHEN po.currency_code = 'USD' THEN ${fx}::numeric ELSE 1 END
                   )::float8 AS spend
            FROM goods_receipt_lines r
            JOIN goods_receipts g ON g.grn_no = r.grn_no
            JOIN purchase_order_lines l ON l.id = r.po_line_id
            JOIN purchase_orders po ON po.po_no = l.po_no
            WHERE po.type = 'board' AND g.cancelled_at IS NULL
              AND g.received_on > current_date - 365 AND g.received_on <= current_date
              AND ${supplierCode === undefined ? sql`true` : sql`po.supplier_code = ${supplierCode}`}
            GROUP BY po.supplier_code
          `);
          return new Map(rows.map((r) => [r.supplierCode, r.spend]));
        });

      /**
       * The board cost a customer increase answers. Method (rl-erp's impact check, on RL One's
       * data): the supplier increases applied or recorded (`recordOnly`) with an effective date
       * after the last customer increase applied before this one (or, with none, in the last
       * 12 months) up to this one's effective date (or today, if later), compounded per
       * supplier, times what that supplier's board cost us in the last 12 months.
       */
      const boardCostIncrease = (h: Header, fx: number) =>
        Effect.gen(function* () {
          if (h.kind === "supplier") {
            const [book] = yield* decodeBooks(sql`
              SELECT code, name, supplier_code AS "supplierCode", body
              FROM board_price_books WHERE code = ${h.bookCode}
            `);
            if (!book?.supplierCode) return 0;
            const spend = yield* boardSpend(fx, book.supplierCode);
            const bought = spend.get(book.supplierCode) ?? 0;
            return r2((bought * h.defaultPct) / 100);
          }
          const [window] = yield* decodeWindow(sql`
            SELECT coalesce((
                     SELECT max(effective_date) FROM price_increases
                     WHERE kind = 'customer' AND status = 'applied' AND id <> ${h.id}
                       AND effective_date < ${h.effectiveDate}::date
                   ), current_date - 365)::text AS "fromDate",
                   greatest(current_date, ${h.effectiveDate}::date)::text AS "toDate"
          `);
          const increases = yield* decodeSupplierPcts(sql`
            SELECT b.supplier_code AS "supplierCode", pi.default_pct::float8 AS pct
            FROM price_increases pi JOIN board_price_books b ON b.code = pi.book_code
            WHERE pi.kind = 'supplier' AND pi.status = 'applied' AND b.supplier_code IS NOT NULL
              AND pi.effective_date > ${window!.fromDate}::date
              AND pi.effective_date <= ${window!.toDate}::date
          `);
          if (increases.length === 0) return 0;
          const spend = yield* boardSpend(fx);
          const factor = new Map<string, number>();
          for (const i of increases) {
            factor.set(i.supplierCode, (factor.get(i.supplierCode) ?? 1) * (1 + i.pct / 100));
          }
          let total = 0;
          for (const [supplierCode, f] of factor) total += (spend.get(supplierCode) ?? 0) * (f - 1);
          return r2(total);
        });

      /**
       * A supplier increase's grade prices before and after: for a draft, what applying it now
       * would set; once applied, the book before it and what it set. Only the grades it
       * changes; nothing for a record-only increase.
       */
      const bookPreview = (h: Header) =>
        Effect.gen(function* () {
          const none = {
            tierLabels: [] as Array<string>,
            grades: [] as Array<PriceIncreaseGradeChange>,
          };
          if (h.kind !== "supplier" || h.recordOnly) return none;
          let before: unknown;
          let after: unknown;
          if (h.status === "applied" && !h.bookPending) {
            const [row] = yield* decodeBodies(sql`
              SELECT hist.body AS "before", ch.new_body AS "after"
              FROM price_increase_changes ch
              JOIN board_price_book_history hist ON hist.id = ch.book_history_id
              WHERE ch.increase_id = ${h.id} AND ch.target = 'price_book'
            `);
            if (!row) return none;
            before = row.before;
            after = row.after;
          } else {
            const [book] = yield* decodeBooks(sql`
              SELECT code, name, supplier_code AS "supplierCode", body
              FROM board_price_books WHERE code = ${h.bookCode}
            `);
            if (!book) return none;
            before = book.body;
            after = raiseBookBody(book.body, h.defaultPct, h.includeSetup, {
              gradeIds: h.gradeIds,
              rounding: h.rounding,
            });
          }
          const raised = new Map(gradeRows(after).map((g) => [g.id, g.prices]));
          const grades = gradeRows(before).flatMap((g) => {
            const newPrices = raised.get(g.id) ?? g.prices;
            const changed = newPrices.some((p, i) => p !== (g.prices[i] ?? null));
            return changed
              ? [
                  new PriceIncreaseGradeChange({
                    gradeId: g.id,
                    label: g.label,
                    oldPrices: g.prices,
                    newPrices,
                  }),
                ]
              : [];
          });
          return { tierLabels: tierLabels(before), grades };
        });

      const impact = Effect.fn("PriceIncreaseRepo.impact")(function* (id: number) {
        const [header] = yield* decodeHeaders(sql`
          SELECT ${sql.literal(headerColumns)} FROM price_increases WHERE id = ${id}
        `);
        if (!header) return yield* new NotFound({ entity: "PriceIncrease", key: String(id) });
        const fx = yield* fxUSDCAD;
        // With limits, only the goods of the items they let through bring anything in.
        const goods =
          hasSpecLimits(header) || header.excludeItems.length + header.excludeGrades.length > 0
            ? sql`
              SELECT coalesce(sum(l.goods_value), 0) AS goods
              FROM invoice_lines l
              JOIN parts p ON p.id = l.part_id
              JOIN spec_versions pv ON pv.id = p.spec_version_id
              JOIN specs s ON s.id = pv.spec_id
              ${joinVersion(header)}
              WHERE l.invoice_id = i.id AND NOT l.is_charge
                AND NOT s.archived AND ${specScope(header)}`
            : sql`SELECT i.goods_total AS goods`;
        const base =
          header.kind === "supplier"
            ? []
            : yield* decodeImpact(sql`
                WITH sales AS (
                  SELECT i.customer_code,
                         sum(CASE WHEN i.type = 'credit_note' THEN -g.goods ELSE g.goods END
                             * CASE WHEN i.currency_code = 'USD'
                                    THEN coalesce(i.exchange_rate, ${fx}::numeric)
                                    ELSE 1 END) AS total
                  FROM invoices i
                  JOIN price_increase_customers c
                    ON c.customer_code = i.customer_code AND c.increase_id = ${id}
                  CROSS JOIN LATERAL (${goods}) g
                  WHERE i.status <> 'void'
                    AND i.invoice_date > current_date - 365 AND i.invoice_date <= current_date
                  GROUP BY i.customer_code
                ),
                live_specs AS (
                  SELECT s.customer_code, count(*)::int AS n
                  FROM specs s
                  JOIN price_increase_customers c
                    ON c.customer_code = s.customer_code AND c.increase_id = ${id}
                  ${joinVersion(header)}
                  WHERE NOT s.archived AND ${specScope(header)}
                    AND EXISTS (SELECT 1 FROM spec_qty_breaks b
                                WHERE b.spec_version_id = v.id AND b.price_each IS NOT NULL)
                  GROUP BY s.customer_code
                )
                SELECT c.customer_code AS "customerCode", cu.name AS "customerName",
                       c.pct::float8 AS pct,
                       coalesce(sa.total, 0)::float8 AS "annualSales",
                       coalesce(ls.n, 0)::int AS "specCount"
                FROM price_increase_customers c
                JOIN customers cu ON cu.code = c.customer_code
                LEFT JOIN sales sa ON sa.customer_code = c.customer_code
                LEFT JOIN live_specs ls ON ls.customer_code = c.customer_code
                WHERE c.increase_id = ${id}
              `);
        const rows = base
          .map(
            (r) =>
              new PriceIncreaseImpactRow({
                ...r,
                annualSales: r2(r.annualSales),
                revenueIncrease: r2((r.annualSales * r.pct) / 100),
              }),
          )
          .sort(
            (a, b) => b.annualSales - a.annualSales || a.customerName.localeCompare(b.customerName),
          );
        const book = yield* bookPreview(header);
        return new PriceIncreaseImpact({
          increaseId: id,
          rows,
          tierLabels: book.tierLabels,
          grades: book.grades,
          totalRevenueIncrease: r2(rows.reduce((t, r) => t + r.revenueIncrease, 0)),
          boardCostIncrease: yield* boardCostIncrease(header, fx),
        });
      });

      // -- Apply ------------------------------------------------------------------------

      /** Raises the increase's book, keeping what it replaces. */
      const applySupplier = (h: Header, by: string | null) =>
        Effect.gen(function* () {
          if (h.recordOnly) return;
          if (!differs(h.defaultPct, 0)) {
            return yield* new ValidationFailed({ message: "Enter the increase %" });
          }
          const [book] = yield* decodeBooks(sql`
            SELECT code, name, supplier_code AS "supplierCode", body
            FROM board_price_books WHERE code = ${h.bookCode} FOR UPDATE
          `);
          if (!book) return yield* new NotFound({ entity: "PriceBook", key: String(h.bookCode) });
          const [history] = yield* decodeIds(sql`
            INSERT INTO board_price_book_history (book_code, effective_date, body, reason, created_by)
            SELECT code, effective_date, body, ${reasonFor(h.name)}, ${by}
            FROM board_price_books WHERE code = ${book.code}
            RETURNING id
          `);
          const raised = JSON.stringify(
            raiseBookBody(book.body, h.defaultPct, h.includeSetup, {
              gradeIds: h.gradeIds,
              rounding: h.rounding,
            }),
          );
          yield* sql`
            UPDATE board_price_books
            SET body = ${raised}::jsonb, effective_date = ${h.effectiveDate}::date,
                updated_at = now(), updated_by = ${by}
            WHERE code = ${book.code}
          `.pipe(Effect.orDie);
          yield* sql`
            INSERT INTO price_increase_changes (increase_id, target, book_code, book_history_id, new_body)
            VALUES (${h.id}, 'price_book', ${book.code}, ${history!.id}, ${raised}::jsonb)
          `.pipe(Effect.orDie);
        });

      /**
       * A changed deliver-to price is no longer the one approved against cost, as after an edit
       * (`CustomerPriceRepo.setBands`): a recost would pass the same cost rise on again.
       */
      const clearApprovals = (h: Header) =>
        sql`
          UPDATE customer_prices SET prices_approved_at = NULL, prices_approved_by = NULL
          WHERE prices_approved_at IS NOT NULL
            AND id IN (SELECT customer_price_id FROM price_increase_changes
                       WHERE increase_id = ${h.id} AND target = 'customer_band')
        `.pipe(Effect.orDie);

      const applyCustomer = (h: Header, by: string) =>
        Effect.gen(function* () {
          const [covered] = yield* decodeCounts(sql`
            SELECT count(*)::int AS n FROM price_increase_customers WHERE increase_id = ${h.id}
          `);
          if (covered!.n === 0) {
            return yield* new ValidationFailed({
              message: "Add the customers the increase covers",
            });
          }
          const [unexplained] = yield* decodeCounts(sql`
            SELECT count(*)::int AS n FROM price_increase_customers c
            JOIN price_increases pi ON pi.id = c.increase_id
            WHERE c.increase_id = ${h.id} AND c.pct <> pi.default_pct AND btrim(c.reason) = ''
          `);
          if (unexplained!.n > 0) {
            return yield* new ValidationFailed({
              message: "Give a reason for every customer not at the default %",
            });
          }
          const prospects = yield* prospectProblem(h);
          if (prospects !== null) return yield* new ValidationFailed({ message: prospects });
          // Record only: an increase the prices already include (one from before RL One).
          // It changes no price, so it has no place in `price_on`'s date order.
          if (h.recordOnly) return;
          // Increases take effect in date order: `price_on` reads them that way.
          const later = yield* decodeLater(sql`
            SELECT pi.name, pi.effective_date::text AS "effectiveDate", c.customer_code AS "customerCode"
            FROM price_increases pi
            JOIN price_increase_customers c ON c.increase_id = pi.id
            JOIN price_increase_customers mine
              ON mine.customer_code = c.customer_code AND mine.increase_id = ${h.id}
            WHERE pi.kind = 'customer' AND pi.status = 'applied' AND pi.id <> ${h.id}
              AND NOT pi.record_only AND c.pct <> 0 AND mine.pct <> 0
              AND pi.effective_date > ${h.effectiveDate}::date
            ORDER BY pi.effective_date DESC, c.customer_code
            LIMIT 1
          `);
          const [clash] = later;
          if (clash) {
            return yield* stateError(
              h,
              `"${clash.name}" is approved for ${clash.customerCode} from ${dateText(clash.effectiveDate)}, after this increase's date; undo it first or give this one a date on or after it`,
            );
          }
          // Spec quantity breaks: the version on sale, and with it any newer one being worked
          // on, whose breaks started as its copy. One priced again since is not raised twice.
          const newBreak = sql.literal(
            raisedSql("b.price_each", "rv.price_unit_code", "b.quantity"),
          );
          yield* sql`
            WITH raised AS (
              SELECT b.spec_version_id, b.seq, s.customer_code, b.price_each AS old_price,
                     b.markup_pct AS old_markup, b.total_cost_per_1000 AS cost,
                     ${newBreak} AS new_price
              FROM specs s
              ${joinVersion(h)}
              JOIN price_increase_customers c
                ON c.customer_code = s.customer_code AND c.increase_id = ${h.id}
              JOIN spec_versions rv ON rv.spec_id = s.id
                AND (rv.id = v.id
                     OR rv.version_no > v.version_no AND rv.status IN ('pending', 'unapproved'))
              JOIN spec_qty_breaks b ON b.spec_version_id = rv.id
              WHERE NOT s.archived AND ${specScope(h)}
                AND (rv.id = v.id
                     OR EXISTS (SELECT 1 FROM spec_qty_breaks sold
                                WHERE sold.spec_version_id = v.id AND sold.quantity = b.quantity
                                  AND sold.price_each = b.price_each))
                AND b.price_each IS NOT NULL AND c.pct <> 0
              ORDER BY b.spec_version_id, b.seq
              FOR UPDATE OF b
            ), changes AS (
              INSERT INTO price_increase_changes (increase_id, target, customer_code, spec_version_id,
                                                  seq, old_price, new_price, old_markup_pct,
                                                  new_markup_pct)
              SELECT ${h.id}, 'spec_break', customer_code, spec_version_id, seq, old_price, new_price,
                     old_markup,
                     CASE WHEN cost > 0
                          THEN LEAST(999999.99, GREATEST(-999999.99, round((new_price / (cost / 1000) - 1) * 100, 2)))
                          ELSE old_markup END
              FROM raised WHERE new_price <> old_price
              RETURNING spec_version_id, seq, new_price, new_markup_pct
            )
            UPDATE spec_qty_breaks b
            SET price_each = ch.new_price, markup_pct = ch.new_markup_pct
            FROM changes ch
            WHERE b.spec_version_id = ch.spec_version_id AND b.seq = ch.seq
          `.pipe(Effect.orDie);
          // Customer price bands of live customer prices, with their price history.
          const newBand = sql.literal(raisedSql("bd.price_each", BAND_UNIT, "bd.from_qty"));
          yield* sql`
            WITH raised AS (
              SELECT bd.customer_price_id, bd.from_qty, cp.customer_code,
                     bd.price_each AS old_price, ${newBand} AS new_price
              FROM customer_price_bands bd
              JOIN customer_prices cp ON cp.id = bd.customer_price_id
              JOIN price_increase_customers c
                ON c.customer_code = cp.customer_code AND c.increase_id = ${h.id}
              WHERE cp.live AND c.pct <> 0 AND ${bandScope(h)}
              ORDER BY bd.customer_price_id, bd.from_qty
              FOR UPDATE OF bd
            ), changes AS (
              INSERT INTO price_increase_changes (increase_id, target, customer_code,
                                                  customer_price_id, from_qty, old_price, new_price)
              SELECT ${h.id}, 'customer_band', customer_code, customer_price_id, from_qty,
                     old_price, new_price
              FROM raised WHERE new_price <> old_price
              RETURNING customer_price_id, from_qty, old_price, new_price
            ), history AS (
              INSERT INTO customer_price_history (customer_price_id, from_qty, old_price, new_price,
                                                  reason, created_by)
              SELECT customer_price_id, from_qty, old_price, new_price, ${reasonFor(h.name)}, ${by}
              FROM changes
            )
            UPDATE customer_price_bands bd SET price_each = ch.new_price, approved_cost_each = NULL
            FROM changes ch
            WHERE bd.customer_price_id = ch.customer_price_id AND bd.from_qty = ch.from_qty
          `.pipe(Effect.orDie);
          yield* clearApprovals(h);
        });

      const apply = Effect.fn("PriceIncreaseRepo.apply")(function* (id: number) {
        const by = yield* actorId;
        yield* transaction(
          Effect.gen(function* () {
            const h = yield* lockHeader(id);
            if (h.status !== "draft")
              return yield* stateError(h, "The increase is already applied");
            // A supplier's prices start on their date: until then only the approval is kept.
            const waits =
              h.kind === "supplier" && !h.recordOnly && h.effectiveDate > businessDate();
            if (waits && !differs(h.defaultPct, 0)) {
              return yield* new ValidationFailed({ message: "Enter the increase %" });
            }
            if (h.kind === "customer") yield* applyCustomer(h, by);
            else if (!waits) yield* applySupplier(h, by);
            yield* sql`
              UPDATE price_increases SET status = 'applied', applied_at = now(), applied_by = ${by},
                                         book_pending = ${waits}
              WHERE id = ${id}
            `.pipe(Effect.orDie);
          }),
        );
        return yield* byId(id);
      });

      const applyDue = Effect.fn("PriceIncreaseRepo.applyDue")(function* (day: string) {
        return yield* transaction(
          Effect.gen(function* () {
            const due = yield* decodeHeaders(sql`
              SELECT ${sql.literal(headerColumns)} FROM price_increases
              WHERE book_pending AND effective_date <= ${day}::date
              ORDER BY effective_date, id FOR UPDATE
            `);
            for (const h of due) {
              const [by] = yield* decodeActors(
                sql`SELECT applied_by AS actor FROM price_increases WHERE id = ${h.id}`,
              );
              yield* applySupplier(h, by?.actor ?? null).pipe(Effect.orDie);
              yield* sql`UPDATE price_increases SET book_pending = false WHERE id = ${h.id}`.pipe(
                Effect.orDie,
              );
            }
            return due.length;
          }),
        );
      });

      // -- Undo -------------------------------------------------------------------------

      const undoSupplier = (h: Header, by: string) =>
        Effect.gen(function* () {
          if (h.recordOnly || h.bookPending) return;
          const [change] = yield* decodeBookChanges(sql`
            SELECT ch.book_code AS "bookCode", ch.book_history_id AS "bookHistoryId",
                   (b.body = ch.new_body AND b.effective_date = ${h.effectiveDate}::date) AS unchanged,
                   EXISTS (SELECT 1 FROM price_increase_changes later
                           WHERE later.target = 'price_book'
                             AND later.book_code = ch.book_code
                             AND later.id > ch.id) AS "laterApplied"
            FROM price_increase_changes ch
            JOIN board_price_books b ON b.code = ch.book_code
            WHERE ch.increase_id = ${h.id} AND ch.target = 'price_book'
            FOR UPDATE OF b
          `);
          if (!change || change.bookHistoryId === null) {
            return yield* stateError(h, "The book's previous prices are no longer on record");
          }
          if (!change.unchanged || change.laterApplied) {
            return yield* stateError(
              h,
              `The ${change.bookCode} price book has changed since this increase was applied; restore an earlier version from its history instead`,
            );
          }
          yield* sql`
            INSERT INTO board_price_book_history (book_code, effective_date, body, reason, created_by)
            SELECT code, effective_date, body, ${undoReasonFor(h.name)}, ${by}
            FROM board_price_books WHERE code = ${change.bookCode}
          `.pipe(Effect.orDie);
          yield* sql`
            UPDATE board_price_books b
            SET body = hist.body, effective_date = hist.effective_date, updated_at = now(),
                updated_by = ${by}
            FROM board_price_book_history hist
            WHERE hist.id = ${change.bookHistoryId} AND b.code = ${change.bookCode}
          `.pipe(Effect.orDie);
        });

      const undoCustomer = (h: Header, by: string) =>
        Effect.gen(function* () {
          // Lock everything the increase changed, then refuse if any of it moved since.
          yield* sql`
            SELECT 1 FROM spec_qty_breaks b
            JOIN price_increase_changes ch
              ON b.spec_version_id = ch.spec_version_id AND b.seq = ch.seq
            WHERE ch.increase_id = ${h.id} AND ch.target = 'spec_break'
            ORDER BY b.spec_version_id, b.seq
            FOR UPDATE OF b
          `.pipe(Effect.orDie);
          yield* sql`
            SELECT 1 FROM customer_price_bands bd
            JOIN price_increase_changes ch
              ON bd.customer_price_id = ch.customer_price_id AND bd.from_qty = ch.from_qty
            WHERE ch.increase_id = ${h.id} AND ch.target = 'customer_band'
            ORDER BY bd.customer_price_id, bd.from_qty
            FOR UPDATE OF bd
          `.pipe(Effect.orDie);
          const [moved] = yield* decodeCounts(sql`
            SELECT (
              (SELECT count(*)
               FROM price_increase_changes ch
               LEFT JOIN spec_qty_breaks b
                 ON b.spec_version_id = ch.spec_version_id AND b.seq = ch.seq
               LEFT JOIN spec_versions v ON v.id = ch.spec_version_id
               WHERE ch.increase_id = ${h.id} AND ch.target = 'spec_break'
                 AND (b.spec_version_id IS NULL
                      OR b.price_each IS DISTINCT FROM ch.new_price
                      OR b.markup_pct IS DISTINCT FROM ch.new_markup_pct
                      -- A version made since that does not carry the increase (a won requote,
                      -- say) may be priced on it, and undo could not put that back.
                      OR EXISTS (SELECT 1 FROM spec_versions nv
                                 JOIN price_increases pi ON pi.id = ch.increase_id
                                 WHERE nv.spec_id = v.spec_id AND nv.version_no > v.version_no
                                   AND nv.created_at > pi.applied_at
                                   AND NOT EXISTS (SELECT 1 FROM price_increase_changes nc
                                                   WHERE nc.increase_id = ch.increase_id
                                                     AND nc.spec_version_id = nv.id))))
              + (SELECT count(*)
                 FROM price_increase_changes ch
                 LEFT JOIN customer_price_bands bd
                   ON bd.customer_price_id = ch.customer_price_id AND bd.from_qty = ch.from_qty
                 WHERE ch.increase_id = ${h.id} AND ch.target = 'customer_band'
                   AND bd.price_each IS DISTINCT FROM ch.new_price)
            )::int AS n
          `);
          if (moved!.n > 0) {
            return yield* stateError(
              h,
              `${moved!.n} of the prices it raised ${moved!.n === 1 ? "has" : "have"} changed since (a later increase, a price edit or a new item version that does not carry it), so it cannot be undone`,
            );
          }
          yield* sql`
            UPDATE spec_qty_breaks b
            SET price_each = ch.old_price, markup_pct = ch.old_markup_pct
            FROM price_increase_changes ch
            WHERE ch.increase_id = ${h.id} AND ch.target = 'spec_break'
              AND b.spec_version_id = ch.spec_version_id AND b.seq = ch.seq
          `.pipe(Effect.orDie);
          yield* sql`
            WITH restored AS (
              UPDATE customer_price_bands bd SET price_each = ch.old_price, approved_cost_each = NULL
              FROM price_increase_changes ch
              WHERE ch.increase_id = ${h.id} AND ch.target = 'customer_band'
                AND bd.customer_price_id = ch.customer_price_id AND bd.from_qty = ch.from_qty
              RETURNING bd.customer_price_id, bd.from_qty, ch.new_price, ch.old_price
            )
            INSERT INTO customer_price_history (customer_price_id, from_qty, old_price, new_price,
                                                reason, created_by)
            SELECT customer_price_id, from_qty, new_price, old_price, ${undoReasonFor(h.name)}, ${by}
            FROM restored
          `.pipe(Effect.orDie);
          yield* clearApprovals(h);
          // Open orders entered before it and raised to it since (`OpenOrderIncreases`) go back
          // too, unless priced again: what has shipped stays billed as it was.
          yield* sql`
            WITH put_back AS (
              UPDATE sales_order_lines l
              SET price = l.pre_increase_price, price_increase_id = NULL, pre_increase_price = NULL
              FROM sales_orders so, price_increases i
              WHERE so.order_no = l.order_no AND i.id = ${h.id} AND l.price_increase_id = i.id
                AND l.status = 'open' AND l.pre_increase_price IS NOT NULL
                AND (so.order_date < i.effective_date OR l.created_at < i.applied_at)
              RETURNING l.order_no
            )
            UPDATE sales_orders SET updated_at = now()
            WHERE order_no IN (SELECT order_no FROM put_back)
          `.pipe(Effect.orDie);
        });

      const undo = Effect.fn("PriceIncreaseRepo.undo")(function* (id: number) {
        const by = yield* actorId;
        yield* transaction(
          Effect.gen(function* () {
            const h = yield* lockHeader(id);
            if (h.status !== "applied") return yield* stateError(h, "The increase is not applied");
            if (h.kind === "supplier") yield* undoSupplier(h, by);
            else yield* undoCustomer(h, by);
            yield* sql`DELETE FROM price_increase_changes WHERE increase_id = ${id}`.pipe(
              Effect.orDie,
            );
            yield* sql`
              UPDATE price_increases SET status = 'draft', applied_at = NULL, applied_by = NULL,
                                         book_pending = false
              WHERE id = ${id}
            `.pipe(Effect.orDie);
          }),
        );
        return yield* byId(id);
      });

      // -- Letters ----------------------------------------------------------------------

      /** Spec and part columns of a letter item, for `spec_versions v`, `specs s`. */
      const partNo = `item_number(s.item_no, v.version_no)`;

      /**
       * Each price the increase changed (approved) or would change now (draft), per
       * customer: the quoted breaks of their live and approved specs, then their price bands.
       * Per piece, bands in their list's currency and breaks in Canadian dollars. A spec shows
       * the version that was on sale when the increase was approved, not a newer one or a copy
       * that carries the increase as well.
       */
      const letterItems = (h: Header, customerCode: string | undefined) => {
        const only =
          customerCode === undefined ? sql`true` : sql`x."customerCode" = ${customerCode}`;
        if (h.status === "applied") {
          return decodeLetterItems(sql`
            SELECT * FROM (
              SELECT ch.customer_code AS "customerCode", s.id AS "specId",
                     p.part_no AS "partNo", s.item_no AS "specNo",
                     coalesce(nullif(cp.description, ''), nullif(p.description, ''), v.description, '')
                       || coalesce(', delivered to ' || da.name, '') AS description,
                     coalesce(nullif(cp.customer_part_no, ''), v.customer_ref, '') AS "customerRef",
                     'band' AS basis, ch.from_qty::float8 AS quantity,
                     ch.old_price::float8 AS "oldPrice", ch.new_price::float8 AS "newPrice",
                     cp.currency_code AS "currencyCode",
                     coalesce(v.price_unit_code, p.unit_code) AS "priceUnitCode"
              FROM price_increase_changes ch
              JOIN customer_prices cp ON cp.id = ch.customer_price_id
              JOIN parts p ON p.id = cp.part_id
              LEFT JOIN delivery_addresses da ON da.id = cp.delivery_address_id
              LEFT JOIN spec_versions v ON v.id = p.spec_version_id
              LEFT JOIN specs s ON s.id = v.spec_id
              WHERE ch.increase_id = ${h.id} AND ch.target = 'customer_band'
              UNION ALL
              SELECT ch.customer_code, s.id, ${sql.literal(partNo)}, s.item_no, v.description,
                     v.customer_ref, 'break', b.quantity::float8, ch.old_price::float8,
                     ch.new_price::float8, ${HOME_CURRENCY}, v.price_unit_code
              FROM price_increase_changes ch
              JOIN price_increases pi ON pi.id = ch.increase_id
              JOIN spec_qty_breaks b ON b.spec_version_id = ch.spec_version_id AND b.seq = ch.seq
              JOIN spec_versions v ON v.id = ch.spec_version_id
              JOIN specs s ON s.id = v.spec_id AND s.created_at <= pi.applied_at
              WHERE ch.increase_id = ${h.id} AND ch.target = 'spec_break'
                AND v.version_no = (SELECT min(ov.version_no) FROM price_increase_changes oc
                                    JOIN spec_versions ov ON ov.id = oc.spec_version_id
                                    WHERE oc.increase_id = ch.increase_id
                                      AND ov.spec_id = v.spec_id)
            ) x
            WHERE ${only}
            ORDER BY x."customerCode", x."partNo", x.basis DESC, x.quantity
          `);
        }
        const newBand = sql.literal(raisedSql("bd.price_each", BAND_UNIT, "bd.from_qty"));
        const newBreak = sql.literal(raisedSql("b.price_each", "v.price_unit_code", "b.quantity"));
        return decodeLetterItems(sql`
          SELECT * FROM (
            SELECT cp.customer_code AS "customerCode", s.id AS "specId",
                   p.part_no AS "partNo", s.item_no AS "specNo",
                   coalesce(nullif(cp.description, ''), nullif(p.description, ''), v.description, '')
                       || coalesce(', delivered to ' || da.name, '') AS description,
                   coalesce(nullif(cp.customer_part_no, ''), v.customer_ref, '') AS "customerRef",
                   'band' AS basis, bd.from_qty::float8 AS quantity,
                   bd.price_each::float8 AS "oldPrice", (${newBand})::float8 AS "newPrice",
                   cp.currency_code AS "currencyCode",
                   coalesce(v.price_unit_code, p.unit_code) AS "priceUnitCode"
            FROM customer_price_bands bd
            JOIN customer_prices cp ON cp.id = bd.customer_price_id
            JOIN price_increase_customers c
              ON c.customer_code = cp.customer_code AND c.increase_id = ${h.id}
            JOIN parts p ON p.id = cp.part_id
            LEFT JOIN delivery_addresses da ON da.id = cp.delivery_address_id
            LEFT JOIN spec_versions v ON v.id = p.spec_version_id
            LEFT JOIN specs s ON s.id = v.spec_id
            WHERE cp.live AND c.pct <> 0 AND ${bandScope(h)} AND ${newBand} <> bd.price_each
            UNION ALL
            SELECT s.customer_code, s.id, ${sql.literal(partNo)}, s.item_no, v.description,
                   v.customer_ref, 'break', b.quantity::float8, b.price_each::float8,
                   (${newBreak})::float8, ${HOME_CURRENCY}, v.price_unit_code
            FROM specs s
            ${joinVersion(h)}
            JOIN spec_qty_breaks b ON b.spec_version_id = v.id
            JOIN price_increase_customers c
              ON c.customer_code = s.customer_code AND c.increase_id = ${h.id}
            WHERE NOT s.archived AND ${specScope(h)}
              AND b.price_each IS NOT NULL AND c.pct <> 0 AND ${newBreak} <> b.price_each
          ) x
          WHERE ${only}
          ORDER BY x."customerCode", x."partNo", x.basis DESC, x.quantity
        `);
      };

      const letters = Effect.fn("PriceIncreaseRepo.letters")(function* (
        id: number,
        customerCode?: string,
      ) {
        const [h] = yield* decodeHeaders(sql`
          SELECT ${sql.literal(headerColumns)} FROM price_increases WHERE id = ${id}
        `);
        if (h?.kind !== "customer") {
          return yield* new NotFound({ entity: "PriceIncrease", key: String(id) });
        }
        // A record-only increase changes no price, so there is nothing to tell anyone.
        if (h.recordOnly) return [];
        const heads = yield* decodeLetterHeads(sql`
          SELECT c.customer_code AS "customerCode", cu.name AS "customerName",
                 json_build_object('name', cu.name, 'lines', cu.address_lines, 'city', cu.city,
                                   'region', cu.region, 'postcode', cu.postcode,
                                   'country', cu.country, 'phone', cu.phone) AS address,
                 cu.currency_code AS "currencyCode", c.pct::float8 AS pct
          FROM price_increase_customers c
          JOIN customers cu ON cu.code = c.customer_code
          WHERE c.increase_id = ${id} AND c.pct <> 0
            AND ${customerCode === undefined ? sql`true` : sql`c.customer_code = ${customerCode}`}
          ORDER BY cu.name, c.customer_code
        `);
        const items = yield* letterItems(h, customerCode);
        const letters = yield* Effect.forEach(heads, (head) =>
          Effect.gen(function* () {
            // What an order is priced at: a Canadian dollar price is converted for a customer on
            // US dollars (`OrderPricing`), a list already in theirs is not.
            const currency = yield* accountCurrency(sql, head.currencyCode);
            const inCurrency = (price: number, from: string) =>
              from === HOME_CURRENCY ? piecePriceIn(price, currency) : price;
            const mine = items.filter((i) => i.customerCode === head.customerCode);
            return new PriceIncreaseLetter({
              increaseId: h.id,
              increaseName: h.name,
              status: h.status,
              effectiveDate: h.effectiveDate as PriceIncreaseLetter["effectiveDate"],
              customerCode: head.customerCode as PriceIncreaseLetter["customerCode"],
              customerName: head.customerName,
              address: head.address,
              currencyCode: head.currencyCode,
              pct: head.pct,
              items: lettered(mine, head.currencyCode).map(
                ({ customerCode: _c, specId: _s, currencyCode, ...item }) =>
                  new PriceIncreaseLetterItem({
                    ...item,
                    oldPrice: inCurrency(item.oldPrice, currencyCode),
                    newPrice: inCurrency(item.newPrice, currencyCode),
                  }),
              ),
            });
          }),
        );
        // A customer whose prices all stay as they are is not told of an increase.
        return letters.filter((letter) => letter.items.length > 0);
      });

      return PriceIncreaseRepo.of({
        list,
        save,
        remove,
        impact,
        apply,
        undo,
        applyDue,
        letters,
      });
    }),
  );
}
