import {
  type CurrentUser,
  NotFound,
  QuoteTypeId,
  SpecRecost,
  SpecRecostBreak,
  SpecRecostItem,
  SpecRecostPreview,
  SpecRecostSummary,
  SpecStatus,
  ValidationFailed,
} from "@rl-one/domain";
import { type QuotingContext, runSpecCosting, unpricedBoardMessage } from "@rl-one/domain/quoting";
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { decodeRows } from "../estimating/sqlSupport.ts";
import { QuoteEngines } from "../quoting/QuoteEngines.ts";
import { QuotingSetupRepo } from "../quoting/QuotingSetupRepo.ts";
import { actorId } from "../shared/Actor.ts";
import { VERSION_ORDERED } from "../shared/sampleParts.ts";
import { SpecCostingRepo } from "../specs/SpecCostingRepo.ts";

export interface RecostScope {
  readonly machineCode?: string;
  readonly stockBoardPartId?: number;
  readonly customerCode?: string;
}

const Candidate = Schema.Struct({
  versionId: Schema.Int,
  specNo: Schema.String,
  versionNo: Schema.Int,
  customerCode: Schema.String,
  customerName: Schema.String,
  description: Schema.String,
  status: SpecStatus,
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

const Run = Schema.Struct({
  id: Schema.Int,
  scopeLabel: Schema.String,
  reason: Schema.String,
  createdAt: Schema.Date,
  createdBy: Schema.NullOr(Schema.String),
  specCount: Schema.Int,
});

const Line = Schema.Struct({
  specNo: Schema.String,
  versionNo: Schema.Int,
  customerCode: Schema.String,
  customerName: Schema.String,
  description: Schema.String,
  status: Schema.NullOr(SpecStatus),
  quantity: Schema.Int,
  oldCostPer1000: Schema.NullOr(Schema.Number),
  newCostPer1000: Schema.NullOr(Schema.Number),
  oldPriceEach: Schema.NullOr(Schema.Number),
  newPriceEach: Schema.NullOr(Schema.Number),
  priceFixed: Schema.Boolean,
});

const isQuoteType = Schema.is(QuoteTypeId);

/** Why a costed version is not recosted; null when it is. */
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
 * Recosting many specs at once (OrderlineBOX PCKs008 Spec Rate Change, PCKm007's Recost and
 * WIPm002's recost spec process cost): each costed spec in scope is costed again on the quote
 * engine with its saved inputs, from today's price books, quoting rates and FX, as `costSpec`
 * costs one (rates the inputs copied from Setup at today's too), and every break's old and new
 * cost and price is recorded with the reason.
 */
export class SpecRecostRepo extends Context.Service<
  SpecRecostRepo,
  {
    readonly preview: (scope: RecostScope) => Effect.Effect<SpecRecostPreview, NotFound>;
    readonly apply: (
      input: RecostScope & {
        readonly specNos: ReadonlyArray<string>;
        readonly reason: string;
      },
    ) => Effect.Effect<SpecRecost, NotFound | ValidationFailed, CurrentUser>;
    readonly list: () => Effect.Effect<ReadonlyArray<SpecRecostSummary>>;
    readonly get: (id: number) => Effect.Effect<SpecRecost, NotFound>;
  }
>()("rl-one/price-changes/SpecRecostRepo") {
  static readonly layer = Layer.effect(
    SpecRecostRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const costing = yield* SpecCostingRepo;
      const setup = yield* QuotingSetupRepo;
      const engines = yield* QuoteEngines;
      const decodeCandidates = decodeRows(Candidate);
      const decodeRuns = decodeRows(Run);
      const decodeLines = decodeRows(Line);
      const decodeLabel = decodeRows(Schema.Struct({ label: Schema.String }));

      const scopeLabel = Effect.fn("SpecRecostRepo.scopeLabel")(function* (scope: RecostScope) {
        const parts: Array<string> = [];
        if (scope.machineCode !== undefined) {
          const [m] = yield* decodeLabel(sql`
            SELECT code || CASE WHEN description = '' THEN '' ELSE ' ' || description END AS label
            FROM machines WHERE code = ${scope.machineCode}
          `);
          if (!m) return yield* new NotFound({ entity: "Machine", key: scope.machineCode });
          parts.push(`run on ${m.label}`);
        }
        if (scope.stockBoardPartId !== undefined) {
          const [p] = yield* decodeLabel(sql`
            SELECT part_no AS label FROM parts
            WHERE id = ${scope.stockBoardPartId} AND kind = 'board'
          `);
          if (!p) {
            return yield* new NotFound({ entity: "Board", key: String(scope.stockBoardPartId) });
          }
          parts.push(`are made from board ${p.label}`);
        }
        if (scope.customerCode !== undefined) {
          const [c] = yield* decodeLabel(sql`
            SELECT code || ' ' || name AS label FROM customers WHERE code = ${scope.customerCode}
          `);
          if (!c) return yield* new NotFound({ entity: "Customer", key: scope.customerCode });
          parts.push(`belong to ${c.label}`);
        }
        return parts.length === 0 ? "Every costed item" : `Items that ${parts.join(" and ")}`;
      });

      /** The latest version of each current spec in scope, with its saved costing. */
      const candidates = (scope: RecostScope, specNos?: ReadonlyArray<string>) =>
        decodeCandidates(sql`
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
          WHERE ${sql.and([
            sql`NOT s.archived`,
            scope.machineCode === undefined
              ? sql`true`
              : sql`EXISTS (SELECT 1 FROM spec_route_ops r
                            WHERE r.spec_version_id = v.id AND r.machine_code = ${scope.machineCode})`,
            scope.stockBoardPartId === undefined
              ? sql`true`
              : sql`v.stock_board_part_id = ${scope.stockBoardPartId}`,
            scope.customerCode === undefined
              ? sql`true`
              : sql`s.customer_code = ${scope.customerCode}`,
            specNos === undefined ? sql`true` : sql`s.item_no IN ${sql.in(specNos)}`,
          ])}
          ORDER BY s.customer_code, s.item_no
        `);

      /** The saved inputs with the rates they copied from Setup at today's. */
      const todaysInputs = (c: Candidate, ctx: QuotingContext) =>
        engines.atTodaysRates(c.quoteType as QuoteTypeId, c.inputs, ctx);

      const breaksOf = (c: Candidate, ctx: QuotingContext): SpecRecostItem => {
        const base = {
          specNo: c.specNo,
          versionNo: c.versionNo,
          customerCode: c.customerCode,
          customerName: c.customerName,
          description: c.description,
          status: c.status,
        };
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
        const current = new Map(c.breaks.map((b) => [b.quantity, b]));
        const breaks = costed.breaks.map((b) => {
          const was = current.get(b.quantity);
          const pinned = was?.priceFixed === true && was.priceEach !== null;
          return new SpecRecostBreak({
            quantity: b.quantity,
            oldCostPer1000: was?.costPer1000 ?? null,
            newCostPer1000: b.costPer1000,
            oldPriceEach: was?.priceEach ?? null,
            newPriceEach: pinned ? (was?.priceEach ?? b.priceEach) : b.priceEach,
            priceFixed: pinned,
          });
        });
        const kept = new Set(costed.breaks.map((b) => b.quantity));
        const dropped = c.breaks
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
        const label = yield* scopeLabel(scope);
        const rows = yield* candidates(scope);
        const ctx = yield* context;
        const costed = rows.filter((r) => r.quoteType !== null);
        const items = costed.map((c) => breaksOf(c, ctx));
        return new SpecRecostPreview({
          scopeLabel: label,
          items: [...items.filter((i) => i.recostable), ...items.filter((i) => !i.recostable)],
          notCosted: rows.length - costed.length,
        });
      });

      const linesOf = (recostId: number) =>
        decodeLines(sql`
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
          WHERE l.recost_id = ${recostId}
          ORDER BY l.customer_code, l.item_no, l.quantity
        `);

      const get = Effect.fn("SpecRecostRepo.get")(function* (id: number) {
        const [run] = yield* decodeRuns(sql`
          SELECT r.id, r.scope_label AS "scopeLabel", r.reason, r.created_at AS "createdAt",
                 said_by(u.name, r.via_ai) AS "createdBy",
                 (SELECT count(DISTINCT l.item_no)::int FROM spec_recost_lines l
                  WHERE l.recost_id = r.id) AS "specCount"
          FROM spec_recosts r LEFT JOIN auth_user u ON u.id = r.created_by
          WHERE r.id = ${id}
        `);
        if (!run) return yield* new NotFound({ entity: "SpecRecost", key: String(id) });
        const lines = yield* linesOf(id);
        const items: Array<SpecRecostItem> = [];
        for (const line of lines) {
          const last = items.at(-1);
          const brk = new SpecRecostBreak({
            quantity: line.quantity,
            oldCostPer1000: line.oldCostPer1000,
            newCostPer1000: line.newCostPer1000,
            oldPriceEach: line.oldPriceEach,
            newPriceEach: line.newPriceEach,
            priceFixed: line.priceFixed,
          });
          if (last && last.specNo === line.specNo && last.versionNo === line.versionNo) {
            items[items.length - 1] = new SpecRecostItem({
              ...last,
              breaks: [...last.breaks, brk],
            });
          } else {
            items.push(
              new SpecRecostItem({
                specNo: line.specNo,
                versionNo: line.versionNo,
                customerCode: line.customerCode,
                customerName: line.customerName,
                description: line.description,
                status: line.status ?? "pending",
                recostable: true,
                skipReason: null,
                breaks: [brk],
              }),
            );
          }
        }
        return new SpecRecost({
          id: run.id,
          scopeLabel: run.scopeLabel,
          reason: run.reason,
          createdAt: run.createdAt,
          createdBy: run.createdBy,
          items,
        });
      });

      const apply = Effect.fn("SpecRecostRepo.apply")(function* (
        input: RecostScope & { readonly specNos: ReadonlyArray<string>; readonly reason: string },
      ) {
        const reason = input.reason.trim();
        if (reason === "") {
          return yield* new ValidationFailed({ message: "Give the reason for the recost" });
        }
        if (input.specNos.length === 0) {
          return yield* new ValidationFailed({ message: "Choose at least one item to recost" });
        }
        const scope: RecostScope = {
          ...(input.machineCode === undefined ? {} : { machineCode: input.machineCode }),
          ...(input.stockBoardPartId === undefined
            ? {}
            : { stockBoardPartId: input.stockBoardPartId }),
          ...(input.customerCode === undefined ? {} : { customerCode: input.customerCode }),
        };
        const label = yield* scopeLabel(scope);
        const by = yield* actorId;
        const id = yield* sql
          .withTransaction(
            Effect.gen(function* () {
              const ctx = yield* context;
              const rows = yield* candidates(scope, input.specNos);
              const [run] = yield* decodeRows(Schema.Struct({ id: Schema.Int }))(sql`
                INSERT INTO spec_recosts (scope, scope_label, reason, created_by)
                VALUES (${JSON.stringify(scope)}::jsonb, ${label}, ${reason}, ${by})
                RETURNING id
              `);
              const recostId = run!.id;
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
                    Effect.catchTags({
                      InvalidState: () => Effect.succeed(false),
                      ValidationFailed: () => Effect.succeed(false),
                      NotFound: () => Effect.succeed(false),
                    }),
                  );
                if (!costed) continue;
                done += 1;
                const lines: Array<Record<string, unknown>> = item.breaks.map((b) => ({
                  recost_id: recostId,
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
                if (Arr.isReadonlyArrayNonEmpty(lines)) {
                  yield* sql`INSERT INTO spec_recost_lines ${sql.insert(lines)}`;
                }
              }
              if (done === 0) {
                return yield* new ValidationFailed({
                  message: "None of the chosen items can be recosted any more",
                });
              }
              return recostId;
            }),
          )
          .pipe(Effect.catchTag("SqlError", Effect.die));
        return yield* get(id);
      });

      const list = Effect.fn("SpecRecostRepo.list")(function* () {
        const runs = yield* decodeRuns(sql`
          SELECT r.id, r.scope_label AS "scopeLabel", r.reason, r.created_at AS "createdAt",
                 said_by(u.name, r.via_ai) AS "createdBy",
                 (SELECT count(DISTINCT l.item_no)::int FROM spec_recost_lines l
                  WHERE l.recost_id = r.id) AS "specCount"
          FROM spec_recosts r LEFT JOIN auth_user u ON u.id = r.created_by
          ORDER BY r.created_at DESC, r.id DESC
          LIMIT 200
        `);
        return runs.map((r) => new SpecRecostSummary(r));
      });

      return SpecRecostRepo.of({ preview, apply, list, get });
    }),
  );
}
