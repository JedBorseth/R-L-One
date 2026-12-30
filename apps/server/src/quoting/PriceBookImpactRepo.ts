import {
  businessDate,
  NotFound,
  PriceBook,
  PriceBookImpact,
  type PriceBookImpactInput,
  PriceImpactRow,
  type QuoteTypeId,
} from "@rl-one/domain";
import { marginOf, type QuotingContext, r2, r4, withQuoteRates } from "@rl-one/domain/quoting";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { decodeRows } from "../estimating/sqlSupport.ts";
import { PriceBookRepo } from "./PriceBookRepo.ts";
import { raiseBookBody } from "./PriceIncreaseRepo.ts";
import { QuoteEngines } from "./QuoteEngines.ts";
import { QuotingSetupRepo } from "./QuotingSetupRepo.ts";

const Break = Schema.Struct({ quantity: Schema.Number, priceEach: Schema.Number });

/** An item or a quote as it is costed: its type, its saved inputs and what it sells at. */
const Costed = Schema.Struct({
  kind: Schema.Literals(["item", "quote"]),
  key: Schema.String,
  label: Schema.String,
  status: Schema.String,
  customerCode: Schema.NullOr(Schema.String),
  customerName: Schema.String,
  description: Schema.String,
  quoteType: Schema.String,
  inputs: Schema.Unknown,
  fxUSDCAD: Schema.NullOr(Schema.Number),
  usdSell: Schema.NullOr(Schema.Number),
  breaks: Schema.Array(Break),
});
type Costed = typeof Costed.Type;

const Increase = Schema.Struct({
  bookCode: Schema.NullOr(Schema.String),
  effectiveDate: Schema.String,
  pct: Schema.Number,
  includeSetup: Schema.Boolean,
  gradeIds: Schema.Array(Schema.String),
  rounding: Schema.Literals(["none", "nearest", "up", "down"]),
  raised: Schema.Boolean,
  before: Schema.Unknown,
  after: Schema.Unknown,
});

const decodeBook = Schema.decodeUnknownEffect(PriceBook);

/**
 * Which items and open quotes a board price change leaves short on margin (docs/quoting.md,
 * "What a price change does to margins"). Everything with a saved costing is costed with the
 * book as it was and as it will be, all else the same, and its margin worked out at the price it
 * sells at now: the item's quantity breaks, or the quote's saved prices. Nothing is changed.
 */
export class PriceBookImpactRepo extends Context.Service<
  PriceBookImpactRepo,
  { readonly impact: (input: PriceBookImpactInput) => Effect.Effect<PriceBookImpact, NotFound> }
>()("rl-one/quoting/PriceBookImpactRepo") {
  static readonly layer = Layer.effect(
    PriceBookImpactRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const books = yield* PriceBookRepo;
      const setup = yield* QuotingSetupRepo;
      const engines = yield* QuoteEngines;
      const decodeCosted = decodeRows(Costed);
      const decodeIncreases = decodeRows(Increase);
      const decodeCount = decodeRows(Schema.Struct({ n: Schema.Int }));

      /** The book before and after the change asked about; null when it never had another list. */
      const versions = Effect.fn("PriceBookImpactRepo.versions")(function* (
        input: PriceBookImpactInput,
        book: PriceBook,
      ) {
        const withBody = (body: unknown) =>
          decodeBook({ ...book, active: true, body }).pipe(Effect.orDie);
        if (input.scheduledId !== undefined) {
          const waiting = (yield* books.scheduled(book.code)).find(
            (w) => w.id === input.scheduledId,
          );
          if (!waiting) {
            return yield* new NotFound({
              entity: "ScheduledPriceBook",
              key: String(input.scheduledId),
            });
          }
          const { body, currency, effectiveDate } = waiting;
          return { before: book, after: new PriceBook({ ...book, body, currency, effectiveDate }) };
        }
        if (input.increaseId !== undefined) {
          const [increase] = yield* decodeIncreases(sql`
            SELECT pi.book_code AS "bookCode", pi.effective_date::text AS "effectiveDate",
                   pi.default_pct::float8 AS pct, pi.include_setup AS "includeSetup",
                   pi.grade_ids AS "gradeIds", pi.rounding, ch.id IS NOT NULL AS raised,
                   hist.body AS "before", ch.new_body AS "after"
            FROM price_increases pi
            LEFT JOIN price_increase_changes ch
              ON ch.increase_id = pi.id AND ch.target = 'price_book'
            LEFT JOIN board_price_book_history hist ON hist.id = ch.book_history_id
            WHERE pi.id = ${input.increaseId} AND pi.kind = 'supplier' AND NOT pi.record_only
          `);
          if (!increase || increase.bookCode !== book.code) {
            return yield* new NotFound({ entity: "PriceIncrease", key: String(input.increaseId) });
          }
          const effectiveDate = increase.effectiveDate as PriceBook["effectiveDate"];
          if (increase.raised) {
            if (increase.before === null) return null;
            return {
              before: yield* withBody(increase.before),
              after: new PriceBook({ ...(yield* withBody(increase.after)), effectiveDate }),
            };
          }
          const raised = raiseBookBody(book.body, increase.pct, increase.includeSetup, {
            gradeIds: increase.gradeIds,
            rounding: increase.rounding,
          });
          return {
            before: book,
            after: new PriceBook({ ...(yield* withBody(raised)), effectiveDate }),
          };
        }
        const [last] = yield* books.history(book.code);
        return last ? { before: new PriceBook({ ...book, body: last.body }), after: book } : null;
      });

      /** Current items with a saved costing, at the version on sale (else the latest). */
      const items = decodeCosted(sql`
        SELECT 'item' AS kind, s.item_no AS key, item_number(s.item_no, v.version_no) AS label,
               v.status, s.customer_code AS "customerCode", c.name AS "customerName",
               v.description, sc.quote_type AS "quoteType", sc.inputs,
               NULL::float8 AS "fxUSDCAD", NULL::float8 AS "usdSell",
               (SELECT json_agg(json_build_object('quantity', b.quantity,
                                                  'priceEach', b.price_each::float8)
                                ORDER BY b.seq)
                FROM spec_qty_breaks b
                WHERE b.spec_version_id = v.id AND b.price_each > 0) AS breaks
        FROM specs s
        JOIN customers c ON c.code = s.customer_code
        JOIN LATERAL (
          SELECT * FROM spec_versions o WHERE o.spec_id = s.id
          ORDER BY o.status IN ('approved', 'live') DESC, o.version_no DESC LIMIT 1
        ) v ON v.status <> 'dead'
        JOIN spec_costings sc ON sc.spec_version_id = v.id
        WHERE NOT s.archived
          AND EXISTS (SELECT 1 FROM spec_qty_breaks b
                      WHERE b.spec_version_id = v.id AND b.price_each > 0)
        ORDER BY s.item_no
      `);

      const itemsNotCosted = decodeCount(sql`
        SELECT count(*)::int AS n FROM specs s
        JOIN LATERAL (
          SELECT * FROM spec_versions o WHERE o.spec_id = s.id
          ORDER BY o.status IN ('approved', 'live') DESC, o.version_no DESC LIMIT 1
        ) v ON v.status <> 'dead'
        WHERE NOT s.archived
          AND NOT EXISTS (SELECT 1 FROM spec_costings sc WHERE sc.spec_version_id = v.id)
      `).pipe(Effect.map((rows) => rows[0]?.n ?? 0));

      /** Quotes a customer could still take up: drafts, and those sent that have not expired. */
      const quotes = (today: string) =>
        decodeCosted(sql`
          SELECT 'quote' AS kind, q.quote_no::text AS key, q.reference AS label, q.status,
                 q.customer_code AS "customerCode", coalesce(c.name, '') AS "customerName",
                 coalesce(nullif(q.title, ''), q.description) AS description,
                 q.quote_type AS "quoteType", q.inputs, q.fx_usdcad::float8 AS "fxUSDCAD",
                 q.usd_sell::float8 AS "usdSell",
                 (SELECT json_agg(json_build_object('quantity', b.quantity::float8,
                                                    'priceEach', b.unit_price::float8)
                                  ORDER BY b.seq)
                  FROM quote_breaks b WHERE b.quote_id = q.id AND b.unit_price > 0) AS breaks
          FROM quotes q LEFT JOIN customers c ON c.code = q.customer_code
          WHERE (q.status = 'draft'
                 OR q.status = 'sent' AND q.quote_date + q.valid_days >= ${today}::date)
            AND NOT EXISTS (SELECT 1 FROM quotes r WHERE r.requote_of_id = q.id)
            AND EXISTS (SELECT 1 FROM quote_breaks b WHERE b.quote_id = q.id AND b.unit_price > 0)
          ORDER BY q.quote_no
        `);

      /** Each quantity's cost per piece; null when the board has no price. */
      const costs = (row: Costed, ctx: QuotingContext) => {
        const rates =
          row.fxUSDCAD === null || row.usdSell === null
            ? null
            : { fxUSDCAD: row.fxUSDCAD, usdSell: row.usdSell };
        const { result } = engines.run(
          row.quoteType as QuoteTypeId,
          row.inputs,
          withQuoteRates(ctx, rates),
        );
        return new Map(
          result.columns.map((c) => [
            r2(c.qty),
            c.unpriced === undefined && Number.isFinite(c.costPerPc) && c.costPerPc > 0
              ? c.costPerPc
              : null,
          ]),
        );
      };

      const impact = Effect.fn("PriceBookImpactRepo.impact")(function* (
        input: PriceBookImpactInput,
      ) {
        const book = yield* books.get(input.code);
        const target =
          input.targetMarginPct === undefined
            ? (yield* setup.settings()).approval.minMarginPct || null
            : input.targetMarginPct;
        const change = yield* versions(input, book);
        const base = { bookCode: book.code, targetMarginPct: target };
        if (change === null) {
          return new PriceBookImpact({
            ...base,
            effectiveDate: null,
            rows: [],
            itemsChecked: 0,
            quotesChecked: 0,
            itemsNotCosted: yield* itemsNotCosted,
          });
        }
        const ctx = yield* setup.compareBooks(change.before, change.after);
        const costed = [...(yield* items), ...(yield* quotes(businessDate()))];
        const rows: Array<PriceImpactRow> = [];
        for (const row of costed) {
          const was = costs(row, ctx.before);
          const now = costs(row, ctx.after);
          let worst: PriceImpactRow | null = null;
          for (const b of row.breaks) {
            const oldCost = was.get(r2(b.quantity));
            const newCost = now.get(r2(b.quantity));
            if (oldCost == null || newCost == null) continue;
            const oldMargin = marginOf(b.priceEach, oldCost);
            const newMargin = marginOf(b.priceEach, newCost);
            if (newMargin > oldMargin - 0.005) continue;
            if (target !== null && newMargin >= target) continue;
            if (worst !== null && worst.newMarginPct <= newMargin) continue;
            const {
              quoteType: _t,
              inputs: _i,
              breaks: _b,
              fxUSDCAD: _f,
              usdSell: _u,
              ...who
            } = row;
            worst = new PriceImpactRow({
              ...who,
              customerCode: who.customerCode as PriceImpactRow["customerCode"],
              quantity: b.quantity,
              priceEach: b.priceEach,
              oldCostEach: r4(oldCost),
              newCostEach: r4(newCost),
              oldMarginPct: r2(oldMargin),
              newMarginPct: r2(newMargin),
            });
          }
          if (worst !== null) rows.push(worst);
        }
        return new PriceBookImpact({
          ...base,
          effectiveDate: change.after.effectiveDate,
          rows: rows.sort((a, b) => a.newMarginPct - b.newMarginPct),
          itemsChecked: costed.filter((r) => r.kind === "item").length,
          quotesChecked: costed.filter((r) => r.kind === "quote").length,
          itemsNotCosted: yield* itemsNotCosted,
        });
      });

      return PriceBookImpactRepo.of({ impact });
    }),
  );

  /** With what it reads through; needs `SqlClient`. */
  static readonly live = PriceBookImpactRepo.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        PriceBookRepo.layer,
        QuotingSetupRepo.layer.pipe(Layer.provide(QuoteEngines.layer)),
        QuoteEngines.layer,
      ),
    ),
  );
}
