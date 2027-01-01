import {
  businessDate,
  type CurrentUser,
  dateText,
  type IncreaseLineBasis,
  IncreaseOrderLine,
  InvalidState,
  type KeepOrderLinePricesInput,
  NotFound,
  type RaiseOrderLinePricesInput,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import { actorId } from "../shared/Actor.ts";
import { LEFT_TO_INVOICE } from "../shared/BilledAhead.ts";
import { LINE_SHIP_TO } from "../shared/lineShipTo.ts";
import { isForeign, piecePriceIn, type SaleCurrency } from "./currency.ts";
import { nextDueOn } from "./deliveries.ts";
import { samePrice, toUnitPrice } from "./OrderPricing.ts";

/** A price an increase changed that could be the line's, per piece, nearest its quantity first. */
const Change = Schema.Struct({
  oldPrice: Schema.Number,
  newPrice: Schema.Number,
  currencyCode: Schema.String,
});

/** An approved increase the line was entered before and does not carry, earliest first. */
const Waiting = Schema.Struct({
  id: Schema.Int,
  name: Schema.String,
  effectiveDate: Schema.String,
  pct: Schema.Number,
  changes: Schema.Array(Change),
});

const LineRow = Schema.Struct({
  lineId: Schema.Int,
  orderNo: Schema.Int,
  lineNo: Schema.Int,
  orderDate: Schema.String,
  customerCode: Schema.String,
  customerPo: Schema.String,
  partId: Schema.Int,
  partNo: Schema.String,
  specNo: Schema.NullOr(Schema.String),
  versionNo: Schema.NullOr(Schema.Int),
  description: Schema.String,
  nextDueOn: Schema.String,
  quantity: Schema.Number,
  leftToShip: Schema.Number,
  currencyCode: Schema.String,
  exchangeRate: Schema.NullOr(Schema.Number),
  priceUnitCode: Schema.String,
  /** The price unit's per value: 1 each, 1000 per thousand, 0 a lot. */
  unitPer: Schema.Number,
  price: Schema.Number,
  priceSource: Schema.NullOr(Schema.String),
  rolledBack: Schema.Boolean,
  increases: Schema.Array(Waiting),
});
type LineRow = typeof LineRow.Type;
const decodeLines = Schema.decodeUnknownEffect(Schema.Array(LineRow));
const decodeShown = Schema.decodeUnknownEffect(Schema.Array(IncreaseOrderLine));

const CarriedRow = Schema.Struct({ id: Schema.Int, price: Schema.Number });
const decodeCarried = Schema.decodeUnknownEffect(Schema.Array(CarriedRow));

/** An order line's price before a BOL raised it, and what the BOL raised it to. */
const RaisedFrom = Schema.Struct({
  price: Schema.Number,
  increaseId: Schema.NullOr(Schema.Int),
  /** The line's price before `increaseId`, as the line kept it. */
  beforePrice: Schema.NullOr(Schema.Number),
  toPrice: Schema.Number,
  toIncreaseId: Schema.Int,
});
const decodeRaisedFrom = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ raisedFrom: RaisedFrom })),
);

/** What a despatch bills an order line at, and, when that raised the line, what it was at. */
export interface ShipPrice {
  readonly price: number;
  readonly raisedFrom: typeof RaisedFrom.Type | null;
}

const HeaderRow = Schema.Struct({
  kind: Schema.String,
  status: Schema.String,
  name: Schema.String,
  effectiveDate: Schema.String,
});
const decodeHeaders = Schema.decodeUnknownEffect(Schema.Array(HeaderRow));

const roundTo = (n: number, decimals: number) =>
  Math.round((n + Number.EPSILON) * 10 ** decimals) / 10 ** decimals;

/**
 * A line's price per its unit, up by `pct` %, rounded as the increase rounds that unit's prices
 * on file (`PriceIncreaseRepo`): each to 3 decimals, per 1,000 to 3 under $10 and else to the
 * cent, a lot to the cent.
 */
export const raisedByPct = (price: number, pct: number, unitPer: number) => {
  // Multiplied first: 1.5 x 1.1 is 1.6500000000000001, 1.5 x 110 / 100 is 1.65.
  const raised = (price * (100 + pct)) / 100;
  if (unitPer === 0) return roundTo(raised, 2);
  return roundTo(raised, unitPer === 1 || raised < 10 ? 3 : 2);
};

/** What a line's price becomes, and the last increase that takes it there. */
interface Raised {
  readonly price: number;
  /** The price before that last increase: what a roll-back puts back. */
  readonly before: number;
  readonly basis: IncreaseLineBasis;
  readonly increase: typeof Waiting.Type;
}

/**
 * The line's price taken through `increases` in date order; null when none changes it. A price
 * the increase raised on file goes to the price it raised it to, so the line bills what the
 * customer's letter says; any other goes up by the customer's %. With `unattended`, it stops
 * at the first step somebody has to decide.
 */
const raise = (line: LineRow, unattended = false): Raised | null => {
  const currency: SaleCurrency = { code: line.currencyCode, rate: line.exchangeRate };
  // A price on file as a line of this quantity and currency holds it; null when it is in a
  // currency the order is not priced from (`OrderPricing`).
  const onLine = (piece: number, code: string) => {
    if (isForeign(currency) && code !== currency.code && code !== "CAD") return null;
    const inCurrency = code === currency.code ? piece : piecePriceIn(piece, currency);
    return toUnitPrice(inCurrency, line.unitPer, line.quantity);
  };
  let price = line.price;
  let raised: Raised | null = null;
  // Rolled back from an earlier increase: an agreed price, like one typed by hand.
  const agreed = line.rolledBack || (line.priceSource !== "break" && line.priceSource !== "band");
  for (const increase of line.increases) {
    const at = (key: "oldPrice" | "newPrice") =>
      increase.changes.find((c) => {
        const onFile = onLine(c[key], c.currencyCode);
        return onFile !== null && samePrice(onFile, price);
      });
    const change = line.rolledBack ? undefined : at("oldPrice");
    // Already what the increase made it, typed ahead of its date say: nothing to raise.
    if (change === undefined && at("newPrice") !== undefined) continue;
    const basis = change !== undefined ? "file" : agreed ? "typed" : "percent";
    if (unattended && basis === "typed") break;
    const next =
      change === undefined
        ? raisedByPct(price, increase.pct, line.unitPer)
        : onLine(change.newPrice, change.currencyCode)!;
    if (samePrice(next, price)) continue;
    raised = {
      price: next,
      before: price,
      // The list shows what most needs a look of all the steps.
      basis: raised === null || basis !== "file" ? basis : raised.basis,
      increase,
    };
    price = next;
  }
  return raised;
};

/**
 * Customer price increases on orders entered before their date (docs/departures.md, "Price
 * increases apply by ship date"). The increase itself raises the price lists and quoted breaks
 * (`PriceIncreaseRepo`); here its open order lines follow, from a list somebody goes through,
 * and a despatch dated on or after the increase takes the new price whether or not they have.
 *
 * A line is on the list while it is open with something left to ship and invoice, was entered
 * before the increase (or before it was approved, when that came later), and its item is one
 * the increase raised a price of: what the increase leaves out, its lines leave out.
 */
export class OpenOrderIncreases extends Context.Service<
  OpenOrderIncreases,
  {
    /** The lines still at the price before an increase; without one, every increase in effect. */
    readonly list: (
      increaseId?: number,
    ) => Effect.Effect<ReadonlyArray<IncreaseOrderLine>, NotFound>;
    /** Puts lines at the new price they were shown at; from the effective date only. */
    readonly raise: (
      input: RaiseOrderLinePricesInput,
    ) => Effect.Effect<{ readonly lines: number }, NotFound | InvalidState>;
    /**
     * Leaves lines at their price, kept on the line as a roll-back is: who, when, why and the
     * price they would have been. Any time after the approval, so exceptions agreed with a
     * customer are in place before the date.
     */
    readonly keep: (
      input: KeepOrderLinePricesInput,
    ) => Effect.Effect<
      { readonly lines: number },
      NotFound | InvalidState | ValidationFailed,
      CurrentUser
    >;
    /**
     * The prices a despatch dated `shipDate` bills order lines at, for those not at the line's
     * own: raised to every increase in effect by then, which the lines keep; or, for a
     * despatch dated before the increase a line has been raised to, the price before it, which
     * they do not. Joins the caller's transaction, with the lines locked. What a raised line was
     * at goes on the BOL's line (`despatch_lines.raised_from`), for `unship`.
     */
    readonly ship: (
      lineIds: ReadonlyArray<number>,
      shipDate: string,
    ) => Effect.Effect<ReadonlyMap<number, ShipPrice>>;
    /**
     * Puts back the prices cancelled BOL `despatchNo` raised order lines to: what they were at
     * before it. Not one priced again since; and where a later BOL ships at the new price too, the
     * line keeps it until that one is cancelled. Joins the caller's transaction, with the lines
     * locked and the BOL cancelled.
     */
    readonly unship: (despatchNo: number) => Effect.Effect<void>;
    /**
     * The first increase to take effect after one of two ship dates and by the other that prices
     * something BOL `despatchNo` shipped; null when both dates bill the same.
     */
    readonly between: (
      despatchNo: number,
      dates: readonly [string, string],
    ) => Effect.Effect<{ readonly name: string; readonly effectiveDate: string } | null>;
  }
>()("rl-one/sales/OpenOrderIncreases") {
  static readonly layer = Layer.effect(
    OpenOrderIncreases,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      /** Whether line `l` of order `so` was entered at a price increase `i` came after. */
      const enteredBefore = sql.literal(
        "(so.order_date < i.effective_date OR l.created_at < i.applied_at)",
      );

      /** Lines with the increases waiting on them, of those `increases` picks from `i`. */
      const waiting = (lines: Statement.Fragment, increases: Statement.Fragment) =>
        sql`
          SELECT l.id AS "lineId", l.order_no AS "orderNo", l.line_no AS "lineNo",
                 so.order_date::text AS "orderDate", so.customer_code AS "customerCode",
                 coalesce(nullif(l.customer_po, ''), so.customer_po) AS "customerPo",
                 l.part_id AS "partId", p.part_no AS "partNo", s.item_no AS "specNo",
                 v.version_no AS "versionNo",
                 coalesce(nullif(l.description, ''), p.description) AS description,
                 ${sql.literal(nextDueOn("l"))}::text AS "nextDueOn",
                 l.quantity::float8 AS quantity,
                 (l.quantity - l.despatched_qty)::float8 AS "leftToShip",
                 so.currency_code AS "currencyCode", so.exchange_rate::float8 AS "exchangeRate",
                 l.price_unit_code AS "priceUnitCode", u.per::float8 AS "unitPer",
                 l.price::float8 AS price, l.price_source AS "priceSource",
                 l.rolled_back_at IS NOT NULL AS "rolledBack", w.increases
          FROM sales_order_lines l
          JOIN sales_orders so ON so.order_no = l.order_no
          JOIN parts p ON p.id = l.part_id
          LEFT JOIN spec_versions v ON v.id = p.spec_version_id
          LEFT JOIN specs s ON s.id = v.spec_id
          CROSS JOIN LATERAL (
            SELECT coalesce((SELECT (r.attributes->>'perValue')::numeric FROM reference_codes r
                             WHERE r.kind = 'unit' AND r.code = l.price_unit_code), 1) AS per
          ) u
          CROSS JOIN LATERAL (
            SELECT json_agg(json_build_object(
                     'id', i.id, 'name', i.name, 'effectiveDate', i.effective_date::text,
                     'pct', c.pct::float8,
                     'changes', coalesce((
                       SELECT json_agg(json_build_object(
                                'oldPrice', ch.old_price::float8,
                                'newPrice', ch.new_price::float8,
                                'currencyCode', coalesce(cp.currency_code, 'CAD'))
                              ORDER BY coalesce(ch.from_qty, b.quantity) <= l.quantity DESC,
                                       coalesce(ch.from_qty, b.quantity) DESC, ch.id)
                       FROM price_increase_changes ch
                       LEFT JOIN customer_prices cp ON cp.id = ch.customer_price_id
                       LEFT JOIN spec_qty_breaks b
                         ON b.spec_version_id = ch.spec_version_id AND b.seq = ch.seq
                       WHERE ch.increase_id = i.id
                         AND (ch.target = 'spec_break' AND ch.spec_version_id = v.id
                              OR ch.target = 'customer_band' AND cp.part_id = l.part_id
                                AND cp.customer_code = so.customer_code
                                AND (cp.delivery_address_id IS NULL
                                     OR cp.delivery_address_id = ${sql.literal(LINE_SHIP_TO("l"))}))
                     ), '[]'::json))
                   ORDER BY i.effective_date, i.id) AS increases
            FROM price_increases i
            JOIN price_increase_customers c
              ON c.increase_id = i.id AND c.customer_code = so.customer_code AND c.pct <> 0
            WHERE i.kind = 'customer' AND i.status = 'applied' AND NOT i.record_only
              AND ${enteredBefore} AND ${increases}
              -- Raised to it, kept back from it, or past it already.
              AND NOT EXISTS (SELECT 1 FROM price_increases d
                              WHERE d.id IN (l.price_increase_id, l.rolled_back_increase_id)
                                AND (d.effective_date, d.id) >= (i.effective_date, i.id))
              AND EXISTS (SELECT 1 FROM price_increase_changes ch
                          LEFT JOIN spec_versions cv ON cv.id = ch.spec_version_id
                          LEFT JOIN customer_prices cp ON cp.id = ch.customer_price_id
                          WHERE ch.increase_id = i.id
                            AND (cv.spec_id = v.spec_id
                                 OR cp.part_id = l.part_id
                                   AND cp.customer_code = so.customer_code))
          ) w
          WHERE l.status = 'open' AND l.price > 0 AND w.increases IS NOT NULL
            AND ${sql.literal(LEFT_TO_INVOICE("l"))} > 0
            -- A lot price is billed whole with the first shipment.
            AND NOT (u.per = 0 AND l.despatched_qty > 0)
            AND ${lines}
          ORDER BY "nextDueOn", l.order_no, l.line_no
        `.pipe(Effect.flatMap(decodeLines), Effect.orDie);

      /** A customer increase; with `hold`, one an undo has to wait for until this has saved. */
      const header = Effect.fn("OpenOrderIncreases.header")(function* (id: number, hold = false) {
        const [row] = yield* sql`
          SELECT kind, status, name, effective_date::text AS "effectiveDate"
          FROM price_increases WHERE id = ${id} ${hold ? sql`FOR SHARE` : sql``}
        `.pipe(Effect.flatMap(decodeHeaders), Effect.orDie);
        if (row?.kind !== "customer") {
          return yield* new NotFound({ entity: "PriceIncrease", key: String(id) });
        }
        return row;
      });

      /** Increases up to and including one, in the order they take effect. */
      const upTo = (id: number) =>
        sql`(i.effective_date, i.id) <= (SELECT o.effective_date, o.id FROM price_increases o
                                         WHERE o.id = ${id})`;

      const list = Effect.fn("OpenOrderIncreases.list")(function* (increaseId?: number) {
        if (increaseId !== undefined) yield* header(increaseId);
        const rows = yield* waiting(
          sql`true`,
          increaseId === undefined
            ? sql`i.effective_date <= ${businessDate()}::date`
            : upTo(increaseId),
        );
        const shown = rows.flatMap((line) => {
          const to = raise(line);
          // Of one increase: only the lines it is what they wait for.
          if (to === null || (increaseId !== undefined && to.increase.id !== increaseId)) return [];
          return [
            {
              ...line,
              newPrice: to.price,
              basis: to.basis,
              increaseId: to.increase.id,
              increaseName: to.increase.name,
              effectiveDate: to.increase.effectiveDate,
            },
          ];
        });
        return yield* decodeShown(shown).pipe(Effect.orDie);
      });

      /** Locks lines and works out where an increase takes them; refuses one it does not raise. */
      const lockRaised = Effect.fn("OpenOrderIncreases.lockRaised")(function* (
        increaseId: number,
        lineIds: ReadonlyArray<number>,
      ) {
        yield* sql`
          SELECT id FROM sales_order_lines WHERE id IN ${sql.in(lineIds)} ORDER BY id FOR UPDATE
        `.pipe(Effect.orDie);
        const rows = yield* waiting(sql`l.id IN ${sql.in(lineIds)}`, upTo(increaseId));
        const found = new Map(rows.map((line) => [line.lineId, { line, to: raise(line) }]));
        const raised: Array<{ readonly line: LineRow; readonly to: Raised }> = [];
        for (const id of lineIds) {
          const row = found.get(id);
          if (!row || row.to === null || row.to.increase.id !== increaseId) {
            return yield* new InvalidState({
              entity: "SalesOrderLine",
              key: String(id),
              message: `${row ? `Order ${row.line.orderNo} line ${row.line.lineNo}` : "An order line"} no longer waits for this increase: it has shipped, been closed or been priced again. Look at the list again`,
            });
          }
          raised.push({ line: row.line, to: row.to });
        }
        return raised;
      });

      const touchOrders = (lineIds: ReadonlyArray<number>) =>
        sql`
          UPDATE sales_orders SET updated_at = now()
          WHERE order_no IN (SELECT order_no FROM sales_order_lines WHERE id IN ${sql.in(lineIds)})
        `.pipe(Effect.orDie);

      const setPrice = (lineId: number, to: Raised) =>
        sql`
          UPDATE sales_order_lines l
          SET price = ${to.price}, price_increase_id = ${to.increase.id},
              pre_increase_price = ${to.before}, rolled_back_increase_id = NULL,
              rolled_back_from = NULL, rolled_back_at = NULL, rolled_back_by = NULL,
              rollback_reason = ''
          FROM (SELECT id, price, price_increase_id, pre_increase_price
                FROM sales_order_lines WHERE id = ${lineId}) was
          WHERE l.id = was.id
          RETURNING jsonb_build_object(
            'price', was.price, 'increaseId', was.price_increase_id,
            'beforePrice', was.pre_increase_price,
            'toPrice', l.price, 'toIncreaseId', l.price_increase_id) AS "raisedFrom"
        `.pipe(
          Effect.flatMap(decodeRaisedFrom),
          Effect.orDie,
          Effect.map(([row]) => row!.raisedFrom),
        );

      const raiseLines = Effect.fn("OpenOrderIncreases.raise")(
        function* (input: RaiseOrderLinePricesInput) {
          const increase = yield* header(input.increaseId, true);
          if (increase.effectiveDate > businessDate()) {
            return yield* new InvalidState({
              entity: "PriceIncrease",
              key: String(input.increaseId),
              message: `"${increase.name}" takes effect on ${dateText(increase.effectiveDate)}: orders keep their prices until then`,
            });
          }
          const shown = new Map(input.lines.map((l) => [l.lineId, l.newPrice]));
          const raised = yield* lockRaised(input.increaseId, [...shown.keys()]);
          for (const { line, to } of raised) {
            if (!samePrice(to.price, shown.get(line.lineId)!)) {
              return yield* new InvalidState({
                entity: "SalesOrderLine",
                key: String(line.lineId),
                message: `The price of order ${line.orderNo} line ${line.lineNo} has changed since you opened the list. Look at it again`,
              });
            }
            yield* setPrice(line.lineId, to);
          }
          yield* touchOrders([...shown.keys()]);
          return { lines: raised.length };
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const keep = Effect.fn("OpenOrderIncreases.keep")(
        function* (input: KeepOrderLinePricesInput) {
          const reason = input.reason.trim();
          if (reason === "") {
            return yield* new ValidationFailed({ message: "Give the reason for the exception" });
          }
          yield* header(input.increaseId, true);
          const by = yield* actorId;
          const ids = [...new Set(input.lineIds)];
          const kept = yield* lockRaised(input.increaseId, ids);
          for (const { line, to } of kept) {
            yield* sql`
              UPDATE sales_order_lines
              SET rolled_back_increase_id = ${input.increaseId}, rolled_back_from = ${to.price},
                  rolled_back_at = now(), rolled_back_by = ${by}, rollback_reason = ${reason},
                  price_increase_id = NULL, pre_increase_price = NULL
              WHERE id = ${line.lineId}
            `.pipe(Effect.orDie);
          }
          yield* touchOrders(ids);
          return { lines: kept.length };
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const ship = Effect.fn("OpenOrderIncreases.ship")(function* (
        lineIds: ReadonlyArray<number>,
        shipDate: string,
      ) {
        const prices = new Map<number, ShipPrice>();
        if (lineIds.length === 0) return prices;
        // Shipped before the increase it has been raised to since: that shipment is at the price
        // before it.
        const carried = yield* sql`
          SELECT l.id, l.pre_increase_price::float8 AS price
          FROM sales_order_lines l
          JOIN sales_orders so ON so.order_no = l.order_no
          JOIN price_increases i ON i.id = l.price_increase_id
          WHERE l.id IN ${sql.in(lineIds)} AND l.pre_increase_price IS NOT NULL
            AND i.effective_date > ${shipDate}::date AND ${enteredBefore}
        `.pipe(Effect.flatMap(decodeCarried), Effect.orDie);
        for (const { id, price } of carried) prices.set(id, { price, raisedFrom: null });
        const rows = yield* waiting(
          sql`l.id IN ${sql.in(lineIds)}`,
          sql`i.effective_date <= ${shipDate}::date`,
        );
        for (const line of rows) {
          const to = raise(line, true);
          if (to === null) continue;
          const raisedFrom = yield* setPrice(line.lineId, to);
          prices.set(line.lineId, { price: to.price, raisedFrom });
        }
        return prices;
      });

      const unship = Effect.fn("OpenOrderIncreases.unship")(function* (despatchNo: number) {
        // A later BOL that bills the new price too: it puts back what this one raised.
        yield* sql`
          UPDATE despatch_lines n
          SET raised_from = dl.raised_from || jsonb_build_object(
            'toPrice', coalesce(n.raised_from, dl.raised_from) -> 'toPrice',
            'toIncreaseId', coalesce(n.raised_from, dl.raised_from) -> 'toIncreaseId')
          FROM despatch_lines dl
          JOIN price_increases i ON i.id = (dl.raised_from ->> 'toIncreaseId')::integer
          WHERE dl.despatch_no = ${despatchNo} AND n.id = (
            SELECT min(o.id) FROM despatch_lines o
            JOIN despatch_notes d ON d.despatch_no = o.despatch_no
            WHERE o.sales_order_line_id = dl.sales_order_line_id AND o.id > dl.id
              AND o.despatch_no <> dl.despatch_no AND d.status <> 'cancelled'
              AND d.despatch_date >= i.effective_date)
        `.pipe(Effect.orDie);
        yield* sql`
          UPDATE sales_order_lines l
          SET price = (dl.raised_from ->> 'price')::numeric,
              price_increase_id = (dl.raised_from ->> 'increaseId')::integer,
              pre_increase_price = (dl.raised_from ->> 'beforePrice')::numeric
          FROM despatch_lines dl
          JOIN price_increases i ON i.id = (dl.raised_from ->> 'toIncreaseId')::integer
          WHERE dl.despatch_no = ${despatchNo} AND l.id = dl.sales_order_line_id
            AND l.price_increase_id = i.id AND l.price = (dl.raised_from ->> 'toPrice')::numeric
            AND NOT EXISTS (
              SELECT 1 FROM despatch_lines o
              JOIN despatch_notes d ON d.despatch_no = o.despatch_no
              WHERE o.sales_order_line_id = l.id AND o.id > dl.id
                AND o.despatch_no <> dl.despatch_no AND d.status <> 'cancelled'
                AND d.despatch_date >= i.effective_date)
        `.pipe(Effect.orDie);
      });

      const between = Effect.fn("OpenOrderIncreases.between")(function* (
        despatchNo: number,
        [one, other]: readonly [string, string],
      ) {
        const [row] = yield* sql`
          SELECT i.kind, i.status, i.name, i.effective_date::text AS "effectiveDate"
          FROM despatch_lines dl
          JOIN sales_order_lines l ON l.id = dl.sales_order_line_id
          JOIN sales_orders so ON so.order_no = l.order_no
          JOIN parts p ON p.id = l.part_id
          LEFT JOIN spec_versions v ON v.id = p.spec_version_id
          JOIN price_increases i ON i.kind = 'customer' AND i.status = 'applied'
                                AND NOT i.record_only
                                AND i.effective_date > least(${one}::date, ${other}::date)
                                AND i.effective_date <= greatest(${one}::date, ${other}::date)
          JOIN price_increase_customers c
            ON c.increase_id = i.id AND c.customer_code = so.customer_code AND c.pct <> 0
          WHERE dl.despatch_no = ${despatchNo} AND l.price > 0 AND ${enteredBefore}
            -- Kept back from it: the agreed price holds on either day.
            AND NOT EXISTS (SELECT 1 FROM price_increases d
                            WHERE d.id = l.rolled_back_increase_id
                              AND (d.effective_date, d.id) >= (i.effective_date, i.id))
            AND EXISTS (SELECT 1 FROM price_increase_changes ch
                        LEFT JOIN spec_versions cv ON cv.id = ch.spec_version_id
                        LEFT JOIN customer_prices cp ON cp.id = ch.customer_price_id
                        WHERE ch.increase_id = i.id
                          AND (cv.spec_id = v.spec_id
                               OR cp.part_id = l.part_id
                                 AND cp.customer_code = so.customer_code))
          ORDER BY i.effective_date, i.id
          LIMIT 1
        `.pipe(Effect.flatMap(decodeHeaders), Effect.orDie);
        return row ?? null;
      });

      return OpenOrderIncreases.of({ list, raise: raiseLines, keep, ship, unship, between });
    }),
  );
}
