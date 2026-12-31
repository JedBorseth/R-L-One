import { BUSINESS_TIME_ZONE, CurrentUser } from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import {
  excerptOf,
  type NewNotification,
  NotificationRepo,
} from "../notifications/NotificationRepo.ts";
import { canOpen, staffWhere } from "../notifications/recipients.ts";
import { dayName } from "../notifications/TaskNotices.ts";
import { runAfterCommit } from "../shared/afterCommit.ts";
import {
  type ApprovalRules,
  approversUnder,
  needsApprovalSql,
  readApprovalRules,
} from "./approval.ts";

/** What the notices say of a quote. */
interface NoticeQuote {
  readonly quoteNo: number;
  readonly reference: string;
  readonly customerName: string | null;
}

const WaitingRow = Schema.Struct({
  quoteNo: Schema.Int,
  reference: Schema.String,
  customerName: Schema.NullOr(Schema.String),
  submittedOn: Schema.String,
});
const decodeWaiting = Schema.decodeUnknownEffect(Schema.Array(WaitingRow));
const decodeUsers = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ userId: Schema.String })),
);

/** The most quotes a reminder names. */
const NAMED = 4;

/** Quotes → Needs my approval. */
const QUEUE_PATH = "/quotes?tab=approval";

const recordOf = (quote: NoticeQuote) => ({
  recordKind: "quote" as const,
  recordKey: String(quote.quoteNo),
  recordLabel: `Quote ${quote.reference}${quote.customerName ? ` · ${quote.customerName}` : ""}`,
  path: `/quotes/${quote.quoteNo}`,
  commentId: null,
});

/**
 * Quote approvals on the bell (docs/notifications.md, "Quote approvals"): the approvers hear of
 * a quote submitted to them, and each working morning of those still waiting; whoever wrote,
 * priced or submitted it hears the answer. A quote that leaves approval, or gets an answer,
 * takes its unread notices back (`quote_approval_notices_follow`, in the database).
 */
export class ApprovalNotices extends Context.Service<
  ApprovalNotices,
  {
    /** Tells everyone who can approve `quote` that the signed-in user submitted it. */
    readonly submitted: (
      quote: NoticeQuote,
      rules: ApprovalRules,
      note: string,
    ) => Effect.Effect<void, never, CurrentUser>;
    /**
     * Tells `people` (user ids; repeats and nulls are fine) what became of their quote's
     * approval: "Approved by ZZ Mike". Not the signed-in user, nor anyone who can't open quotes.
     */
    readonly answered: (
      quote: NoticeQuote,
      people: ReadonlyArray<string | null>,
      what: string,
    ) => Effect.Effect<void, never, CurrentUser>;
    /**
     * Tells whoever logged the request `quote` answers that a colleague has priced it. News of
     * its own, not of the approval: submitting or approving the quote doesn't take it back.
     */
    readonly priced: (
      quote: NoticeQuote,
      asker: string | null,
      what: string,
    ) => Effect.Effect<void, never, CurrentUser>;
    /**
     * Reminds each approver, once a day, of the quotes submitted before today that still wait:
     * one notification for them all, in place of the last one they did not read.
     */
    readonly remindWaiting: Effect.Effect<{ readonly reminded: number }>;
  }
>()("rl-one/quoting/ApprovalNotices") {
  static readonly layer = Layer.effect(
    ApprovalNotices,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const notifications = yield* NotificationRepo;

      /** Everyone a quote waits for under `rules`; nobody while no approver is named. */
      const waitedFor = (rules: ApprovalRules) =>
        rules.approvers.length === 0 ? Effect.succeed([]) : approversUnder(sql, rules);

      const submitted = Effect.fn("ApprovalNotices.submitted")(function* (
        quote: NoticeQuote,
        rules: ApprovalRules,
        note: string,
      ) {
        const user = yield* CurrentUser;
        const name = user.name || user.email;
        const people = yield* waitedFor(rules);
        yield* notifications.notify(
          people
            .filter((person) => person.id !== user.id)
            .map((person) => ({
              ...recordOf(quote),
              userId: person.id,
              kind: "approval",
              actorId: user.id,
              actorName: name,
              excerpt: excerptOf(
                `${name} submitted it for your approval${note ? `: ${note}` : ""}`,
              ),
            })),
        );
      });

      const tell = Effect.fn("ApprovalNotices.tell")(function* (
        kind: "approval" | "request",
        quote: NoticeQuote,
        people: ReadonlyArray<string | null>,
        what: string,
      ) {
        const user = yield* CurrentUser;
        const ids = [...new Set(people)].filter((id) => id !== null && id !== user.id);
        if (ids.length === 0) return;
        const staff = yield* staffWhere(sql, sql`u.id IN ${sql.in(ids)}`);
        yield* notifications.notify(
          staff
            .filter((person) => canOpen("quote", person))
            .map((person) => ({
              ...recordOf(quote),
              userId: person.id,
              kind,
              actorId: user.id,
              actorName: user.name || user.email,
              excerpt: excerptOf(what),
            })),
        );
      });

      const answered = (quote: NoticeQuote, people: ReadonlyArray<string | null>, what: string) =>
        tell("approval", quote, people, what);
      const priced = (quote: NoticeQuote, asker: string | null, what: string) =>
        tell("request", quote, [asker], what);

      const today = sql`(now() AT TIME ZONE ${BUSINESS_TIME_ZONE})::date`;
      const dayOf = (at: string) =>
        sql`(${sql.literal(at)} AT TIME ZONE ${BUSINESS_TIME_ZONE})::date`;
      /** The reminders: nobody's doing, unlike a submission or an answer. */
      const reminders = sql`n.kind = 'approval' AND n.actor_id IS NULL`;

      const remindWaiting = Effect.gen(function* () {
        // One run at a time, so two at once can't both remind.
        yield* sql`SELECT pg_advisory_xact_lock(hashtext('quote_approval.reminders'))`;
        yield* sql`
          DELETE FROM notifications n
          WHERE ${reminders} AND n.read_at IS NULL AND ${dayOf("n.created_at")} < ${today}
        `;
        const rules = yield* readApprovalRules(sql);
        const waiting = yield* sql`
          SELECT q.quote_no AS "quoteNo", q.reference, c.name AS "customerName",
                 ${dayOf("s.at")}::text AS "submittedOn"
          FROM quotes q
          LEFT JOIN customers c ON c.code = q.customer_code
          LEFT JOIN auth_user pu ON pu.id = coalesce(q.priced_by, q.created_by)
          CROSS JOIN LATERAL (
            SELECT coalesce(max(e.created_at), q.updated_at) AS at FROM quote_events e
            WHERE e.quote_id = q.id AND e.action = 'submitted'
          ) s
          WHERE q.approval_status = 'submitted' AND ${needsApprovalSql(sql, rules)}
            AND ${dayOf("s.at")} < ${today}
          ORDER BY s.at, q.id
        `.pipe(Effect.flatMap(decodeWaiting));
        const oldest = waiting[0];
        if (oldest === undefined) return { reminded: 0 };
        // A retried run sends nothing twice.
        const told = new Set(
          (yield* sql`
            SELECT n.user_id AS "userId" FROM notifications n
            WHERE ${reminders} AND ${dayOf("n.created_at")} = ${today}
          `.pipe(Effect.flatMap(decodeUsers))).map((row) => row.userId),
        );
        const people = (yield* waitedFor(rules)).filter((person) => !told.has(person.id));
        const names = waiting
          .slice(0, NAMED)
          .map((quote) => quote.reference)
          .join(", ");
        const since = `Waiting for your approval since ${dayName(oldest.submittedOn)}`;
        const notice =
          waiting.length === 1
            ? { ...recordOf(oldest), excerpt: since }
            : {
                ...recordOf(oldest),
                recordLabel: `${waiting.length} quotes`,
                path: QUEUE_PATH,
                excerpt: excerptOf(
                  `Waiting for your approval: ${names}${
                    waiting.length > NAMED ? ` and ${waiting.length - NAMED} more` : ""
                  }`,
                ),
              };
        yield* notifications.notify(
          people.map(
            (person): NewNotification => ({
              ...notice,
              userId: person.id,
              kind: "approval",
              actorId: null,
              actorName: "RL One",
            }),
          ),
        );
        return { reminded: people.length };
      }).pipe(
        sql.withTransaction,
        Effect.orDie,
        runAfterCommit,
        Effect.withSpan("ApprovalNotices.remindWaiting"),
      );

      return { submitted, answered, priced, remindWaiting };
    }),
  ).pipe(Layer.provide(NotificationRepo.layer));
}
