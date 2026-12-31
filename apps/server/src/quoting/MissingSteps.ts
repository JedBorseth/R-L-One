import {
  type AddMissingRouteStepsInput,
  type CurrentUser,
  InvalidState,
  itemNumber,
  MissingRouteSteps,
  type MissingStepsJob,
  NotFound,
  type QuoteTypeId,
  type UnknownReference,
  type ValidationFailed,
} from "@rl-one/domain";
import {
  type QuotingContext,
  type SpecDraft,
  type SpecRouteDraft,
  unroutedSteps,
  unroutedText,
  withoutUnroutedTimes,
  withUnrouted,
} from "@rl-one/domain/quoting";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { RouteOps } from "../estimating/RouteOps.ts";
import { decodeRows } from "../estimating/sqlSupport.ts";
import { ProductionCalendar } from "../production/Calendar.ts";
import { noteJobChange, REPRINT, voidJobSheet } from "../production/jobChanges.ts";
import { PlanSuggestions } from "../production/PlanSuggestions.ts";
import { timerRunsOn } from "../production/runningTimers.ts";
import {
  activeMachines,
  conversionSteps,
  isRouted,
  pickedMachines,
  rememberMachines,
  routeOpOf,
  strippingOperation,
  withMachines,
} from "./conversionRoute.ts";
import { placeSteps } from "./placeSteps.ts";
import { QuoteEngines } from "./QuoteEngines.ts";
import { QuotingSetupRepo } from "./QuotingSetupRepo.ts";

const VersionRow = Schema.Struct({
  versionId: Schema.Int,
  specId: Schema.Int,
  specNo: Schema.String,
  versionNo: Schema.Int,
  archived: Schema.Boolean,
  jobNotes: Schema.String,
  internalNotes: Schema.String,
  quoteType: Schema.NullOr(Schema.String),
  inputs: Schema.Unknown,
});
type VersionRow = typeof VersionRow.Type;
const decodeVersions = decodeRows(VersionRow);

const JobRow = Schema.Struct({
  woNo: Schema.Int,
  status: Schema.String,
  quantity: Schema.Number,
  jobNotes: Schema.String,
  started: Schema.Boolean,
});
const decodeJobs = decodeRows(JobRow);

const RouteRow = Schema.Struct({ seq: Schema.Int, machineCode: Schema.String });
const decodeRoute = decodeRows(RouteRow);

/** The steps of one item (the quoted item, or a piece it is a kit of), as the quote has them. */
interface Made {
  readonly versionId: number;
  readonly numberUp: number;
  readonly drafts: ReadonlyArray<SpecRouteDraft>;
}

const wholeUp = (n: number) => Math.max(1, Number.isFinite(n) ? Math.round(n) : 1);

/**
 * The steps a quote's conversion left off the route because their rates named no RL One machine
 * (docs/quoting.md, "Steps left off the route"). They are worked out again from what the item
 * was costed on, so they go on in their quoted order with their quoted times, on the item's
 * route and on its jobs nobody has started.
 */
export class MissingSteps extends Context.Service<
  MissingSteps,
  {
    readonly get: (ref: {
      readonly specNo: string;
      readonly versionNo: number;
    }) => Effect.Effect<MissingRouteSteps, NotFound>;
    readonly add: (
      input: AddMissingRouteStepsInput,
    ) => Effect.Effect<
      MissingRouteSteps,
      NotFound | InvalidState | UnknownReference | ValidationFailed,
      CurrentUser
    >;
  }
>()("rl-one/quoting/MissingSteps") {
  static readonly layer = Layer.effect(
    MissingSteps,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const engines = yield* QuoteEngines;
      const setup = yield* QuotingSetupRepo;
      const routeOps = yield* RouteOps;
      const suggestions = yield* PlanSuggestions;

      const versionOf = Effect.fn("MissingSteps.versionOf")(function* (
        ref: { readonly specNo: string; readonly versionNo: number },
        lock = false,
      ) {
        if (lock) {
          yield* sql`
            SELECT 1 FROM specs s JOIN spec_versions v ON v.spec_id = s.id
            WHERE s.item_no = ${ref.specNo} AND v.version_no = ${ref.versionNo} FOR UPDATE OF v
          `.pipe(Effect.orDie);
        }
        const [row] = yield* decodeVersions(sql`
          SELECT v.id AS "versionId", s.id AS "specId", s.item_no AS "specNo",
                 v.version_no AS "versionNo", s.archived, v.job_notes AS "jobNotes",
                 v.internal_notes AS "internalNotes",
                 -- What it was costed on; an item from before costings were kept, its quote.
                 coalesce(c.quote_type, q.quote_type) AS "quoteType",
                 coalesce(c.inputs, q.inputs) AS inputs
          FROM specs s
          JOIN spec_versions v ON v.spec_id = s.id
          LEFT JOIN spec_costings c ON c.spec_version_id = v.id
          LEFT JOIN LATERAL (
            SELECT quote_type, inputs FROM quotes WHERE spec_id = s.id ORDER BY id DESC LIMIT 1
          ) q ON true
          WHERE s.item_no = ${ref.specNo} AND v.version_no = ${ref.versionNo}
        `);
        if (!row) {
          return yield* new NotFound({
            entity: "Spec",
            key: itemNumber(ref.specNo, ref.versionNo),
          });
        }
        return row;
      });

      /** What the engine says the item's job is; null when it cannot be worked out. */
      const draftOf = (row: VersionRow, ctx: QuotingContext): SpecDraft | null => {
        if (row.quoteType === null) return null;
        const quoteType = row.quoteType as QuoteTypeId;
        const run = engines.run(quoteType, row.inputs, ctx);
        const column = run.result.columns[0];
        return column === undefined ? null : engines.toSpec(quoteType, run.inputs, column, ctx);
      };

      const ratesKeyOf = (row: VersionRow) =>
        row.quoteType === null ? "" : engines.engine(row.quoteType as QuoteTypeId).ratesKey;

      const jobsOf = (versionIds: ReadonlyArray<number>, lock = false) =>
        Effect.gen(function* () {
          const where = sql`
            p.spec_version_id = ANY (${[...versionIds]}::int[])
            AND w.job_notes LIKE '%Not on the route (no RL One machine)%'
          `;
          // Locked first, then what has been done on them counted, as `JobFactory` does.
          if (lock) {
            yield* sql`
              SELECT w.wo_no FROM works_orders w JOIN parts p ON p.id = w.part_id
              WHERE ${where} ORDER BY w.wo_no FOR UPDATE OF w
            `.pipe(Effect.orDie);
          }
          return yield* decodeJobs(sql`
            SELECT w.wo_no AS "woNo", w.status, w.quantity::float8 AS quantity,
                   w.job_notes AS "jobNotes",
                   (w.status <> 'open'
                    OR EXISTS (SELECT 1 FROM job_operations o WHERE o.wo_no = w.wo_no
                               AND (o.completed_at IS NOT NULL OR EXISTS (
                                 SELECT 1 FROM production_bookings b
                                 WHERE b.job_operation_id = o.id)))
                    OR EXISTS (SELECT 1 FROM job_receipts r WHERE r.wo_no = w.wo_no)
                    OR EXISTS (SELECT 1 FROM material_issues i WHERE i.wo_no = w.wo_no)
                    OR ${sql.literal(timerRunsOn("w"))}) AS started
            FROM works_orders w JOIN parts p ON p.id = w.part_id
            WHERE ${where} ORDER BY w.wo_no
          `);
        });

      const leftAlone = (job: typeof JobRow.Type): MissingStepsJob => ({
        woNo: job.woNo,
        leftAlone: !job.started
          ? null
          : job.status === "open" || job.status === "in_progress"
            ? "It has started, so its route stays as it is: add a step on the job if it still has to be done."
            : `It is ${job.status.replace("_", " ")}.`,
      });

      /** The item's own steps and, for a kit of pieces, those of each piece's item. */
      const madeOf = Effect.fn("MissingSteps.madeOf")(function* (
        row: VersionRow,
        draft: SpecDraft,
      ) {
        const pieces = draft.kit?.pieces ?? [];
        if (pieces.length === 0) {
          return [
            { versionId: row.versionId, numberUp: wholeUp(draft.numberUp), drafts: draft.route },
          ];
        }
        const components = yield* sql<{ notes: string; versionId: number }>`
          SELECT c.notes, v.id AS "versionId"
          FROM spec_components c
          JOIN specs s ON s.id = c.component_spec_id
          JOIN spec_versions v ON v.spec_id = s.id AND v.version_no = s.latest_version
          WHERE c.spec_version_id = ${row.versionId} ORDER BY c.seq
        `.pipe(Effect.orDie);
        const made: Array<Made> = [
          {
            versionId: row.versionId,
            numberUp: wholeUp(draft.numberUp),
            drafts: draft.kit?.route ?? [],
          },
        ];
        for (const p of pieces) {
          const item = components.find((c) => c.notes === p.label);
          if (item) {
            made.push({
              versionId: item.versionId,
              numberUp: wholeUp(p.numberUp),
              drafts: p.route,
            });
          }
        }
        return made;
      });

      const get = Effect.fn("MissingSteps.get")(function* (ref: {
        readonly specNo: string;
        readonly versionNo: number;
      }) {
        const row = yield* versionOf(ref);
        const jobs = yield* jobsOf([row.versionId]);
        const text = [row.jobNotes, ...jobs.map((j) => j.jobNotes)]
          .map(unroutedText)
          .find((t) => t !== null);
        const nothing = { specNo: ref.specNo, versionNo: ref.versionNo };
        if (text == null) {
          return new MissingRouteSteps({ ...nothing, steps: [], byHand: [], jobs: [] });
        }
        const { ctx } = yield* setup.context();
        const known = yield* activeMachines(sql);
        const drafted = draftOf(row, ctx);
        const route = drafted === null ? [] : withMachines(drafted, known, new Map()).route;
        const { named, other } = unroutedSteps(
          text,
          route.map((r) => r.label),
        );
        return new MissingRouteSteps({
          ...nothing,
          steps: conversionSteps(
            ratesKeyOf(row),
            route.filter((r) => named.has(r.label)),
            known,
          ),
          byHand: other,
          jobs: jobs.map(leftAlone),
        });
      });

      const add = Effect.fn("MissingSteps.add")(function* (input: AddMissingRouteStepsInput) {
        yield* Effect.gen(function* () {
          const row = yield* versionOf(input, true);
          if (row.archived) {
            return yield* new InvalidState({
              entity: "Spec",
              key: itemNumber(row.specNo, row.versionNo),
              message: "The item is archived",
            });
          }
          const { ctx } = yield* setup.context();
          const known = yield* activeMachines(sql);
          const picked = yield* pickedMachines(input.machines, known);
          const drafted = input.noteOnly === true ? null : draftOf(row, ctx);
          const quotedLabels = (drafted?.route ?? []).map((r) => r.label);
          const off = new Set(
            [row, ...(yield* jobsOf([row.versionId]))].flatMap((r) => [
              ...unroutedSteps(unroutedText(r.jobNotes) ?? "", quotedLabels).named,
            ]),
          );
          const routed = (r: SpecRouteDraft) => !off.has(r.label);
          const draft = drafted === null ? null : withMachines(drafted, known, picked, routed);
          const made: ReadonlyArray<Made> =
            draft === null
              ? [{ versionId: row.versionId, numberUp: 1, drafts: [] }]
              : yield* madeOf(row, draft);
          const stripping = yield* strippingOperation(sql);
          const processes = new Set(
            (yield* sql<{ code: string }>`
              SELECT code FROM reference_codes WHERE kind = 'outside_process' AND active
            `.pipe(Effect.orDie)).map((p) => p.code),
          );
          const labels = (draft?.route ?? []).map((r) => r.label);
          /** What a note is left saying once its steps are on. */
          const leftOf = (text: string): ReadonlyArray<string> => {
            if (input.noteOnly === true) return [];
            const { named, other } = unroutedSteps(text, labels);
            const off = (draft?.route ?? []).filter(
              (r) => named.has(r.label) && !isRouted(r, known),
            );
            return [...new Set([...off.map((r) => r.label), ...other])];
          };

          /** The steps `text` names that go on a route, resolved, with their numbers. */
          const placed = Effect.fnUntraced(function* (
            text: string,
            item: Made,
            route: ReadonlyArray<typeof RouteRow.Type>,
          ) {
            const { named } = unroutedSteps(text, labels);
            const { added, renumber } = placeSteps(
              route,
              item.drafts.map((r) => ({
                machineCode: isRouted(r, known) ? r.machineCode : null,
                missing: named.has(r.label),
              })),
            );
            const steps = [...added].map(([i, seq]) => ({ draft: item.drafts[i]!, seq }));
            const ops = yield* routeOps.resolve(
              steps.map(({ draft: r, seq }) => ({
                ...routeOpOf(
                  { ...r, machineCode: r.machineCode! },
                  item.numberUp,
                  processes,
                  stripping,
                ),
                seq,
              })),
            );
            return {
              renumber,
              labels: steps.map((s) => s.draft.label),
              ops: ops.map((op) => ({
                ...op,
                piece: steps.find((s) => s.seq === op.seq)?.draft.piece ?? "outer",
              })),
            };
          });
          /** New step numbers, by way of numbers no route has: they are unique as each is saved. */
          const renumberSteps = (
            table: "spec_route_ops" | "job_operations",
            of: "spec_version_id" | "wo_no",
            id: number,
            seqs: ReadonlyMap<number, number>,
          ) =>
            seqs.size === 0
              ? Effect.void
              : Effect.gen(function* () {
                  yield* sql`
                    UPDATE ${sql(table)} o SET seq = 1000000 + x.next
                    FROM unnest(${[...seqs.keys()]}::int[], ${[...seqs.values()]}::int[])
                      AS x(now, next)
                    WHERE o.${sql(of)} = ${id} AND o.seq = x.now
                  `;
                  yield* sql`
                    UPDATE ${sql(table)} SET seq = seq - 1000000
                    WHERE ${sql(of)} = ${id} AND seq > 1000000
                  `;
                });

          const quoted = unroutedText(row.jobNotes);
          for (const item of made) {
            // A kit's note names its pieces' steps too.
            const text = quoted;
            if (text !== null) {
              const route = yield* decodeRoute(sql`
                SELECT seq, machine_code AS "machineCode" FROM spec_route_ops
                WHERE spec_version_id = ${item.versionId} ORDER BY seq
              `);
              const { ops, renumber } = yield* placed(text, item, route);
              yield* renumberSteps("spec_route_ops", "spec_version_id", item.versionId, renumber);
              for (const op of ops) {
                yield* sql`
                  INSERT INTO spec_route_ops ${sql.insert({ spec_version_id: item.versionId, ...op })}
                `;
              }
            }
            const own = item.versionId === row.versionId;
            const jobs = own
              ? yield* jobsOf([item.versionId], true)
              : // A piece's job has no note of its own: the kit's says what it lacks.
                text === null
                ? []
                : yield* decodeJobs(sql`
                    SELECT w.wo_no AS "woNo", w.status, w.quantity::float8 AS quantity,
                           ${`Not on the route (no RL One machine): ${text}`}::text AS "jobNotes",
                           (w.status <> 'open' OR ${sql.literal(timerRunsOn("w"))}
                            OR EXISTS (SELECT 1 FROM job_operations o
                                       LEFT JOIN production_bookings b ON b.job_operation_id = o.id
                                       WHERE o.wo_no = w.wo_no
                                         AND (o.completed_at IS NOT NULL OR b.id IS NOT NULL))
                            OR EXISTS (SELECT 1 FROM job_receipts r WHERE r.wo_no = w.wo_no)
                            OR EXISTS (SELECT 1 FROM material_issues i WHERE i.wo_no = w.wo_no))
                             AS started
                    FROM works_orders w JOIN parts p ON p.id = w.part_id
                    WHERE p.spec_version_id = ${item.versionId}
                    ORDER BY w.wo_no
                  `);
            for (const job of jobs) {
              if (job.started) continue;
              const said = unroutedText(job.jobNotes) ?? "";
              const route = yield* decodeRoute(sql`
                SELECT seq, machine_code AS "machineCode" FROM job_operations
                WHERE wo_no = ${job.woNo} ORDER BY seq
              `);
              const { ops, renumber, labels: names } = yield* placed(said, item, route);
              if (own) {
                yield* sql`
                  UPDATE works_orders SET job_notes = ${withUnrouted(job.jobNotes, leftOf(said))}
                  WHERE wo_no = ${job.woNo}
                `;
              }
              if (ops.length === 0) {
                // The note it printed is gone, but nothing the floor does has changed.
                continue;
              }
              yield* renumberSteps("job_operations", "wo_no", job.woNo, renumber);
              const ids: Array<number> = [];
              for (const op of ops) {
                const [step] = yield* sql<{ id: number }>`
                  INSERT INTO job_operations ${sql.insert({
                    wo_no: job.woNo,
                    planned_qty: job.quantity,
                    ...op,
                  })}
                  RETURNING id
                `;
                ids.push(step!.id);
              }
              yield* suggestions.plan(job.woNo, ids);
              const what = `${names.length === 1 ? "step" : "steps"} added: ${names.join(", ")}`;
              const voided = yield* voidJobSheet(sql, job.woNo, what);
              yield* noteJobChange(
                sql,
                job.woNo,
                `${what[0]!.toUpperCase()}${what.slice(1)}.${voided ? REPRINT : ""}`,
              );
            }
          }
          if (quoted !== null) {
            const left = leftOf(quoted);
            yield* sql`
              UPDATE spec_versions
              SET job_notes = ${withUnrouted(row.jobNotes, left)},
                  internal_notes = ${withoutUnroutedTimes(row.internalNotes, left)},
                  updated_at = now()
              WHERE id = ${row.versionId}
            `;
          }
          yield* rememberMachines(sql, engines, ctx, ratesKeyOf(row), picked, known);
        }).pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die));
        return yield* get(input);
      });

      return MissingSteps.of({ get, add });
    }),
  ).pipe(
    Layer.provide([PlanSuggestions.layer, RouteOps.layer]),
    Layer.provide(ProductionCalendar.layer),
  );
}
