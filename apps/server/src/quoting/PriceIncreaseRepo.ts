import {
  businessDate,
  dateText,
  PriceIncrease,
  type PriceIncreaseDraft,
  PriceIncreaseGradeChange,
  PriceIncreaseImpact,
  PriceIncreaseImpactRow,
  type PriceIncreaseKind,
  PriceIncreaseLetter,
  PriceIncreaseLetterItem,
  type SavePriceIncreaseInput,
  UnknownReference,
} from "@rl-one/domain";
import { isRecord, quotingSettings, r2, r4 } from "@rl-one/domain/quoting";
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as SqlClient from "effect/sql/SqlClient";
import { accountCurrency, HOME_CURRENCY, piecePriceIn } from "../sales/currency.ts";
import { actorId } from "../shared/Actor.ts";
import { invalid, invalidState, notFound } from "../shared/refusals.ts";
import { atomic, rowAs, rowsAs, rowsOf } from "../shared/rows.ts";
import { given, oneOr } from "../shared/sqlParts.ts";

/**
 * Price increases (docs/quoting.md, rl-erp `legacy/js/modules/increases.js`, CONTRACT-8;
 * programs PCKm004 and PCKs005), done rl-erp's way.
 *
 * - A **supplier increase** raises one board price book by a %: grade prices (and their KSM
 *   reference prices), adders and small-sheet size adders; per-order set-up charges only with
 *   `includeSetup`; % surcharges never. `recordOnly` records an increase the list already has:
 *   it counts in the impact check without touching the book. One applied before its effective
 *   date is approved but leaves its book alone (`book_pending`); `applyDue` raises the book on
 *   the day, from the prices it has by then.
 * - A **customer increase** raises each covered customer's current selling prices: the quantity
 *   breaks of the newest live or approved version of every unarchived spec, and the bands of
 *   their live customer prices. A newer version still being worked on has each break raised that
 *   is at the price on sale; one priced again since is left as it is. `recordOnly` records one
 *   the prices already include, such as one from before RL One: it changes no price, sends no
 *   letter, takes no part in the date order below, and counts in the increases since a quote or
 *   a last order (`customerIncreasesSince`).
 *
 * Every changed price is kept in `price_increase_changes`, so undo restores exactly what was
 * there. Undo refuses when any of those prices has changed since, which also covers a later
 * increase on the same prices. A version or copy made after the increase carries its changes
 * (`SpecRepo.copyIncreases`), so undo puts that back too.
 *
 * Approving a customer increase (`apply`) writes the new prices at once, whenever it takes
 * effect (go-live questionnaire Q7): order entry reads prices through the `price_on` SQL
 * function, which gives the old price to an order dated before the effective date. What such an
 * order has not shipped by then bills the new price (`OpenOrderIncreases`). `price_on` reads
 * increases in date order, so none is approved with an effective date before another approved one
 * for the same customer.
 */

/** Percentages outside this are a typo (rl-erp refuses them too). */
const pctProblem = (pct: number, what: string): string | null =>
  !Number.isFinite(pct) || pct <= -50 || pct > 100
    ? `${what}: ${pct}% looks wrong; enter a number like 8.95`
    : null;

const differs = (a: number, b: number) => Math.abs(a - b) > 1e-9;

/**
 * A raised grade price, to 4 dp or to a whole unit of the book's currency. It is the 4 dp value
 * that is rounded, so 105.00000001 from float maths does not go up to 106.
 */
const ROUND = { none: (v: number) => v, nearest: Math.round, up: Math.ceil, down: Math.floor };

/**
 * A price book body with its prices raised by `defaultPct` %; of `gradeIds` alone when there are
 * any, and then adders, size adders and set-ups stay. Works on the raw JSON so every key the
 * book carries survives.
 */
export const raiseBookBody = (
  body: unknown,
  increase: Pick<PriceIncrease, "defaultPct" | "includeSetup" | "gradeIds" | "rounding">,
): unknown => {
  const { includeSetup, gradeIds } = increase;
  const f = 1 + increase.defaultPct / 100;
  const mul = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? r4(v * f) : v);
  const out: Record<string, unknown> = isRecord(body) ? structuredClone(body) : {};
  const rows = (key: string) =>
    Array.isArray(out[key]) ? (out[key] as Array<unknown>).filter(isRecord) : [];
  const raise = (row: Record<string, unknown>, ...keys: ReadonlyArray<string>) => {
    for (const key of keys) if (row[key] !== undefined) row[key] = mul(row[key]);
  };
  for (const g of rows("grades")) {
    if (gradeIds.length > 0 && !(typeof g.id === "string" && gradeIds.includes(g.id))) continue;
    if (Array.isArray(g.prices)) {
      g.prices = g.prices.map((v: unknown) =>
        typeof v === "number" ? ROUND[increase.rounding](r4(v * f)) : v,
      );
    }
    if (Array.isArray(g.ksm)) g.ksm = g.ksm.map(mul);
  }
  if (gradeIds.length > 0) return out;
  for (const a of rows("adders"))
    raise(a, "perMSF", "per1000lf", ...(includeSetup ? ["setup"] : []));
  for (const z of rows("sizeAdders")) raise(z, "SW", "DW");
  if (includeSetup) {
    for (const s of rows("setup")) raise(s, "amount");
    if (isRecord(out.insertCharge)) raise(out.insertCharge, "min");
  }
  return out;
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
           FROM (SELECT unit_per(${unitCode}) AS per) u)`;
};

/** What a break of version `version` goes up to. */
const raisedBreak = (version: string) =>
  raisedSql("b.price_each", `${version}.price_unit_code`, "b.quantity");

/** What a band goes up to, at the price unit of its part's item, else the part's own. */
const RAISED_BAND = raisedSql(
  "bd.price_each",
  `(SELECT coalesce(bv.price_unit_code, bp.unit_code) FROM parts bp
                    LEFT JOIN spec_versions bv ON bv.id = bp.spec_version_id
                    WHERE bp.id = cp.part_id)`,
  "bd.from_qty",
);

/** What an increase is when its draft does not say. */
const UNLIMITED = {
  bookCode: null,
  includeSetup: false,
  gradeIds: [],
  rounding: "none",
  customers: [],
  styleNo: null,
  productType: "all",
  specStatus: "current",
  stockedOnly: false,
  raisedBefore: null,
  includeProspects: false,
  excludeItems: [],
  excludeGrades: [],
} satisfies Partial<PriceIncreaseDraft>;
const SUPPLIER_LIMITS = ["bookCode", "includeSetup", "gradeIds", "rounding"] as const;

/** What a draft says, however it was sent, to tell whether two are the same. */
const draftKey = (draft: PriceIncreaseDraft) => {
  const d = { ...UNLIMITED, recordOnly: false, notes: "", ...draft };
  return JSON.stringify([
    d.kind,
    d.name.trim(),
    d.effectiveDate,
    d.defaultPct,
    d.bookCode,
    d.recordOnly,
    d.includeSetup,
    d.notes,
    [...d.gradeIds].sort(),
    d.rounding,
    d.styleNo?.trim().toUpperCase() || null,
    d.productType,
    d.specStatus,
    d.stockedOnly,
    d.raisedBefore,
    d.includeProspects,
    [...d.excludeItems].sort(),
    [...d.excludeGrades].sort(),
    d.customers
      .map((c) => [c.customerCode, c.pct, differs(c.pct, d.defaultPct) ? c.reason.trim() : ""])
      .sort(([a], [b]) => (String(a) < String(b) ? -1 : 1)),
  ]);
};

/** An increase without its customers, and what was said and done about it. */
const Header = Schema.Struct(
  Struct.omit(PriceIncrease.fields, [
    "notes",
    "customers",
    "appliedAt",
    "appliedBy",
    "inEffect",
    "createdAt",
  ]),
);
type Header = typeof Header.Type;

const HEADER_COLUMNS = `
  pi.id, pi.kind, pi.name, pi.status, pi.effective_date::text AS "effectiveDate",
  pi.default_pct::float8 AS "defaultPct", pi.book_code AS "bookCode",
  pi.record_only AS "recordOnly", pi.include_setup AS "includeSetup",
  pi.grade_ids AS "gradeIds", pi.rounding, pi.style_no AS "styleNo",
  pi.product_type AS "productType", pi.spec_status AS "specStatus",
  pi.stocked_only AS "stockedOnly", pi.raised_before::text AS "raisedBefore",
  pi.include_prospects AS "includeProspects", pi.exclude_items AS "excludeItems",
  pi.exclude_grades AS "excludeGrades", pi.book_pending AS "bookPending"`;

const LetterItemRow = Schema.Struct({
  ...PriceIncreaseLetterItem.fields,
  ...Struct.pick(PriceIncreaseLetter.fields, ["customerCode", "currencyCode"]),
  specId: Schema.NullOr(Schema.Int),
});
type LetterItem = typeof LetterItemRow.Type;

const readIncreases = rowsAs(PriceIncrease);
const readHeaders = rowsAs(Header);
const readBooks = rowsOf({
  code: Schema.String,
  supplierCode: Schema.NullOr(Schema.String),
  body: Schema.Unknown,
});
const readBookChanges = rowsOf({
  bookCode: Schema.String,
  bookHistoryId: Schema.NullOr(Schema.Int),
  unchanged: Schema.Boolean,
  laterApplied: Schema.Boolean,
});
const readCount = rowAs(Schema.Struct({ n: Schema.Int }));
const readAccounts = rowsOf({ code: Schema.String, accountType: Schema.String });
const readBodies = rowsOf({ before: Schema.Unknown, after: Schema.Unknown });
const readActors = rowsOf({ actor: Schema.NullOr(Schema.String) });
const readIds = rowsOf({ id: Schema.Int });
const readCodes = rowsOf({ code: Schema.String });
const readSupplierPcts = rowsOf({ supplierCode: Schema.String, pct: Schema.Number });
const readSpend = rowsOf({ supplierCode: Schema.String, spend: Schema.Number });
const readImpact = rowsOf(Struct.omit(PriceIncreaseImpactRow.fields, ["revenueIncrease"]));
const readSettings = rowsOf({ value: Schema.Unknown });
const readWindow = rowAs(Schema.Struct({ fromDate: Schema.String, toDate: Schema.String }));
const readLater = rowsOf({
  name: Schema.String,
  effectiveDate: Schema.String,
  customerCode: Schema.String,
});
const readLetterHeads = rowsOf(
  Struct.pick(PriceIncreaseLetter.fields, [
    "customerCode",
    "customerName",
    "address",
    "currencyCode",
    "pct",
  ]),
);
const readLetterItems = rowsAs(LetterItemRow);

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
const tierLabelsOf = (body: unknown) =>
  (isRecord(body) && Array.isArray(body.tiers) ? body.tiers : [])
    .filter(isRecord)
    .map((t) => (typeof t.label === "string" ? t.label : String(t.key ?? "")));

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

const prospectProblem = (codes: ReadonlyArray<string>) =>
  `Tick "Include prospects" to cover prospects: ${codes.join(", ")}`;

const stateError = (h: Header, message: string) => invalidState("PriceIncrease", h.id, message);

export class PriceIncreaseRepo extends Context.Service<PriceIncreaseRepo>()(
  "rl-one/quoting/PriceIncreaseRepo",
  {
    make: Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const increases = sql`
        SELECT ${sql.literal(HEADER_COLUMNS)}, pi.notes,
               coalesce((
                 SELECT json_agg(json_build_object(
                          'customerCode', c.customer_code, 'customerName', cu.name,
                          'prospect', cu.account_type = 'prospect',
                          'pct', c.pct::float8, 'reason', c.reason)
                        ORDER BY cu.name, c.customer_code)
                 FROM price_increase_customers c JOIN customers cu ON cu.code = c.customer_code
                 WHERE c.increase_id = pi.id
               ), '[]'::json) AS customers,
               pi.applied_at AS "appliedAt", coalesce(au.name, pi.applied_by) AS "appliedBy",
               (pi.status = 'applied' AND pi.effective_date <= current_date) AS "inEffect",
               pi.created_at AS "createdAt"
        FROM price_increases pi LEFT JOIN auth_user au ON au.id = pi.applied_by
      `;
      const headers = sql`SELECT ${sql.literal(HEADER_COLUMNS)} FROM price_increases pi`;

      const byId = (id: number) =>
        sql`${increases} WHERE pi.id = ${id}`.pipe(
          readIncreases,
          oneOr(notFound("PriceIncrease", id)),
        );

      /** The increase's own columns; locked until the transaction ends with `FOR UPDATE`. */
      const headerOf = (id: number, lock = sql``) =>
        sql`${headers} WHERE pi.id = ${id} ${lock}`.pipe(
          readHeaders,
          oneOr(notFound("PriceIncrease", id)),
        );
      const lockHeader = (id: number) => headerOf(id, sql`FOR UPDATE`);

      const bookOf = (code: string | null, lock = sql``) =>
        sql`
          SELECT code, supplier_code AS "supplierCode", body
          FROM board_price_books WHERE code = ${code} ${lock}
        `.pipe(
          readBooks,
          Effect.map(([book]) => book),
        );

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
       * `v` (`joinVersion`), without the status limit (OrderlineBOX PCKm004).
       */
      const specLimits = (h: Header) =>
        sql.and(
          given(
            h.styleNo !== null &&
              sql`EXISTS (SELECT 1 FROM styles st WHERE st.id = v.style_id AND st.style_no = ${h.styleNo})`,
            h.productType !== "all" &&
              sql`${h.productType === "corrugated" ? sql`NOT` : sql``} EXISTS (
                SELECT 1 FROM styles st WHERE st.id = v.style_id AND st.non_corrugated)`,
            h.stockedOnly &&
              sql`EXISTS (SELECT 1 FROM parts sp
                          JOIN spec_versions sv ON sv.id = sp.spec_version_id
                          JOIN pallets pa ON pa.part_id = sp.id
                          WHERE sv.spec_id = s.id AND pa.quantity > 0)`,
            h.raisedBefore !== null && sql`s.created_at < ${h.raisedBefore}::date`,
          ),
        );

      /**
       * Whether the increase leaves spec `s` alone at its version `v`: the item is on the list,
       * or its board (a supplier's grade or a stock board) is of a grade on it.
       */
      const excluded = (h: Header) =>
        sql.or([
          h.excludeItems.length === 0 ? sql`false` : sql`s.item_no IN ${sql.in(h.excludeItems)}`,
          h.excludeGrades.length === 0
            ? sql`false`
            : sql`EXISTS (SELECT 1 FROM materials m
                          WHERE m.grade IN ${sql.in(h.excludeGrades)}
                            AND (m.id = (SELECT sm.material_id FROM supplier_materials sm
                                         WHERE sm.id = v.supplier_material_id)
                                 OR m.id = (SELECT bd.material_id FROM parts bd
                                            WHERE bd.id = v.stock_board_part_id)))`,
        ]);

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

      const list = Effect.fn("PriceIncreaseRepo.list")(function* (filter: {
        readonly kind?: PriceIncreaseKind;
      }) {
        return yield* sql`
          ${increases}
          WHERE ${sql.and(given(filter.kind && sql`pi.kind = ${filter.kind}`))}
          ORDER BY pi.effective_date DESC, pi.id DESC
        `.pipe(readIncreases);
      });

      /** Refuses the first of `wanted` that `column` of `table` does not hold. */
      const requireAll = Effect.fnUntraced(function* (
        field: string,
        [table, column]: readonly [table: string, column: string],
        wanted: ReadonlyArray<string>,
      ) {
        if (wanted.length === 0) return;
        const found = yield* sql`
          SELECT DISTINCT ${sql(column)} AS code FROM ${sql(table)}
          WHERE ${sql(column)} IN ${sql.in(wanted)}
        `.pipe(readCodes);
        const unknown = wanted.find((value) => !found.some((r) => r.code === value));
        if (unknown !== undefined) return yield* new UnknownReference({ field, value: unknown });
      });

      const save = Effect.fn("PriceIncreaseRepo.save")(function* (input: SavePriceIncreaseInput) {
        const name = input.name.trim();
        if (name === "") return yield* invalid("Enter a name for the price increase");
        const defaultProblem = pctProblem(input.defaultPct, "Increase");
        if (defaultProblem) return yield* invalid(defaultProblem);
        const supplier = input.kind === "supplier";
        // A supplier's has no limits of a customer's, nor the other way round.
        const draft = {
          ...UNLIMITED,
          ...(supplier ? Struct.pick(input, SUPPLIER_LIMITS) : Struct.omit(input, SUPPLIER_LIMITS)),
        };
        const { bookCode, includeSetup, includeProspects, customers } = draft;
        if (supplier && bookCode === null) {
          return yield* invalid("A supplier increase needs the price book it raises");
        }
        const codes = customers.map((c) => c.customerCode);
        if (new Set(codes).size !== codes.length) {
          return yield* invalid("A customer is listed twice");
        }
        for (const c of customers) {
          const problem = pctProblem(c.pct, c.customerCode);
          if (problem) return yield* invalid(problem);
        }
        const missing = customers.filter(
          (c) => differs(c.pct, input.defaultPct) && c.reason.trim() === "",
        );
        if (missing.length > 0) {
          return yield* invalid(
            `Give a reason for every customer not at the default %: ${missing
              .map((c) => c.customerCode)
              .join(", ")}`,
          );
        }

        const gradeIds = [...new Set(draft.gradeIds)];
        if (gradeIds.length > 0 && includeSetup) {
          return yield* invalid(
            "Set-up charges belong to the whole book: raise every grade to include them, or leave them out",
          );
        }
        const styleNo = draft.styleNo?.trim().toUpperCase() || null;
        const listed = (values: ReadonlyArray<string>) => [
          ...new Set(values.map((v) => v.trim()).filter((v) => v !== "")),
        ];
        const excludeItems = listed(draft.excludeItems.map((v) => v.toUpperCase()));
        const excludeGrades = listed(draft.excludeGrades);

        const createdBy = yield* actorId;
        const saving = Effect.gen(function* () {
          if (bookCode !== null) {
            const book = yield* bookOf(bookCode);
            if (!book) return yield* new UnknownReference({ field: "bookCode", value: bookCode });
            const inBook = new Set(gradeRows(book.body).map((g) => g.id));
            const unknownGrade = gradeIds.find((g) => !inBook.has(g));
            if (unknownGrade !== undefined) {
              return yield* new UnknownReference({ field: "gradeIds", value: unknownGrade });
            }
          }
          yield* requireAll("styleNo", ["styles", "style_no"], styleNo === null ? [] : [styleNo]);
          yield* requireAll("excludeItems", ["specs", "item_no"], excludeItems);
          yield* requireAll("excludeGrades", ["materials", "grade"], excludeGrades);
          if (Arr.isReadonlyArrayNonEmpty(codes)) {
            const accounts = yield* sql`
              SELECT code, account_type AS "accountType" FROM customers WHERE ${sql.in("code", codes)}
            `.pipe(readAccounts);
            const found = new Map(accounts.map((r) => [r.code, r.accountType]));
            const unknown = codes.find((c) => !found.has(c));
            if (unknown !== undefined) {
              return yield* new UnknownReference({ field: "customerCode", value: unknown });
            }
            const prospects = codes.filter((c) => found.get(c) === "prospect");
            if (prospects.length > 0 && !includeProspects) {
              return yield* invalid(prospectProblem(prospects));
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
            rounding: draft.rounding,
            style_no: styleNo,
            product_type: draft.productType,
            spec_status: draft.specStatus,
            stocked_only: draft.stockedOnly,
            raised_before: draft.raisedBefore,
            include_prospects: includeProspects,
            exclude_items: excludeItems,
            exclude_grades: excludeGrades,
          };
          let { id } = input;
          if (id !== undefined) {
            const header = yield* lockHeader(id);
            if (header.status !== "draft") {
              return yield* stateError(
                header,
                "An applied increase cannot be changed; undo it first",
              );
            }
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
            yield* sql`UPDATE price_increases SET ${sql.update(columns)} WHERE id = ${id}`;
            yield* sql`DELETE FROM price_increase_customers WHERE increase_id = ${id}`;
          } else {
            const [row] = yield* sql`
              INSERT INTO price_increases ${sql.insert({ ...columns, created_by: createdBy })}
              RETURNING id
            `.pipe(readIds);
            id = row!.id;
          }
          const rows: ReadonlyArray<Record<string, unknown>> = customers.map((c) => ({
            increase_id: id,
            customer_code: c.customerCode,
            pct: c.pct,
            reason: differs(c.pct, input.defaultPct) ? c.reason.trim() : "",
          }));
          if (Arr.isReadonlyArrayNonEmpty(rows)) {
            yield* sql`INSERT INTO price_increase_customers ${sql.insert(rows)}`;
          }
          return id;
        });
        return yield* saving.pipe(atomic(sql), Effect.flatMap(byId));
      });

      const remove = Effect.fn("PriceIncreaseRepo.remove")(function* (id: number) {
        const header = yield* lockHeader(id);
        if (header.status !== "draft") {
          return yield* stateError(header, "An applied increase cannot be deleted; undo it first");
        }
        yield* sql`DELETE FROM price_increases WHERE id = ${id}`;
      }, atomic(sql));

      const fxUSDCAD = sql`SELECT value FROM quoting_settings WHERE id = 1`.pipe(
        readSettings,
        Effect.map(([row]) => quotingSettings(row?.value).fxUSDCAD),
      );

      /**
       * Board bought per supplier in the last 12 months, CAD: goods received on board purchase
       * orders, valued at the order line's price (per MSF, per ton or per unit, less discount), US$
       * orders at the quoting FX rate.
       */
      const boardSpend = (fx: number, supplierCode?: string) =>
        sql`
            SELECT po.supplier_code AS "supplierCode",
                   sum(round((CASE WHEN l.price_basis = 'per_msf'
                                   THEN r.quantity * l.sheet_ft2 / 1000 * l.price
                                   WHEN l.price_basis = 'per_ton'
                                   THEN r.quantity / 2000 * l.price
                                   ELSE priced_value(r.quantity, l.price, l.unit_code) END)
                             * (1 - l.discount_pct / 100), 2)
                       * CASE WHEN po.currency_code = 'USD' THEN ${fx}::numeric ELSE 1 END
                   )::float8 AS spend
            FROM goods_receipt_lines r
            JOIN goods_receipts g ON g.grn_no = r.grn_no
            JOIN purchase_order_lines l ON l.id = r.po_line_id
            JOIN purchase_orders po ON po.po_no = l.po_no
            WHERE po.type = 'board' AND g.cancelled_at IS NULL
              AND g.received_on > current_date - 365 AND g.received_on <= current_date
              ${supplierCode === undefined ? sql`` : sql`AND po.supplier_code = ${supplierCode}`}
            GROUP BY po.supplier_code
          `.pipe(
          readSpend,
          Effect.map((rows) => new Map(rows.map((r) => [r.supplierCode, r.spend]))),
        );

      /**
       * The board cost a customer increase answers. Method (rl-erp's impact check, on RL One's
       * data): the supplier increases applied or recorded (`recordOnly`) with an effective date
       * after the last customer increase applied before this one (or, with none, in the last
       * 12 months) up to this one's effective date (or today, if later), compounded per
       * supplier, times what that supplier's board cost us in the last 12 months.
       */
      const boardCostIncrease = Effect.fnUntraced(function* (h: Header, fx: number) {
        if (h.kind === "supplier") {
          const book = yield* bookOf(h.bookCode);
          if (!book?.supplierCode) return 0;
          const bought = (yield* boardSpend(fx, book.supplierCode)).get(book.supplierCode) ?? 0;
          return r2((bought * h.defaultPct) / 100);
        }
        const window = yield* sql`
            SELECT coalesce((
                     SELECT max(effective_date) FROM price_increases
                     WHERE kind = 'customer' AND status = 'applied' AND id <> ${h.id}
                       AND effective_date < ${h.effectiveDate}::date
                   ), current_date - 365)::text AS "fromDate",
                   greatest(current_date, ${h.effectiveDate}::date)::text AS "toDate"
          `.pipe(readWindow);
        const raises = yield* sql`
            SELECT b.supplier_code AS "supplierCode", pi.default_pct::float8 AS pct
            FROM price_increases pi JOIN board_price_books b ON b.code = pi.book_code
            WHERE pi.kind = 'supplier' AND pi.status = 'applied' AND b.supplier_code IS NOT NULL
              AND pi.effective_date > ${window.fromDate}::date
              AND pi.effective_date <= ${window.toDate}::date
          `.pipe(readSupplierPcts);
        if (raises.length === 0) return 0;
        const spend = yield* boardSpend(fx);
        const factor = new Map<string, number>();
        for (const i of raises) {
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
      const bookPreview = Effect.fnUntraced(function* (h: Header) {
        const none: Pick<PriceIncreaseImpact, "tierLabels" | "grades"> = {
          tierLabels: [],
          grades: [],
        };
        if (h.kind !== "supplier" || h.recordOnly) return none;
        let bodies: { readonly before: unknown; readonly after: unknown } | undefined;
        if (h.status === "applied" && !h.bookPending) {
          [bodies] = yield* sql`
            SELECT hist.body AS "before", ch.new_body AS "after"
            FROM price_increase_changes ch
            JOIN board_price_book_history hist ON hist.id = ch.book_history_id
            WHERE ch.increase_id = ${h.id} AND ch.target = 'price_book'
          `.pipe(readBodies);
        } else {
          const book = yield* bookOf(h.bookCode);
          bodies = book && { before: book.body, after: raiseBookBody(book.body, h) };
        }
        if (!bodies) return none;
        const raised = new Map(gradeRows(bodies.after).map((g) => [g.id, g.prices]));
        const grades = gradeRows(bodies.before).flatMap(({ id, label, prices }) => {
          const newPrices = raised.get(id) ?? prices;
          return newPrices.some((p, i) => p !== (prices[i] ?? null))
            ? [new PriceIncreaseGradeChange({ gradeId: id, label, oldPrices: prices, newPrices })]
            : [];
        });
        return { tierLabels: tierLabelsOf(bodies.before), grades };
      });

      const impact = Effect.fn("PriceIncreaseRepo.impact")(function* (id: number) {
        const header = yield* headerOf(id);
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
            : yield* sql`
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
              `.pipe(readImpact);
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
        const preview = yield* bookPreview(header);
        return new PriceIncreaseImpact({
          increaseId: id,
          rows,
          ...preview,
          totalRevenueIncrease: r2(rows.reduce((t, r) => t + r.revenueIncrease, 0)),
          boardCostIncrease: yield* boardCostIncrease(header, fx),
        });
      });

      /** Raises the increase's book, keeping what it replaces. */
      const applySupplier = Effect.fnUntraced(function* (h: Header, by: string | null) {
        if (h.recordOnly) return;
        if (!differs(h.defaultPct, 0)) return yield* invalid("Enter the increase %");
        const book = yield* bookOf(h.bookCode, sql`FOR UPDATE`);
        if (!book) return yield* notFound("PriceBook", h.bookCode);
        const [history] = yield* sql`
            INSERT INTO board_price_book_history (book_code, effective_date, body, reason, created_by)
            SELECT code, effective_date, body, ${`Price increase: ${h.name}`}, ${by}
            FROM board_price_books WHERE code = ${book.code}
            RETURNING id
          `.pipe(readIds);
        const raised = JSON.stringify(raiseBookBody(book.body, h));
        yield* sql`
            UPDATE board_price_books
            SET body = ${raised}::jsonb, effective_date = ${h.effectiveDate}::date,
                updated_at = now(), updated_by = ${by}
            WHERE code = ${book.code}
          `;
        yield* sql`
            INSERT INTO price_increase_changes (increase_id, target, book_code, book_history_id, new_body)
            VALUES (${h.id}, 'price_book', ${book.code}, ${history!.id}, ${raised}::jsonb)
          `;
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
        `;

      const applyCustomer = Effect.fnUntraced(function* (h: Header, by: string) {
        const covered = yield* sql`
            SELECT count(*)::int AS n FROM price_increase_customers WHERE increase_id = ${h.id}
          `.pipe(readCount);
        if (covered.n === 0) return yield* invalid("Add the customers the increase covers");
        const unexplained = yield* sql`
            SELECT count(*)::int AS n FROM price_increase_customers c
            JOIN price_increases pi ON pi.id = c.increase_id
            WHERE c.increase_id = ${h.id} AND c.pct <> pi.default_pct AND btrim(c.reason) = ''
          `.pipe(readCount);
        if (unexplained.n > 0) {
          return yield* invalid("Give a reason for every customer not at the default %");
        }
        if (!h.includeProspects) {
          const prospects = yield* sql`
              SELECT c.customer_code AS code FROM price_increase_customers c
              JOIN customers cu ON cu.code = c.customer_code
              WHERE c.increase_id = ${h.id} AND cu.account_type = 'prospect'
              ORDER BY c.customer_code
            `.pipe(readCodes);
          if (prospects.length > 0) {
            return yield* invalid(prospectProblem(prospects.map((r) => r.code)));
          }
        }
        // It changes no price, so it has no place in `price_on`'s date order.
        if (h.recordOnly) return;
        const [clash] = yield* sql`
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
          `.pipe(readLater);
        if (clash) {
          return yield* stateError(
            h,
            `"${clash.name}" is approved for ${clash.customerCode} from ${dateText(clash.effectiveDate)}, after this increase's date; undo it first or give this one a date on or after it`,
          );
        }
        // Spec quantity breaks: the version on sale, and with it any newer one being worked
        // on, whose breaks started as its copy. One priced again since is not raised twice.
        yield* sql`
            WITH raised AS (
              SELECT b.spec_version_id, b.seq, s.customer_code, b.price_each AS old_price,
                     b.markup_pct AS old_markup, b.total_cost_per_1000 AS cost,
                     ${sql.literal(raisedBreak("rv"))} AS new_price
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
          `;
        yield* sql`
            WITH raised AS (
              SELECT bd.customer_price_id, bd.from_qty, cp.customer_code,
                     bd.price_each AS old_price, ${sql.literal(RAISED_BAND)} AS new_price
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
              SELECT customer_price_id, from_qty, old_price, new_price, ${`Price increase: ${h.name}`}, ${by}
              FROM changes
            )
            UPDATE customer_price_bands bd SET price_each = ch.new_price, approved_cost_each = NULL
            FROM changes ch
            WHERE bd.customer_price_id = ch.customer_price_id AND bd.from_qty = ch.from_qty
          `;
        yield* clearApprovals(h);
      });

      const apply = Effect.fn("PriceIncreaseRepo.apply")(
        function* (id: number) {
          const by = yield* actorId;
          const h = yield* lockHeader(id);
          if (h.status !== "draft") return yield* stateError(h, "The increase is already applied");
          // A supplier's prices start on their date: until then only the approval is kept.
          const waits = h.kind === "supplier" && !h.recordOnly && h.effectiveDate > businessDate();
          if (waits && !differs(h.defaultPct, 0)) return yield* invalid("Enter the increase %");
          if (h.kind === "customer") yield* applyCustomer(h, by);
          else if (!waits) yield* applySupplier(h, by);
          yield* sql`
            UPDATE price_increases SET status = 'applied', applied_at = now(), applied_by = ${by},
                                       book_pending = ${waits}
            WHERE id = ${id}
          `;
          return id;
        },
        atomic(sql),
        Effect.flatMap(byId),
      );

      /** Raises the books of approved supplier increases whose day is `day` or earlier. */
      const applyDue = Effect.fn("PriceIncreaseRepo.applyDue")(function* (day: string) {
        const due = yield* sql`
          ${headers} WHERE pi.book_pending AND pi.effective_date <= ${day}::date
          ORDER BY pi.effective_date, pi.id FOR UPDATE
        `.pipe(readHeaders);
        for (const h of due) {
          const [by] = yield* sql`
            SELECT applied_by AS actor FROM price_increases WHERE id = ${h.id}
          `.pipe(readActors);
          yield* applySupplier(h, by?.actor ?? null).pipe(Effect.orDie);
          yield* sql`UPDATE price_increases SET book_pending = false WHERE id = ${h.id}`;
        }
        return due.length;
      }, atomic(sql));

      const undoSupplier = Effect.fnUntraced(function* (h: Header, by: string) {
        if (h.recordOnly || h.bookPending) return;
        const [change] = yield* sql`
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
          `.pipe(readBookChanges);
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
            SELECT code, effective_date, body, ${`Undo price increase: ${h.name}`}, ${by}
            FROM board_price_books WHERE code = ${change.bookCode}
          `;
        yield* sql`
            UPDATE board_price_books b
            SET body = hist.body, effective_date = hist.effective_date, updated_at = now(),
                updated_by = ${by}
            FROM board_price_book_history hist
            WHERE hist.id = ${change.bookHistoryId} AND b.code = ${change.bookCode}
          `;
      });

      const undoCustomer = Effect.fnUntraced(function* (h: Header, by: string) {
        // Lock everything the increase changed, then refuse if any of it moved since.
        yield* sql`
            SELECT 1 FROM spec_qty_breaks b
            JOIN price_increase_changes ch
              ON b.spec_version_id = ch.spec_version_id AND b.seq = ch.seq
            WHERE ch.increase_id = ${h.id} AND ch.target = 'spec_break'
            ORDER BY b.spec_version_id, b.seq
            FOR UPDATE OF b
          `;
        yield* sql`
            SELECT 1 FROM customer_price_bands bd
            JOIN price_increase_changes ch
              ON bd.customer_price_id = ch.customer_price_id AND bd.from_qty = ch.from_qty
            WHERE ch.increase_id = ${h.id} AND ch.target = 'customer_band'
            ORDER BY bd.customer_price_id, bd.from_qty
            FOR UPDATE OF bd
          `;
        const { n } = yield* sql`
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
          `.pipe(readCount);
        if (n > 0) {
          return yield* stateError(
            h,
            `${n} of the prices it raised ${n === 1 ? "has" : "have"} changed since (a later increase, a price edit or a new item version that does not carry it), so it cannot be undone`,
          );
        }
        yield* sql`
            UPDATE spec_qty_breaks b
            SET price_each = ch.old_price, markup_pct = ch.old_markup_pct
            FROM price_increase_changes ch
            WHERE ch.increase_id = ${h.id} AND ch.target = 'spec_break'
              AND b.spec_version_id = ch.spec_version_id AND b.seq = ch.seq
          `;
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
            SELECT customer_price_id, from_qty, new_price, old_price, ${`Undo price increase: ${h.name}`}, ${by}
            FROM restored
          `;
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
          `;
      });

      const undo = Effect.fn("PriceIncreaseRepo.undo")(
        function* (id: number) {
          const by = yield* actorId;
          const h = yield* lockHeader(id);
          if (h.status !== "applied") return yield* stateError(h, "The increase is not applied");
          if (h.kind === "supplier") yield* undoSupplier(h, by);
          else yield* undoCustomer(h, by);
          yield* sql`DELETE FROM price_increase_changes WHERE increase_id = ${id}`;
          yield* sql`
            UPDATE price_increases SET status = 'draft', applied_at = NULL, applied_by = NULL,
                                       book_pending = false
            WHERE id = ${id}
          `;
          return id;
        },
        atomic(sql),
        Effect.flatMap(byId),
      );

      /**
       * Each price the increase changed (approved) or would change now (draft), per
       * customer: the quoted breaks of their live and approved specs, then their price bands.
       * Per piece, bands in their list's currency and breaks in Canadian dollars. A spec shows
       * the version that was on sale when the increase was approved, not a newer one or a copy
       * that carries the increase as well.
       */
      const letterItems = (h: Header, customerCode: string | undefined) => {
        // A band's item, from its price list `cp`, and a break's, from its version `v`.
        const bandItem = sql`
          s.id AS "specId", p.part_no AS "partNo", s.item_no AS "specNo",
          coalesce(nullif(cp.description, ''), nullif(p.description, ''), v.description, '')
            || coalesce(', delivered to ' || da.name, '') AS description,
          coalesce(nullif(cp.customer_part_no, ''), v.customer_ref, '') AS "customerRef",
          cp.currency_code AS "currencyCode",
          coalesce(v.price_unit_code, p.unit_code) AS "priceUnitCode", 'band' AS basis`;
        const bandJoins = sql`
          JOIN parts p ON p.id = cp.part_id
          LEFT JOIN delivery_addresses da ON da.id = cp.delivery_address_id
          LEFT JOIN spec_versions v ON v.id = p.spec_version_id
          LEFT JOIN specs s ON s.id = v.spec_id`;
        const breakItem = sql`
          s.id, item_number(s.item_no, v.version_no), s.item_no, v.description, v.customer_ref,
          ${HOME_CURRENCY}, v.price_unit_code, 'break'`;
        const band = sql.literal(RAISED_BAND);
        const newBreak = sql.literal(raisedBreak("v"));
        const items =
          h.status === "applied"
            ? sql`
              SELECT ch.customer_code AS "customerCode", ${bandItem},
                     ch.from_qty::float8 AS quantity, ch.old_price::float8 AS "oldPrice",
                     ch.new_price::float8 AS "newPrice"
              FROM price_increase_changes ch
              JOIN customer_prices cp ON cp.id = ch.customer_price_id
              ${bandJoins}
              WHERE ch.increase_id = ${h.id} AND ch.target = 'customer_band'
              UNION ALL
              SELECT ch.customer_code, ${breakItem}, b.quantity::float8, ch.old_price::float8,
                     ch.new_price::float8
              FROM price_increase_changes ch
              JOIN price_increases pi ON pi.id = ch.increase_id
              JOIN spec_qty_breaks b ON b.spec_version_id = ch.spec_version_id AND b.seq = ch.seq
              JOIN spec_versions v ON v.id = ch.spec_version_id
              JOIN specs s ON s.id = v.spec_id AND s.created_at <= pi.applied_at
              WHERE ch.increase_id = ${h.id} AND ch.target = 'spec_break'
                AND v.version_no = (SELECT min(ov.version_no) FROM price_increase_changes oc
                                    JOIN spec_versions ov ON ov.id = oc.spec_version_id
                                    WHERE oc.increase_id = ch.increase_id
                                      AND ov.spec_id = v.spec_id)`
            : sql`
              SELECT cp.customer_code AS "customerCode", ${bandItem},
                     bd.from_qty::float8 AS quantity, bd.price_each::float8 AS "oldPrice",
                     (${band})::float8 AS "newPrice"
              FROM customer_price_bands bd
              JOIN customer_prices cp ON cp.id = bd.customer_price_id
              JOIN price_increase_customers c
                ON c.customer_code = cp.customer_code AND c.increase_id = ${h.id}
              ${bandJoins}
              WHERE cp.live AND c.pct <> 0 AND ${bandScope(h)} AND ${band} <> bd.price_each
              UNION ALL
              SELECT s.customer_code, ${breakItem}, b.quantity::float8, b.price_each::float8,
                     (${newBreak})::float8
              FROM specs s
              ${joinVersion(h)}
              JOIN spec_qty_breaks b ON b.spec_version_id = v.id
              JOIN price_increase_customers c
                ON c.customer_code = s.customer_code AND c.increase_id = ${h.id}
              WHERE NOT s.archived AND ${specScope(h)}
                AND b.price_each IS NOT NULL AND c.pct <> 0 AND ${newBreak} <> b.price_each`;
        return sql`
          SELECT * FROM (${items}) x
          WHERE ${sql.and(given(customerCode && sql`x."customerCode" = ${customerCode}`))}
          ORDER BY x."customerCode", x."partNo", x.basis DESC, x.quantity
        `.pipe(readLetterItems);
      };

      const letters = Effect.fn("PriceIncreaseRepo.letters")(function* (
        id: number,
        customerCode?: string,
      ) {
        const h = yield* headerOf(id);
        if (h.kind !== "customer") return yield* notFound("PriceIncrease", id);
        // A record-only increase changes no price, so there is nothing to tell anyone.
        if (h.recordOnly) return [];
        const heads = yield* sql`
          SELECT c.customer_code AS "customerCode", cu.name AS "customerName",
                 json_build_object('name', cu.name, 'lines', cu.address_lines, 'city', cu.city,
                                   'region', cu.region, 'postcode', cu.postcode,
                                   'country', cu.country, 'phone', cu.phone) AS address,
                 cu.currency_code AS "currencyCode", c.pct::float8 AS pct
          FROM price_increase_customers c
          JOIN customers cu ON cu.code = c.customer_code
          WHERE c.increase_id = ${id} AND c.pct <> 0
            ${customerCode === undefined ? sql`` : sql`AND c.customer_code = ${customerCode}`}
          ORDER BY cu.name, c.customer_code
        `.pipe(readLetterHeads);
        const items = yield* letterItems(h, customerCode);
        const letters = yield* Effect.forEach(
          heads,
          Effect.fnUntraced(function* (head) {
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
              effectiveDate: h.effectiveDate,
              ...head,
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

      return { list, save, remove, impact, apply, undo, applyDue, letters };
    }),
  },
) {
  static readonly layer = Layer.effect(PriceIncreaseRepo, PriceIncreaseRepo.make);
}
