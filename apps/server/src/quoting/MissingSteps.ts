import {
  itemNumber,
  MissingRouteSteps,
  type MissingStepsJob,
  type QuoteRpcs,
  QuoteTypeId,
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
import type * as Statement from "effect/sql/Statement";
import { RouteOps } from "../estimating/RouteOps.ts";
import { ProductionCalendar } from "../production/Calendar.ts";
import { noteJobChange, REPRINT, voidJobSheet } from "../production/jobChanges.ts";
import { PlanSuggestions } from "../production/PlanSuggestions.ts";
import type { Payloads } from "../shared/payload.ts";
import { invalidState, notFound } from "../shared/refusals.ts";
import { atomic, rowAs, rowsAs, rowsOf } from "../shared/rows.ts";
import { oneOr } from "../shared/sqlParts.ts";
import { JOB_STARTED } from "../specs/itemChanges.ts";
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

type Sent = Payloads<typeof QuoteRpcs>;

const VersionRow = Schema.Struct({
  versionId: Schema.Int,
  specNo: Schema.String,
  versionNo: Schema.Int,
  archived: Schema.Boolean,
  jobNotes: Schema.String,
  internalNotes: Schema.String,
  quoteType: Schema.NullOr(QuoteTypeId),
  inputs: Schema.Unknown,
});
type VersionRow = typeof VersionRow.Type;
const readVersions = rowsAs(VersionRow);

const JobRow = Schema.Struct({
  woNo: Schema.Int,
  status: Schema.String,
  quantity: Schema.Number,
  jobNotes: Schema.String,
  started: Schema.Boolean,
});
const readJobs = rowsAs(JobRow);
const readRoute = rowsOf({ seq: Schema.Int, machineCode: Schema.String });
const readComponents = rowsOf({ notes: Schema.String, versionId: Schema.Int });
const readCodes = rowsOf({ code: Schema.String });
const readId = rowAs(Schema.Struct({ id: Schema.Int }));

/** An item's route or a job's: the table of its steps, and the column and number it goes by. */
type RouteOf = readonly [
  ...(["spec_route_ops", "spec_version_id"] | ["job_operations", "wo_no"]),
  id: number,
];

const LEFT_OFF = "Not on the route (no RL One machine)";

interface Made {
  readonly versionId: number;
  readonly numberUp: number;
  readonly drafts: ReadonlyArray<SpecRouteDraft>;
}

const wholeUp = (n: number) => Math.max(1, Number.isFinite(n) ? Math.round(n) : 1);

/**
 * The steps a quote's conversion left off the route (docs/quoting.md, "Steps left off the route"),
 * worked out again from what the item was costed on.
 */
export class MissingSteps extends Context.Service<MissingSteps>()("rl-one/quoting/MissingSteps", {
  make: Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const engines = yield* QuoteEngines;
    const setup = yield* QuotingSetupRepo;
    const routeOps = yield* RouteOps;
    const suggestions = yield* PlanSuggestions;

    const versionOf = Effect.fn("MissingSteps.versionOf")(function* (
      ref: Sent["getMissingRouteSteps"],
      lock = false,
    ) {
      if (lock) {
        yield* sql`
            SELECT 1 FROM specs s JOIN spec_versions v ON v.spec_id = s.id
            WHERE s.item_no = ${ref.specNo} AND v.version_no = ${ref.versionNo} FOR UPDATE OF v
          `.pipe(Effect.orDie);
      }
      return yield* sql`
          SELECT v.id AS "versionId", s.item_no AS "specNo",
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
        `.pipe(readVersions, oneOr(notFound("Spec", itemNumber(ref.specNo, ref.versionNo))));
    });

    const draftOf = (row: VersionRow, ctx: QuotingContext): SpecDraft | null => {
      if (row.quoteType === null) return null;
      const run = engines.run(row.quoteType, row.inputs, ctx);
      const column = run.result.columns[0];
      return column === undefined ? null : engines.toSpec(row.quoteType, run.inputs, column, ctx);
    };

    const ratesKeyOf = (row: VersionRow) =>
      row.quoteType === null ? "" : engines.engine(row.quoteType).ratesKey;

    /** The jobs `where`, and whether each has been started; with the notes it is read as having. */
    const jobsWhere = (where: Statement.Fragment, jobNotes = sql`w.job_notes`) =>
      sql`
            SELECT w.wo_no AS "woNo", w.status, w.quantity::float8 AS quantity,
                   ${jobNotes} AS "jobNotes",
                   (${sql.literal(JOB_STARTED("w"))}
                    OR EXISTS (SELECT 1 FROM job_operations o
                               WHERE o.wo_no = w.wo_no AND o.completed_at IS NOT NULL)) AS started
            FROM works_orders w JOIN parts p ON p.id = w.part_id
            WHERE ${where} ORDER BY w.wo_no
          `.pipe(readJobs);

    const jobsOf = (versionId: number) => jobsWhere(notedOn(versionId));
    const notedOn = (versionId: number) => sql`
            p.spec_version_id = ${versionId} AND w.job_notes LIKE ${`%${LEFT_OFF}%`}
          `;

    const leftAlone = (job: typeof JobRow.Type): MissingStepsJob => ({
      woNo: job.woNo,
      leftAlone: !job.started
        ? null
        : job.status === "open" || job.status === "in_progress"
          ? "It has started, so its route stays as it is: add a step on the job if it still has to be done."
          : `It is ${job.status.replace("_", " ")}.`,
    });

    const madeOf = Effect.fn("MissingSteps.madeOf")(function* (row: VersionRow, draft: SpecDraft) {
      const pieces = draft.kit?.pieces ?? [];
      const own: Made = {
        versionId: row.versionId,
        numberUp: wholeUp(draft.numberUp),
        drafts: draft.kit && pieces.length > 0 ? draft.kit.route : draft.route,
      };
      if (pieces.length === 0) return [own];
      const components = yield* sql`
          SELECT c.notes, v.id AS "versionId"
          FROM spec_components c
          JOIN specs s ON s.id = c.component_spec_id
          JOIN spec_versions v ON v.spec_id = s.id AND v.version_no = s.latest_version
          WHERE c.spec_version_id = ${row.versionId} ORDER BY c.seq
        `.pipe(readComponents);
      const ofPieces = pieces.flatMap((p): ReadonlyArray<Made> => {
        const item = components.find((c) => c.notes === p.label);
        return item
          ? [{ versionId: item.versionId, numberUp: wholeUp(p.numberUp), drafts: p.route }]
          : [];
      });
      return [own, ...ofPieces];
    });

    const get = Effect.fn("MissingSteps.get")(function* (ref: Sent["getMissingRouteSteps"]) {
      const row = yield* versionOf(ref);
      const jobs = yield* jobsOf(row.versionId);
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

    const add = Effect.fn("MissingSteps.add")(
      function* (input: Sent["addMissingRouteSteps"]) {
        const row = yield* versionOf(input, true);
        if (row.archived) {
          return yield* invalidState(
            "Spec",
            itemNumber(row.specNo, row.versionNo),
            "The item is archived",
          );
        }
        const { ctx } = yield* setup.context();
        const known = yield* activeMachines(sql);
        const picked = yield* pickedMachines(input.machines, known);
        const drafted = input.noteOnly === true ? null : draftOf(row, ctx);
        const quotedLabels = (drafted?.route ?? []).map((r) => r.label);
        const off = new Set(
          [row, ...(yield* jobsOf(row.versionId))].flatMap((r) => [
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
          (yield* sql`
              SELECT code FROM reference_codes WHERE kind = 'outside_process' AND active
            `.pipe(readCodes)).map((p) => p.code),
        );
        const leftOf = (text: string): ReadonlyArray<string> => {
          if (input.noteOnly === true) return [];
          const { named, other } = unroutedSteps(text, quotedLabels);
          const off = (draft?.route ?? []).filter((r) => named.has(r.label) && !isRouted(r, known));
          return [...new Set([...off.map((r) => r.label), ...other])];
        };

        const place = Effect.fnUntraced(function* (
          [table, of, id]: RouteOf,
          text: string,
          item: Made,
        ) {
          const route = yield* sql`
              SELECT seq, machine_code AS "machineCode" FROM ${sql(table)}
              WHERE ${sql(of)} = ${id} ORDER BY seq
            `.pipe(readRoute);
          const { named } = unroutedSteps(text, quotedLabels);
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
          if (renumber.size > 0) {
            // By way of numbers no route has: they are unique as each is saved.
            yield* sql`
                UPDATE ${sql(table)} o SET seq = 1000000 + x.next
                FROM unnest(${[...renumber.keys()]}::int[], ${[...renumber.values()]}::int[])
                  AS x(now, next)
                WHERE o.${sql(of)} = ${id} AND o.seq = x.now
              `;
            yield* sql`
                UPDATE ${sql(table)} SET seq = seq - 1000000
                WHERE ${sql(of)} = ${id} AND seq > 1000000
              `;
          }
          return {
            labels: steps.map((s) => s.draft.label),
            ops: ops.map((op) => ({
              ...op,
              piece: steps.find((s) => s.seq === op.seq)?.draft.piece ?? "outer",
            })),
          };
        });

        const quoted = unroutedText(row.jobNotes);
        for (const item of made) {
          const own = item.versionId === row.versionId;
          // A kit's note names its pieces' steps too.
          if (quoted !== null) {
            const { ops } = yield* place(
              ["spec_route_ops", "spec_version_id", item.versionId],
              quoted,
              item,
            );
            for (const op of ops) {
              yield* sql`
                  INSERT INTO spec_route_ops ${sql.insert({ spec_version_id: item.versionId, ...op })}
                `;
            }
          }
          if (own) {
            // Locked first, then what has been done on them counted, as `JobFactory` does.
            yield* sql`
                SELECT w.wo_no FROM works_orders w JOIN parts p ON p.id = w.part_id
                WHERE ${notedOn(item.versionId)} ORDER BY w.wo_no FOR UPDATE OF w
              `;
          }
          const jobs = own
            ? yield* jobsOf(item.versionId)
            : // A piece's job has no note of its own: the kit's says what it lacks.
              quoted === null
              ? []
              : yield* jobsWhere(
                  sql`p.spec_version_id = ${item.versionId}`,
                  sql`${`${LEFT_OFF}: ${quoted}`}::text`,
                );
          for (const job of jobs) {
            if (job.started) continue;
            const said = unroutedText(job.jobNotes) ?? "";
            if (own) {
              yield* sql`
                  UPDATE works_orders SET job_notes = ${withUnrouted(job.jobNotes, leftOf(said))}
                  WHERE wo_no = ${job.woNo}
                `;
            }
            const { ops, labels } = yield* place(["job_operations", "wo_no", job.woNo], said, item);
            // The note it printed is gone, but nothing the floor does has changed.
            if (ops.length === 0) continue;
            const ids: Array<number> = [];
            for (const op of ops) {
              const { id } = yield* sql`
                  INSERT INTO job_operations ${sql.insert({
                    wo_no: job.woNo,
                    planned_qty: job.quantity,
                    ...op,
                  })}
                  RETURNING id
                `.pipe(readId);
              ids.push(id);
            }
            yield* suggestions.plan(job.woNo, ids);
            const what = `${labels.length === 1 ? "step" : "steps"} added: ${labels.join(", ")}`;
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
      },
      atomic(sql),
      (added, input) => Effect.andThen(added, get(input)),
    );

    return { get, add };
  }),
}) {
  static readonly layer = Layer.effect(MissingSteps, MissingSteps.make).pipe(
    Layer.provide([PlanSuggestions.layer, RouteOps.layer]),
    Layer.provide(ProductionCalendar.layer),
  );
}
