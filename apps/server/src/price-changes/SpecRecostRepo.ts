import {
  type PriceChangeRpcs,
  QuoteTypeId,
  SpecRecost,
  SpecRecostBreak,
  SpecRecostItem,
  SpecRecostPreview,
  SpecRecostSummary,
  SpecStatus,
} from "@rl-one/domain";
import { type QuotingContext, runSpecCosting, unpricedBoardMessage } from "@rl-one/domain/quoting";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as SqlClient from "effect/sql/SqlClient";
import { insertRows } from "../estimating/sqlSupport.ts";
import { QuoteEngines } from "../quoting/QuoteEngines.ts";
import { QuotingSetupRepo } from "../quoting/QuotingSetupRepo.ts";
import { actorId } from "../shared/Actor.ts";
import { atOnce } from "../shared/atOnce.ts";
import type { Payloads } from "../shared/payload.ts";
import { invalid, notFound } from "../shared/refusals.ts";
import { atomic, rowAs, rowsAs, rowsOf } from "../shared/rows.ts";
import { VERSION_ORDERED } from "../shared/sampleParts.ts";
import { given, oneOr } from "../shared/sqlParts.ts";
import { SpecCostingRepo } from "../specs/SpecCostingRepo.ts";

type Sent = Payloads<typeof PriceChangeRpcs>;
type RecostScope = Sent["previewSpecRecost"];

const named = Struct.omit(SpecRecostItem.fields, ["recostable", "skipReason", "breaks"]);
const Candidate = Schema.Struct({
  ...named,
  versionId: Schema.Int,
  quoteType: Schema.NullOr(Schema.String),
  inputs: Schema.Unknown,
  ordered: Schema.Boolean,
  breaks: Schema.Array(
    Schema.Struct({
      quantity: Schema.Int,
      costPer1000: Schema.NullOr(Schema.Number),
      priceEach: Schema.NullOr(Schema.Number),
      priceFixed: Schema.Boolean,
    }),
  ),
});
type Candidate = typeof Candidate.Type;
const readCandidates = rowsAs(Candidate);

const readRuns = rowsAs(SpecRecostSummary);
const readLines = rowsOf({
  ...named,
  ...SpecRecostBreak.fields,
  status: Schema.NullOr(SpecStatus),
});
const readLabels = rowsOf({ label: Schema.String });
const readId = rowAs(Schema.Struct({ id: Schema.Int }));

const isQuoteType = Schema.is(QuoteTypeId);

const skipReasonOf = (c: Candidate): string | null => {
  if (c.status === "approved" || c.status === "live") {
    return "Approved: its prices follow customer price increases, not recosts";
  }
  if (c.status === "dead") return "Dead";
  if (c.ordered) return "Ordered: raise a new version to recost it";
  if (!isQuoteType(c.quoteType)) {
    return "Not costed on the quote engine";
  }
  return null;
};

/**
 * Each costed spec in scope is costed again with its saved inputs at today's prices and rates, as
 * `costSpec` costs one (OrderlineBOX PCKs008, PCKm007 and WIPm002).
 */
export class SpecRecostRepo extends Context.Service<SpecRecostRepo>()(
  "rl-one/price-changes/SpecRecostRepo",
  {
    make: Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const costing = yield* SpecCostingRepo;
      const setup = yield* QuotingSetupRepo;
      const engines = yield* QuoteEngines;

      const scopeLabel = Effect.fn("SpecRecostRepo.scopeLabel")(function* ({
        machineCode,
        stockBoardPartId,
        customerCode,
      }: RecostScope) {
        const parts: Array<string> = [];
        if (machineCode !== undefined) {
          const m = yield* sql`
            SELECT code || CASE WHEN description = '' THEN '' ELSE ' ' || description END AS label
            FROM machines WHERE code = ${machineCode}
          `.pipe(readLabels, oneOr(notFound("Machine", machineCode)));
          parts.push(`run on ${m.label}`);
        }
        if (stockBoardPartId !== undefined) {
          const p = yield* sql`
            SELECT part_no AS label FROM parts WHERE id = ${stockBoardPartId} AND kind = 'board'
          `.pipe(readLabels, oneOr(notFound("Board", stockBoardPartId)));
          parts.push(`are made from board ${p.label}`);
        }
        if (customerCode !== undefined) {
          const c = yield* sql`
            SELECT code || ' ' || name AS label FROM customers WHERE code = ${customerCode}
          `.pipe(readLabels, oneOr(notFound("Customer", customerCode)));
          parts.push(`belong to ${c.label}`);
        }
        return parts.length === 0 ? "Every costed item" : `Items that ${parts.join(" and ")}`;
      });

      const candidates = (scope: RecostScope, specNos?: ReadonlyArray<string>) =>
        sql`
          SELECT v.id AS "versionId", s.item_no AS "specNo", v.version_no AS "versionNo",
                 s.customer_code AS "customerCode", c.name AS "customerName", v.description,
                 v.status, sc.quote_type AS "quoteType", sc.inputs,
                 ${sql.literal(VERSION_ORDERED("v"))} AS ordered,
                 coalesce((
                   SELECT json_agg(json_build_object(
                            'quantity', b.quantity,
                            'costPer1000', b.total_cost_per_1000::float8,
                            'priceEach', b.price_each::float8,
                            'priceFixed', b.price_fixed) ORDER BY b.seq)
                   FROM spec_qty_breaks b WHERE b.spec_version_id = v.id
                 ), '[]'::json) AS breaks
          FROM specs s
          JOIN spec_versions v ON v.spec_id = s.id AND v.version_no = s.latest_version
          JOIN customers c ON c.code = s.customer_code
          LEFT JOIN spec_costings sc ON sc.spec_version_id = v.id
          WHERE ${sql.and(
            given(
              sql`NOT s.archived`,
              scope.machineCode !== undefined &&
                sql`EXISTS (SELECT 1 FROM spec_route_ops r
                            WHERE r.spec_version_id = v.id AND r.machine_code = ${scope.machineCode})`,
              scope.stockBoardPartId !== undefined &&
                sql`v.stock_board_part_id = ${scope.stockBoardPartId}`,
              scope.customerCode !== undefined && sql`s.customer_code = ${scope.customerCode}`,
              specNos !== undefined && sql`s.item_no IN ${sql.in(specNos)}`,
            ),
          )}
          ORDER BY s.customer_code, s.item_no
        `.pipe(readCandidates);

      const todaysInputs = (c: Candidate, ctx: QuotingContext) =>
        engines.atTodaysRates(c.quoteType as QuoteTypeId, c.inputs, ctx);

      const breaksOf = (c: Candidate, ctx: QuotingContext): SpecRecostItem => {
        const { breaks: before, ...base } = c;
        const skip = skipReasonOf(c);
        const skipped = (reason: string) =>
          new SpecRecostItem({ ...base, recostable: false, skipReason: reason, breaks: [] });
        if (skip !== null) return skipped(skip);
        let costed: ReturnType<typeof runSpecCosting>;
        try {
          costed = runSpecCosting(
            engines.engine(c.quoteType as QuoteTypeId),
            todaysInputs(c, ctx),
            ctx,
          );
        } catch (error) {
          return skipped(`The engine could not cost it: ${String(error)}`);
        }
        if (costed.breaks.length === 0 || costed.breaks.length > 10) {
          return skipped("Its costing has no quantity to cost, or more than 10");
        }
        const unpriced = unpricedBoardMessage(costed.result);
        if (unpriced !== null) return skipped(unpriced);
        const current = new Map(before.map((b) => [b.quantity, b]));
        const breaks = costed.breaks.map((b) => {
          const was = current.get(b.quantity);
          const pinned = was?.priceFixed === true && was.priceEach !== null;
          return new SpecRecostBreak({
            quantity: b.quantity,
            oldCostPer1000: was?.costPer1000 ?? null,
            newCostPer1000: b.costPer1000,
            oldPriceEach: was?.priceEach ?? null,
            newPriceEach: pinned ? was.priceEach : b.priceEach,
            priceFixed: pinned,
          });
        });
        const kept = new Set(costed.breaks.map((b) => b.quantity));
        const dropped = before
          .filter((b) => !kept.has(b.quantity))
          .map(
            (b) =>
              new SpecRecostBreak({
                quantity: b.quantity,
                oldCostPer1000: b.costPer1000,
                newCostPer1000: null,
                oldPriceEach: b.priceEach,
                newPriceEach: null,
                priceFixed: b.priceFixed,
              }),
          );
        return new SpecRecostItem({
          ...base,
          recostable: true,
          skipReason: null,
          breaks: [...breaks, ...dropped].sort((a, b) => a.quantity - b.quantity),
        });
      };

      const context = Effect.map(setup.context(), ({ ctx }) => ctx);

      const preview = Effect.fn("SpecRecostRepo.preview")(function* (scope: RecostScope) {
        const [label, rows, ctx] = yield* atOnce([scopeLabel(scope), candidates(scope), context]);
        const costed = rows.filter((r) => r.quoteType !== null);
        const items = costed.map((c) => breaksOf(c, ctx));
        return new SpecRecostPreview({
          scopeLabel: label,
          items: [...items.filter((i) => i.recostable), ...items.filter((i) => !i.recostable)],
          notCosted: rows.length - costed.length,
        });
      });

      const runs = sql`
        SELECT r.id, r.scope_label AS "scopeLabel", r.reason, r.created_at AS "createdAt",
               said_by(u.name, r.via_ai) AS "createdBy",
               (SELECT count(DISTINCT l.item_no)::int FROM spec_recost_lines l
                WHERE l.recost_id = r.id) AS "specCount"
        FROM spec_recosts r LEFT JOIN auth_user u ON u.id = r.created_by
      `;

      const get = Effect.fn("SpecRecostRepo.get")(function* (id: number) {
        const run = yield* sql`${runs} WHERE r.id = ${id}`.pipe(
          readRuns,
          oneOr(notFound("SpecRecost", id)),
        );
        const lines = yield* sql`
          SELECT l.item_no AS "specNo", l.version_no AS "versionNo",
                 l.customer_code AS "customerCode", coalesce(c.name, '') AS "customerName",
                 coalesce(v.description, '') AS description, v.status,
                 l.quantity, l.old_cost_per_1000::float8 AS "oldCostPer1000",
                 l.new_cost_per_1000::float8 AS "newCostPer1000",
                 l.old_price_each::float8 AS "oldPriceEach",
                 l.new_price_each::float8 AS "newPriceEach", l.price_fixed AS "priceFixed"
          FROM spec_recost_lines l
          LEFT JOIN customers c ON c.code = l.customer_code
          LEFT JOIN spec_versions v ON v.id = l.spec_version_id
          WHERE l.recost_id = ${id}
          ORDER BY l.customer_code, l.item_no, l.quantity
        `.pipe(readLines);
        const items: Array<SpecRecostItem> = [];
        for (const line of lines) {
          const last = items.at(-1);
          const brk = new SpecRecostBreak(line);
          if (last && last.specNo === line.specNo && last.versionNo === line.versionNo) {
            items[items.length - 1] = new SpecRecostItem({
              ...last,
              breaks: [...last.breaks, brk],
            });
          } else {
            items.push(
              new SpecRecostItem({
                ...line,
                status: line.status ?? "pending",
                recostable: true,
                skipReason: null,
                breaks: [brk],
              }),
            );
          }
        }
        return new SpecRecost({ ...run, items });
      });

      const apply = Effect.fn("SpecRecostRepo.apply")(function* (input: Sent["applySpecRecost"]) {
        const reason = input.reason.trim();
        if (reason === "") {
          return yield* invalid("Give the reason for the recost");
        }
        if (input.specNos.length === 0) {
          return yield* invalid("Choose at least one item to recost");
        }
        const scope = Struct.pick(input, ["machineCode", "stockBoardPartId", "customerCode"]);
        const label = yield* scopeLabel(scope);
        const by = yield* actorId;
        return yield* Effect.gen(function* () {
          const ctx = yield* context;
          const rows = yield* candidates(scope, input.specNos);
          const run = yield* sql`
                INSERT INTO spec_recosts (scope, scope_label, reason, created_by)
                VALUES (${JSON.stringify(scope)}::jsonb, ${label}, ${reason}, ${by})
                RETURNING id
              `.pipe(readId);
          let done = 0;
          for (const row of rows) {
            const item = breaksOf(row, ctx);
            if (!item.recostable || row.quoteType === null) continue;
            // As costing one spec: the inputs it was previewed at, saved with the new costs.
            const costed = yield* costing
              .cost({
                specNo: row.specNo,
                versionNo: row.versionNo,
                quoteType: row.quoteType as QuoteTypeId,
                inputs: todaysInputs(row, ctx),
              })
              .pipe(
                Effect.as(true),
                Effect.catchTag(["InvalidState", "ValidationFailed", "NotFound"], () =>
                  Effect.succeed(false),
                ),
              );
            if (!costed) continue;
            done += 1;
            const lines = item.breaks.map((b) => ({
              recost_id: run.id,
              spec_version_id: row.versionId,
              item_no: row.specNo,
              version_no: row.versionNo,
              customer_code: row.customerCode,
              quantity: b.quantity,
              old_cost_per_1000: b.oldCostPer1000,
              new_cost_per_1000: b.newCostPer1000,
              old_price_each: b.oldPriceEach,
              new_price_each: b.newPriceEach,
              price_fixed: b.priceFixed,
            }));
            yield* insertRows(sql, "spec_recost_lines", lines);
          }
          if (done === 0) {
            return yield* invalid("None of the chosen items can be recosted any more");
          }
          return run.id;
        }).pipe(atomic(sql), Effect.flatMap(get));
      });

      const list = Effect.fn("SpecRecostRepo.list")(() =>
        sql`${runs} ORDER BY r.created_at DESC, r.id DESC LIMIT 200`.pipe(readRuns),
      );

      return { preview, apply, list, get };
    }),
  },
) {
  static readonly layer = Layer.effect(SpecRecostRepo, SpecRecostRepo.make);
}
