import {
  type CrmTask,
  type CurrentUser,
  CustomerActivity,
  type CustomerNotFound,
  type ListCustomerActivitiesInput,
  type LogCustomerActivityInput,
  LoggedActivity,
  UnknownReference,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { actorId } from "../shared/Actor.ts";
import { References } from "../shared/index.ts";
import { CrmTaskRepo } from "./CrmTaskRepo.ts";
import { CustomerRepo } from "./CustomerRepo.ts";
import { firstId, pageOf } from "./sqlHelpers.ts";

const decodeActivities = Schema.decodeUnknownEffect(Schema.Array(CustomerActivity));
const decodeOwners = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ customerCode: Schema.String })),
);

/**
 * The contact log of an account: one row per call, visit, email or meeting. Replaces
 * OrderlineBOX's one-row sales diary (docs/orderline-departures.md, "Contact log").
 */
export class ActivityRepo extends Context.Service<
  ActivityRepo,
  {
    readonly list: (
      input: ListCustomerActivitiesInput,
    ) => Effect.Effect<ReadonlyArray<CustomerActivity>, CustomerNotFound>;
    readonly log: (
      input: LogCustomerActivityInput,
    ) => Effect.Effect<
      LoggedActivity,
      CustomerNotFound | UnknownReference | ValidationFailed,
      CurrentUser
    >;
  }
>()("rl-one/ActivityRepo") {
  static readonly layer = Layer.effect(
    ActivityRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const references = yield* References;
      const customers = yield* CustomerRepo;
      const tasks = yield* CrmTaskRepo;

      const select = sql`
        SELECT a.id, a.customer_code AS "customerCode", a.occurred_on::text AS "occurredOn",
               a.contact_id AS "contactId",
               nullif(trim(concat_ws(' ', ct.forename, ct.surname)), '') AS "contactName",
               a.outcome_code AS "outcomeCode", a.notes, u.name AS "loggedBy",
               a.created_at AS "createdAt"
        FROM customer_activities a
        LEFT JOIN contacts ct ON ct.id = a.contact_id
        LEFT JOIN auth_user u ON u.id = a.created_by
      `;

      const list = Effect.fn("ActivityRepo.list")(function* (input: ListCustomerActivitiesInput) {
        yield* customers.ensureExists(input.customerCode);
        const { limit, offset } = pageOf(input);
        return yield* sql`
          ${select}
          WHERE a.customer_code = ${input.customerCode}
          ORDER BY a.occurred_on DESC, a.id DESC
          LIMIT ${limit} OFFSET ${offset}
        `.pipe(Effect.flatMap(decodeActivities), Effect.orDie);
      });

      const log = Effect.fn("ActivityRepo.log")(
        function* (input: LogCustomerActivityInput) {
          yield* customers.ensureExists(input.customerCode);
          yield* references.check("outcomeCode", "outcome", input.outcomeCode);
          if (input.contactId !== undefined) {
            const [owner] = yield* sql`
              SELECT customer_code AS "customerCode" FROM contacts WHERE id = ${input.contactId}
            `.pipe(Effect.flatMap(decodeOwners), Effect.orDie);
            if (owner?.customerCode !== input.customerCode) {
              return yield* new ValidationFailed({
                message: `Contact ${input.contactId} is not one of ${input.customerCode}'s`,
              });
            }
          }
          const id = yield* firstId(sql`
            INSERT INTO customer_activities ${sql.insert({
              customer_code: input.customerCode,
              occurred_on: input.occurredOn,
              contact_id: input.contactId ?? null,
              outcome_code: input.outcomeCode ?? null,
              notes: input.notes ?? "",
              created_by: yield* actorId,
            })}
            RETURNING id
          `).pipe(Effect.orDie);
          let followUp: CrmTask | null = null;
          if (input.followUp) {
            followUp = yield* tasks
              .create({
                customerCode: input.customerCode,
                taskTypeCode: input.followUp.taskTypeCode,
                dueOn: input.followUp.dueOn,
                ...(input.followUp.notes === undefined ? {} : { notes: input.followUp.notes }),
                ...(input.followUp.assignedTo === undefined
                  ? {}
                  : { assignedTo: input.followUp.assignedTo }),
              })
              .pipe(
                Effect.catchTag("UnknownReference", (error) =>
                  Effect.fail(
                    new UnknownReference({ field: `followUp.${error.field}`, value: error.value }),
                  ),
                ),
                // No spec is named, so the spec lookup cannot fail.
                Effect.catchTag("NotFound", Effect.die),
              );
          }
          const [activity] = yield* sql`${select} WHERE a.id = ${id}`.pipe(
            Effect.flatMap(decodeActivities),
            Effect.orDie,
          );
          return new LoggedActivity({ activity: activity!, followUp });
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      return ActivityRepo.of({ list, log });
    }),
  );
}
