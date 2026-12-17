import {
  BUSINESS_TIME_ZONE,
  CurrentUser,
  type Permission,
  permissionsFor,
  ROLES,
  type Role,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { runAfterCommit } from "../shared/afterCommit.ts";
import { excerptOf, type NewNotification, NotificationRepo } from "./NotificationRepo.ts";

/** A CRM task with the signed-in member of staff it is assigned to, if they have signed in. */
const TaskRow = Schema.Struct({
  id: Schema.Number,
  dueOn: Schema.String,
  notes: Schema.String,
  taskType: Schema.String,
  customerCode: Schema.String,
  customerName: Schema.String,
  quoteNo: Schema.NullOr(Schema.Number),
  assignedTo: Schema.String,
  userId: Schema.String,
  roles: Schema.Array(Schema.String),
});
type TaskRow = typeof TaskRow.Type;
const decodeTasks = Schema.decodeUnknownEffect(Schema.Array(TaskRow));
const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Number })));
const decodeDay = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ day: Schema.String })));

const isRole = (role: string): role is Role => (ROLES as ReadonlyArray<string>).includes(role);

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Mon, Dec 21" for a `yyyy-mm-dd` date, the same wherever it runs. */
const dayName = (isoDate: string) => {
  const date = new Date(`${isoDate}T00:00:00Z`);
  return `${DAYS[date.getUTCDay()]}, ${MONTHS[date.getUTCMonth()]} ${date.getUTCDate()}`;
};

/** The follow-ups list, showing one person's open tasks (due by `dueTo`). */
const followUpsPath = (email: string, dueTo?: string) =>
  `/crm?assignedTo=${encodeURIComponent(email)}${dueTo ? `&dueTo=${dueTo}` : ""}`;

/**
 * Where a task's notification opens, what it is called, and the permission needed to open
 * it: the quote it follows up, else the assignee's follow-ups list.
 */
const recordOf = (task: TaskRow) =>
  task.quoteNo !== null
    ? {
        recordKind: "quote" as const,
        recordKey: String(task.quoteNo),
        recordLabel: `Quote ${task.quoteNo} · ${task.customerName}`,
        path: `/quotes/${task.quoteNo}`,
        permission: "estimating.view" as Permission,
      }
    : {
        recordKind: "customer" as const,
        recordKey: task.customerCode,
        recordLabel: `Customer ${task.customerCode} · ${task.customerName}`,
        path: followUpsPath(task.assignedTo),
        permission: "sales.view" as Permission,
      };

/**
 * CRM follow-ups on the bell (docs/notifications.md, "Follow-ups"): telling someone when
 * somebody else gives them a follow-up, and each working morning reminding everyone of the
 * follow-ups that have fallen due.
 */
export class TaskNotices extends Context.Service<
  TaskNotices,
  {
    /**
     * Tells the assignees of `taskIds` that the signed-in user gave them the task, leaving out
     * tasks they gave themselves. Joins the caller's transaction.
     */
    readonly assigned: (taskIds: ReadonlyArray<number>) => Effect.Effect<void, never, CurrentUser>;
    /**
     * Reminds everyone of their open follow-ups due by `today` (the business day, by default)
     * that they have not been reminded of: one notification each on the bell, and one push per
     * person. Each due date is reminded once; moving a task to another day reminds again.
     */
    readonly remindDue: (today?: string) => Effect.Effect<{ readonly reminded: number }>;
  }
>()("rl-one/notifications/TaskNotices") {
  static readonly layer = Layer.effect(
    TaskNotices,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const notifications = yield* NotificationRepo;

      /** The tasks, each with its assignee's account; tasks no active account holds are left out. */
      const load = (ids: ReadonlyArray<number>) =>
        ids.length === 0
          ? Effect.succeed<ReadonlyArray<TaskRow>>([])
          : sql`
              SELECT t.id, t.due_on::text AS "dueOn", t.notes,
                     coalesce(nullif(rc.description, ''), t.task_type_code) AS "taskType",
                     t.customer_code AS "customerCode", c.name AS "customerName",
                     q.quote_no AS "quoteNo", t.assigned_to AS "assignedTo", u.id AS "userId",
                     ARRAY(SELECT r.role FROM staff_roles r WHERE r.user_id = u.id) AS roles
              FROM crm_tasks t
              JOIN customers c ON c.code = t.customer_code
              LEFT JOIN quotes q ON q.id = t.quote_id
              LEFT JOIN reference_codes rc
                ON rc.kind = 'crm_task_type' AND rc.code = t.task_type_code
              JOIN auth_user u ON lower(u.email) = t.assigned_to
              WHERE t.id IN ${sql.in(ids)}
                AND t.completed_at IS NULL
                AND NOT EXISTS (SELECT 1 FROM staff_disabled d WHERE d.user_id = u.id)
              ORDER BY t.due_on, t.id
            `.pipe(Effect.flatMap(decodeTasks), Effect.orDie);

      const canOpen = (task: TaskRow) =>
        permissionsFor(task.roles.filter(isRole)).includes(recordOf(task).permission);

      const notice = (
        task: TaskRow,
        kind: "assigned" | "due",
        actor: { readonly id: string | null; readonly name: string },
        what: string,
      ): NewNotification => {
        const { permission: _, ...record } = recordOf(task);
        return {
          ...record,
          userId: task.userId,
          kind,
          actorId: actor.id,
          actorName: actor.name,
          commentId: null,
          crmTaskId: task.id,
          excerpt: excerptOf(`${what}${task.notes.trim() ? `: ${task.notes}` : ""}`),
        };
      };

      const assigned = Effect.fn("TaskNotices.assigned")(function* (
        taskIds: ReadonlyArray<number>,
      ) {
        const user = yield* CurrentUser;
        const me = user.email.trim().toLowerCase();
        const tasks = (yield* load(taskIds)).filter((t) => t.assignedTo !== me && canOpen(t));
        yield* notifications.notify(
          tasks.map((task) =>
            notice(
              task,
              "assigned",
              { id: user.id, name: user.name || user.email },
              `${task.taskType}, due ${dayName(task.dueOn)}`,
            ),
          ),
        );
      });

      const remindDue = Effect.fn("TaskNotices.remindDue")(
        function* (today?: string) {
          const [{ day }] = (yield* sql`
          SELECT ${today === undefined ? sql`(now() AT TIME ZONE ${BUSINESS_TIME_ZONE})::date` : sql`${today}::date`}::text AS day
        `.pipe(Effect.flatMap(decodeDay), Effect.orDie)) as [{ day: string }];
          // Claim the reminders first, so a second run (or a retried one) never sends them again.
          const claimed = yield* sql`
          UPDATE crm_tasks SET reminded_due_on = due_on
          WHERE completed_at IS NULL AND assigned_to IS NOT NULL AND due_on <= ${day}::date
            AND reminded_due_on IS DISTINCT FROM due_on
          RETURNING id
        `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
          const tasks = (yield* load(claimed.map((t) => t.id))).filter(canOpen);
          const reminders = tasks.map((task) =>
            notice(
              task,
              "due",
              { id: null, name: "RL One" },
              task.dueOn === day
                ? `${task.taskType}, due today`
                : `${task.taskType}, was due ${dayName(task.dueOn)}`,
            ),
          );
          const emails = new Map(tasks.map((t) => [t.userId, t.assignedTo]));
          yield* notifications.notify(reminders, (mine) => ({
            title: `${mine.length} follow-ups due today`,
            body: excerptOf(mine.map((n) => n.recordLabel).join("; ")),
            url: followUpsPath(emails.get(mine[0]!.userId) ?? "", day),
            tag: "follow-ups-due",
          }));
          return { reminded: reminders.length };
        },
        sql.withTransaction,
        Effect.orDie,
        runAfterCommit,
      );

      return { assigned, remindDue };
    }),
  ).pipe(Layer.provide(NotificationRepo.layer));
}
