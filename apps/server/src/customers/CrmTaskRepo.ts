import {
  type CompleteCrmTaskInput,
  type CreateCrmTaskInput,
  CrmTask,
  CrmTaskCompletion,
  type ListCrmTasksInput,
  type UpdateCrmTaskInput,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { TaskNotices } from "../notifications/TaskNotices.ts";
import { actorEmail, actorId } from "../shared/Actor.ts";
import { References } from "../shared/index.ts";
import { refuseChanged } from "../shared/openedWith.ts";
import { invalid, invalidState, notFound } from "../shared/refusals.ts";
import { accountRepEmail } from "../shared/reps.ts";
import { atomic, rowsAs, rowsOf } from "../shared/rows.ts";
import { given, oneOr } from "../shared/sqlParts.ts";
import { CustomerRepo } from "./CustomerRepo.ts";
import { columnsOf, firstId, pageOf } from "./sqlHelpers.ts";

const readTasks = rowsAs(CrmTask);
const readSpecs = rowsOf({ id: Schema.Int, customerCode: Schema.String });

/**
 * CRM follow-up tasks on an account or one of its specs. Completed tasks are read-only. A
 * task given to someone other than the person saving it notifies them (`TaskNotices`).
 */
export class CrmTaskRepo extends Context.Service<CrmTaskRepo>()("rl-one/CrmTaskRepo", {
  make: Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const references = yield* References;
    const customers = yield* CustomerRepo;
    const notices = yield* TaskNotices;

    const select = sql`
        SELECT t.id, t.customer_code AS "customerCode", c.name AS "customerName",
               s.item_no AS "specNo", s.potential_value::float8 AS "potentialValue",
               q.quote_no AS "quoteNo", q.reference AS "quoteReference",
               t.task_type_code AS "taskTypeCode",
               coalesce(nullif(tt.description, ''), t.task_type_code) AS "taskType",
               t.assigned_to AS "assignedTo", t.due_on::text AS "dueOn", t.notes,
               t.rating_pct AS "ratingPct", t.created_at AS "createdAt",
               t.completed_at AS "completedAt", t.completion_note AS "completionNote"
        FROM crm_tasks t
        JOIN customers c ON c.code = t.customer_code
        LEFT JOIN specs s ON s.id = t.spec_id
        LEFT JOIN quotes q ON q.id = t.quote_id
        LEFT JOIN reference_codes tt ON tt.kind = 'crm_task_type' AND tt.code = t.task_type_code
      `;

    const get = (id: number) =>
      sql`${select} WHERE t.id = ${id}`.pipe(readTasks, oneOr(notFound("CrmTask", id)));
    const saved = (id: number) => Effect.orDie(get(id));

    /** An open task, locked until the transaction ends; a completed one is read-only. */
    const lockOpen = Effect.fn("CrmTaskRepo.lockOpen")(function* (id: number) {
      yield* sql`SELECT id FROM crm_tasks WHERE id = ${id} FOR UPDATE`.pipe(Effect.orDie);
      const task = yield* get(id);
      if (task.completedAt === null) return task;
      return yield* invalidState("CrmTask", id, "The task is completed and read-only");
    });

    const list = Effect.fn("CrmTaskRepo.list")(function* (input: ListCrmTasksInput) {
      const { limit, offset } = pageOf(input);
      const status = input.status ?? (input.id === undefined ? "open" : "all");
      const where = given(
        input.id !== undefined && sql`t.id = ${input.id}`,
        status === "open" && sql`t.completed_at IS NULL`,
        status === "completed" && sql`t.completed_at IS NOT NULL`,
        input.customerCode && sql`t.customer_code = ${input.customerCode}`,
        input.specNo !== undefined && sql`s.item_no = ${input.specNo}`,
        input.assignedTo !== undefined && sql`t.assigned_to = ${input.assignedTo}`,
        input.dueOnOrBefore && sql`t.due_on <= ${input.dueOnOrBefore}::date`,
      );
      return yield* sql`
          ${select}
          WHERE ${sql.and(where)}
          ORDER BY t.due_on, t.id
          LIMIT ${limit} OFFSET ${offset}
        `.pipe(readTasks);
    });

    /** Joins the caller's transaction. Assigned to the signed-in user unless the input says. */
    const create = Effect.fn("CrmTaskRepo.create")(function* (input: CreateCrmTaskInput) {
      yield* customers.ensureExists(input.customerCode);
      yield* references.check("taskTypeCode", "crm_task_type", input.taskTypeCode);
      let specId: number | null = null;
      if (input.specNo !== undefined) {
        const spec = yield* sql`
            SELECT id, customer_code AS "customerCode" FROM specs WHERE item_no = ${input.specNo}
          `.pipe(readSpecs, oneOr(notFound("Spec", input.specNo)));
        if (spec.customerCode !== input.customerCode) {
          return yield* invalid(`Item ${input.specNo} belongs to another customer`);
        }
        specId = spec.id;
      }
      const columns = {
        ...columnsOf(input, ["specNo", "assignedTo"]),
        assigned_to: input.assignedTo === undefined ? yield* actorEmail : input.assignedTo,
        spec_id: specId,
        created_by: yield* actorId,
      };
      const id = yield* firstId(sql`INSERT INTO crm_tasks ${sql.insert(columns)} RETURNING id`);
      yield* notices.assigned([id]);
      return yield* saved(id);
    });

    const update = Effect.fn("CrmTaskRepo.update")(function* (input: UpdateCrmTaskInput) {
      const task = yield* lockOpen(input.id);
      yield* refuseChanged({ entity: "CrmTask", key: String(input.id) }, input, task);
      yield* references.check("taskTypeCode", "crm_task_type", input.taskTypeCode);
      const columns = columnsOf(input, ["id", "opened"]);
      if (Object.keys(columns).length === 0) return task;
      yield* sql`UPDATE crm_tasks SET ${sql.update(columns)} WHERE id = ${input.id}`.pipe(
        Effect.orDie,
      );
      const changed = yield* saved(input.id);
      if (changed.assignedTo !== task.assignedTo) yield* notices.assigned([input.id]);
      return changed;
    }, atomic(sql));

    const complete = Effect.fn("CrmTaskRepo.complete")(function* (input: CompleteCrmTaskInput) {
      const task = yield* lockOpen(input.id);
      yield* sql`
            UPDATE crm_tasks
            SET completed_at = now(), completion_note = ${input.completionNote ?? ""}
            WHERE id = ${input.id}
          `.pipe(Effect.orDie);
      let followUp: CrmTask | null = null;
      if (input.followUp) {
        const next = input.followUp;
        yield* references.check("followUp.taskTypeCode", "crm_task_type", next.taskTypeCode);
        const assignedTo = next.assignedTo === undefined ? task.assignedTo : next.assignedTo;
        // The next task stays on the same account and spec, and keeps the rating.
        const id = yield* firstId(sql`
              INSERT INTO crm_tasks (customer_code, spec_id, task_type_code, assigned_to, due_on,
                                     notes, rating_pct, created_by)
              SELECT customer_code, spec_id, ${next.taskTypeCode}, ${assignedTo},
                     ${next.dueOn}::date, ${next.notes ?? ""}, rating_pct, ${yield* actorId}
              FROM crm_tasks WHERE id = ${input.id}
              RETURNING id
            `);
        followUp = yield* saved(id);
        yield* notices.assigned([id]);
      }
      return new CrmTaskCompletion({
        completed: yield* saved(input.id),
        followUp,
        specStatus: null,
        quoteStatus: null,
      });
    }, atomic(sql));

    /** Deletes an open task that is not a quote's follow-up; its notifications go with it. */
    const remove = Effect.fn("CrmTaskRepo.remove")(function* (id: number) {
      const task = yield* lockOpen(id);
      if (task.quoteNo !== null) {
        return yield* invalidState(
          "CrmTask",
          id,
          `The task is the follow-up of quote ${task.quoteReference ?? task.quoteNo}: it closes with the quote`,
        );
      }
      yield* sql`DELETE FROM crm_tasks WHERE id = ${id}`.pipe(Effect.orDie);
    }, atomic(sql));

    /**
     * Gives the account's rep its open quote follow-ups, and the other open tasks on it that
     * whoever is `oldRepCode` holds. Joins the caller's transaction, once the account has its
     * new rep. Refused when nobody who can sign in is that rep.
     */
    const moveToRep = Effect.fn("CrmTaskRepo.moveToRep")(function* (
      customerCode: string,
      oldRepCode: string | null,
    ) {
      const rep = yield* accountRepEmail(sql, customerCode);
      if (rep === null) {
        return yield* invalid(
          "Nobody is set as this rep (Setup › Users and roles), so the follow-ups have nobody to go to",
        );
      }
      const moved = yield* sql<{ readonly id: number }>`
          UPDATE crm_tasks SET assigned_to = ${rep}
          WHERE customer_code = ${customerCode} AND completed_at IS NULL
            AND lower(coalesce(assigned_to, '')) <> ${rep}
            AND (quote_id IS NOT NULL
                 OR lower(assigned_to) IN (
                      SELECT lower(u.email) FROM staff_preferences p
                      JOIN auth_user u ON u.id = p.user_id
                      WHERE p.rep_code = ${oldRepCode}))
          RETURNING id
        `.pipe(Effect.orDie);
      yield* notices.assigned(moved.map((t) => t.id));
    });

    return { list, create, update, complete, remove, moveToRep };
  }),
}) {
  static readonly layer = Layer.effect(CrmTaskRepo, CrmTaskRepo.make).pipe(
    Layer.provide(TaskNotices.layer),
  );
}
