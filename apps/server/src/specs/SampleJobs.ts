import {
  type CurrentUser,
  InvalidState,
  type IsoDate,
  type NotFound,
  type SpecSample,
  ValidationFailed,
} from "@rl-one/domain";
import { itemNumber } from "@rl-one/domain/literals";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { JobFactory } from "../production/JobFactory.ts";
import { SHEET_LENGTH, SHEET_WIDTH } from "../production/rows.ts";
import { aiUnreviewedSql } from "../shared/AiConversions.ts";
import { holdNumbers, Sequences } from "../shared/Sequences.ts";
import { type SampleChange, SpecRepo } from "./SpecRepo.ts";

/** What making a sample reads of its item version. */
const ItemFacts = Schema.Struct({
  versionId: Schema.Int,
  description: Schema.String,
  customerCode: Schema.String,
  archived: Schema.Boolean,
  status: Schema.String,
  aiUnreviewed: Schema.Boolean,
  boughtIn: Schema.Boolean,
  isKit: Schema.Boolean,
  hasRoute: Schema.Boolean,
  hasBoard: Schema.Boolean,
  hasSheet: Schema.Boolean,
  partId: Schema.NullOr(Schema.Int),
});
const decodeFacts = Schema.decodeUnknownEffect(Schema.Array(ItemFacts));

const listing = new Intl.ListFormat("en-CA", { type: "conjunction" });

/**
 * Making samples: the job a sample request raises, and the job keeping up with the request.
 *
 * A sample's job is an ordinary job on the item's route, linked to its sample
 * (`works_orders.spec_sample_id`). It differs in two ways: the item need not be approved, and
 * what it makes never goes into stock (docs/departures.md, "Samples are made on a job
 * of their own").
 */
export class SampleJobs extends Context.Service<
  SampleJobs,
  {
    /** Raises the sample's job, or returns the sample with the one it has. */
    readonly make: (
      id: number,
    ) => Effect.Effect<SpecSample, NotFound | InvalidState | ValidationFailed, CurrentUser>;
    /** Changes a pending request, its job with it. */
    readonly update: (input: SampleChange) => Effect.Effect<SpecSample, NotFound | InvalidState>;
  }
>()("rl-one/specs/SampleJobs") {
  static readonly layer = Layer.effect(
    SampleJobs,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const specs = yield* SpecRepo;
      const jobs = yield* JobFactory;
      const sequences = yield* Sequences;

      const transaction = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        sql.withTransaction(effect).pipe(Effect.catchTag("SqlError", Effect.die));

      const sampleState = (sample: SpecSample, message: string) =>
        new InvalidState({ entity: "SpecSample", key: String(sample.id), message });

      const factsOf = (sample: SpecSample) =>
        sql`
          SELECT v.id AS "versionId", v.description, s.customer_code AS "customerCode",
                 s.archived, v.status, ${sql.literal(aiUnreviewedSql("s"))} AS "aiUnreviewed",
                 v.bought_in AS "boughtIn",
                 EXISTS (SELECT 1 FROM spec_components sc WHERE sc.spec_version_id = v.id)
                   AS "isKit",
                 EXISTS (SELECT 1 FROM spec_route_ops r WHERE r.spec_version_id = v.id)
                   AS "hasRoute",
                 (v.stock_board_part_id IS NOT NULL OR v.supplier_material_id IS NOT NULL)
                   AS "hasBoard",
                 (coalesce(${sql.literal(SHEET_WIDTH)}, 0) > 0
                  AND coalesce(${sql.literal(SHEET_LENGTH)}, 0) > 0) AS "hasSheet",
                 (SELECT p.id FROM parts p WHERE p.spec_version_id = v.id) AS "partId"
          FROM specs s JOIN spec_versions v ON v.spec_id = s.id
          WHERE s.item_no = ${sample.specNo} AND v.version_no = ${sample.versionNo}
        `.pipe(
          Effect.flatMap(decodeFacts),
          Effect.map((rows) => rows[0]!),
          Effect.orDie,
        );

      const make = Effect.fn("SampleJobs.make")(function* (id: number) {
        yield* specs.getSample(id);
        return yield* transaction(
          Effect.gen(function* () {
            yield* holdNumbers(sql, "job");
            // The item and its version first, as deleting or ordering the item locks them, then
            // the request: a second press waits here, then finds the first one's job.
            yield* sql`
              SELECT s.id FROM specs s JOIN spec_versions v ON v.spec_id = s.id
              JOIN spec_samples sa ON sa.spec_id = s.id AND sa.version_no = v.version_no
              WHERE sa.id = ${id}
              FOR UPDATE OF s, v
            `;
            yield* sql`SELECT id FROM spec_samples WHERE id = ${id} FOR UPDATE`;
            const sample = yield* specs.getSample(id);
            if (sample.job !== null) return sample;
            if (sample.sentOn !== null) {
              return yield* sampleState(
                sample,
                "The sample was already sent; request another to have one made",
              );
            }
            if (sample.status !== "pending") {
              return yield* sampleState(
                sample,
                `The sample was already ${sample.status}; only a pending sample is made`,
              );
            }

            if (sample.specNo === null || sample.versionNo === null) {
              return yield* new ValidationFailed({
                message: `Sample ${sample.sampleNo} is of quote ${sample.quoteReference}, which is no item yet. Convert the quote first: its samples go with it`,
              });
            }
            const itemNo = itemNumber(sample.specNo, sample.versionNo);
            const item = yield* factsOf(sample);
            const itemState = (message: string) =>
              new InvalidState({ entity: "Spec", key: itemNo, message });
            if (item.archived) return yield* itemState("The item is archived");
            if (item.status === "dead") return yield* itemState("The item is dead");
            if (item.boughtIn) {
              return yield* itemState(
                "The item is bought in, not made here; ask its supplier for the sample",
              );
            }
            if (item.isKit) {
              return yield* itemState(
                "The item is a kit; request and make a sample of each of its components",
              );
            }
            const missing = [
              ...(sample.quantity > 0 ? [] : ["a quantity"]),
              ...(sample.dueOn === null ? ["a due date"] : []),
              ...(item.hasRoute ? [] : ["a route"]),
              ...(item.hasBoard ? [] : ["a board"]),
              ...(item.hasSheet ? [] : ["a sheet size"]),
              ...(item.aiUnreviewed ? ["someone to check its AI conversion"] : []),
            ];
            if (sample.dueOn === null || missing.length > 0) {
              return yield* new ValidationFailed({
                message: `Sample ${sample.sampleNo} of item ${itemNo} can't be made yet. It still needs ${listing.format(missing)}`,
              });
            }

            // The version's finished part, created as its first order would. Made only for
            // samples, it freezes nothing and can't be ordered before approval (sampleParts.ts).
            const partId =
              item.partId ??
              (yield* sql<{ id: number }>`
                INSERT INTO parts ${sql.insert({
                  part_no: itemNo,
                  kind: "finished",
                  description: item.description,
                  spec_version_id: item.versionId,
                  customer_code: item.customerCode,
                })}
                RETURNING id
              `)[0]!.id;
            yield* jobs.create({
              woNo: yield* sequences.next("job"),
              salesOrderLineId: null,
              specSampleId: sample.id,
              partId,
              quantity: sample.quantity,
              dueOn: sample.dueOn,
            });
            return yield* specs.getSample(id);
          }),
        );
      });

      const update = Effect.fn("SampleJobs.update")(function* (input: SampleChange) {
        return yield* transaction(
          Effect.gen(function* () {
            yield* sql`SELECT id FROM spec_samples WHERE id = ${input.id} FOR UPDATE`;
            const before = yield* specs.getSample(input.id);
            const job = yield* jobs.progressOfSample(input.id);
            const sample = yield* specs.updateSample(input);
            if (job === undefined) return sample;

            const follow: { quantity?: number; dueOn?: IsoDate } = {};
            if (sample.quantity !== before.quantity) {
              if (!job.quantityCanChange) {
                return yield* sampleState(
                  sample,
                  `The quantity can't change: ${job.dueCanMove ? `job ${job.woNo} has started. Change it on the job if it must` : `job ${job.woNo} is complete. Request another sample for more`}`,
                );
              }
              if (sample.quantity <= 0) {
                return yield* sampleState(
                  sample,
                  `Job ${job.woNo} is making the sample, so it needs a quantity; cancel the job if it is not wanted`,
                );
              }
              follow.quantity = sample.quantity;
            }
            if (sample.dueOn !== before.dueOn) {
              if (!job.dueCanMove) {
                return yield* sampleState(
                  sample,
                  `The due date can't change: job ${job.woNo} is complete`,
                );
              }
              if (sample.dueOn === null) {
                return yield* sampleState(
                  sample,
                  `Job ${job.woNo} is making the sample, so it needs a due date`,
                );
              }
              follow.dueOn = sample.dueOn;
            }
            if (follow.quantity === undefined && follow.dueOn === undefined) return sample;
            yield* jobs.follow({ woNo: job.woNo, ...follow });
            return yield* specs.getSample(input.id);
          }),
        );
      });

      return SampleJobs.of({ make, update });
    }),
  ).pipe(Layer.provide(JobFactory.layer));
}
