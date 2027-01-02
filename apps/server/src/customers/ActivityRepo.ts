import {
  type CrmTask,
  CustomerActivity,
  type ListCustomerActivitiesInput,
  type LogCustomerActivityInput,
  LoggedActivity,
  UnknownReference,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { actorId } from "../shared/Actor.ts";
import { checkedBy } from "../shared/atOnce.ts";
import { References } from "../shared/index.ts";
import { invalid } from "../shared/refusals.ts";
import { rowsAs, rowsOf } from "../shared/rows.ts";
import { CrmTaskRepo } from "./CrmTaskRepo.ts";
import { CustomerRepo } from "./CustomerRepo.ts";
import { firstId, pageOf } from "./sqlHelpers.ts";

const readActivities = rowsAs(CustomerActivity);
const readOwners = rowsOf({ customerCode: Schema.String });

/**
 * The contact log of an account: one row per call, visit, email or meeting
 * (docs/departures.md, "Contact log").
 */
export class ActivityRepo extends Context.Service<ActivityRepo>()("rl-one/ActivityRepo", {
  make: Effect.gen(function* () {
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
      const { limit, offset } = pageOf(input);
      return yield* sql`
          ${select}
          WHERE a.customer_code = ${input.customerCode}
          ORDER BY a.occurred_on DESC, a.id DESC
          LIMIT ${limit} OFFSET ${offset}
        `.pipe(readActivities, checkedBy(customers.ensureExists(input.customerCode)));
    });

    const log = Effect.fn("ActivityRepo.log")(
      function* (input: LogCustomerActivityInput) {
        yield* customers.ensureExists(input.customerCode);
        yield* references.check("outcomeCode", "outcome", input.outcomeCode);
        if (input.contactId !== undefined) {
          const [owner] = yield* sql`
              SELECT customer_code AS "customerCode" FROM contacts WHERE id = ${input.contactId}
            `.pipe(readOwners);
          if (owner?.customerCode !== input.customerCode) {
            return yield* invalid(
              `Contact ${input.contactId} is not one of ${input.customerCode}'s`,
            );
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
        const [activity] = yield* sql`${select} WHERE a.id = ${id}`.pipe(readActivities);
        return new LoggedActivity({ activity: activity!, followUp });
      },
      sql.withTransaction,
      Effect.catchTag("SqlError", Effect.die),
    );

    return { list, log };
  }),
}) {
  static readonly layer = Layer.effect(ActivityRepo, ActivityRepo.make);
}
