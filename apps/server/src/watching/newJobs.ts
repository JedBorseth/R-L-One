import type { StaffUser } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import { excerptOf, type NewNotification } from "../notifications/NotificationRepo.ts";
import { staffWhere } from "../notifications/recipients.ts";
import { JOB_RUSH } from "../production/rows.ts";
import { findRecords, RECORD_PAGES } from "../shared/recordNames.ts";

/** The most jobs a notification names. */
const NAMED = 4;

const decodeChanged = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Tuple([Schema.Int, Schema.String])),
);
const decodeJobs = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      woNo: Schema.Int,
      partNo: Schema.String,
      quantity: Schema.Number,
      dueOn: Schema.String,
      rush: Schema.Boolean,
      /** It makes again what a customer's return scrapped. */
      replacement: Schema.Boolean,
      /** Its kit was raised in the same go. */
      withKit: Schema.Boolean,
    }),
  ),
);

/** Production staff other than `user`. */
const plannersBut = (sql: SqlClient.SqlClient, user: StaffUser) =>
  staffWhere(
    sql,
    sql`u.id <> ${user.id} AND EXISTS (
          SELECT 1 FROM staff_roles sr WHERE sr.user_id = u.id AND sr.role = 'production')`,
  );

/**
 * Tells Production staff, other than whoever raised them, of the jobs a call raised
 * (docs/notifications.md, "New jobs"). A kit's component jobs count with their kit.
 */
export const newJobNotices = Effect.fn("newJobNotices")(function* (
  sql: SqlClient.SqlClient,
  user: StaffUser,
  woNos: ReadonlyArray<number>,
) {
  const planners = yield* plannersBut(sql, user);
  if (planners.length === 0 || woNos.length === 0) return [];
  const raised = yield* sql`
    SELECT w.wo_no AS "woNo", p.part_no AS "partNo", w.quantity::float8 AS quantity,
           to_char(w.due_on, 'Mon FMDD') AS "dueOn", ${sql.literal(JOB_RUSH)} AS rush,
           w.customer_return_line_id IS NOT NULL AS replacement,
           coalesce(w.kit_wo_no IN ${sql.in(woNos)}, false) AS "withKit"
    FROM works_orders w JOIN parts p ON p.id = w.part_id
    WHERE w.wo_no IN ${sql.in(woNos)} AND w.status <> 'cancelled'
    ORDER BY w.wo_no
  `.pipe(Effect.flatMap(decodeJobs));
  const jobs = raised.filter((job) => !job.withKit);
  const [first] = jobs;
  if (first === undefined) return [];
  const components = raised.length - jobs.length;
  const said = (job: (typeof raised)[number]) =>
    `${job.rush ? "Rush: " : ""}${job.replacement ? "Replacing returned goods: " : ""}${job.quantity.toLocaleString("en-CA")} of ${job.partNo}, due ${job.dueOn}`;
  const key = String(first.woNo);
  const record = (yield* findRecords(sql, "job", [key])).get(key);
  if (record === undefined) return [];
  const { word, plural, path } = RECORD_PAGES.job;
  const about =
    jobs.length === 1
      ? {
          recordLabel: record.label,
          path: record.path,
          excerpt: `${said(first)}${
            components === 0
              ? ""
              : `, with ${components} component ${components === 1 ? "job" : "jobs"}`
          }`,
        }
      : {
          recordLabel: `${jobs.length} ${plural}`,
          path,
          excerpt: `${jobs
            .slice(0, NAMED)
            .map((job) => `${word} ${job.woNo}: ${said(job)}`)
            .join("; ")}${jobs.length > NAMED ? ` and ${jobs.length - NAMED} more` : ""}`,
        };
  return planners.map(
    (planner): NewNotification => ({
      userId: planner.id,
      kind: "newJob",
      actorId: user.id,
      actorName: user.name || user.email,
      recordKind: "job",
      recordKey: key,
      ...about,
      excerpt: excerptOf(about.excerpt),
      commentId: null,
    }),
  );
});

/**
 * Tells Production staff, other than whoever did it, what the office changed on their jobs
 * (docs/notifications.md, "Jobs the office changes"): `noted` is what `noteJobChange` kept, a
 * line a change. One notification a call, however many jobs it changed.
 */
export const changedJobNotices = Effect.fn("changedJobNotices")(function* (
  sql: SqlClient.SqlClient,
  user: StaffUser,
  noted: string,
) {
  const planners = yield* plannersBut(sql, user);
  if (planners.length === 0) return [];
  const changes = new Map<number, ReadonlyArray<string>>();
  for (const line of noted.split("\n")) {
    const [woNo, what] = yield* decodeChanged(line);
    changes.set(woNo, [...(changes.get(woNo) ?? []), what]);
  }
  const { word, plural, path } = RECORD_PAGES.job;
  const [first, ...others] = [...changes].map(([woNo, whats]) => ({
    key: String(woNo),
    said: whats.join(" "),
  }));
  if (first === undefined) return [];
  const record = (yield* findRecords(sql, "job", [first.key])).get(first.key);
  if (record === undefined) return [];
  const all = [first, ...others];
  const about =
    others.length === 0
      ? { recordLabel: record.label, path: record.path, excerpt: first.said }
      : {
          recordLabel: `${all.length} ${plural}`,
          path,
          excerpt: `${all
            .slice(0, NAMED)
            .map((job) => `${word} ${job.key}: ${job.said}`)
            .join(" ")}${all.length > NAMED ? ` And ${all.length - NAMED} more.` : ""}`,
        };
  return planners.map(
    (planner): NewNotification => ({
      userId: planner.id,
      kind: "change",
      actorId: user.id,
      actorName: user.name || user.email,
      recordKind: "job",
      recordKey: first.key,
      ...about,
      excerpt: excerptOf(about.excerpt),
      commentId: null,
    }),
  );
});
