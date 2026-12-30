import { BUSINESS_TIME_ZONE, CurrentUser, dateText, type QuoteRequest } from "@rl-one/domain";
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
import { activeWith, canOpen, type StaffRow, staffWhere } from "../notifications/recipients.ts";
import { dayName } from "../notifications/TaskNotices.ts";
import { runAfterCommit } from "../shared/afterCommit.ts";

/** Where a request stands, from its quotes (domain QuoteRequest.ts); `r` is `quote_requests`. */
export const QUOTE_REQUEST_STATUS = `(CASE
  WHEN r.closed_at IS NOT NULL THEN 'closed'
  WHEN NOT EXISTS (SELECT 1 FROM quotes q WHERE q.quote_request_id = r.id) THEN 'new'
  WHEN EXISTS (SELECT 1 FROM quotes q WHERE q.quote_request_id = r.id AND q.status = 'draft')
    THEN 'quoting'
  ELSE 'quoted' END)`;

/** What a notice needs to know of a request. */
const NoticeRequest = Schema.Struct({
  requestNo: Schema.Int,
  title: Schema.String,
  company: Schema.String,
  dueOn: Schema.NullOr(Schema.String),
  assignedTo: Schema.NullOr(Schema.String),
  createdBy: Schema.NullOr(Schema.String),
});
const decodeRequests = Schema.decodeUnknownEffect(Schema.Array(NoticeRequest));
const decodeDay = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ day: Schema.String })));

const pathOf = (requestNo: number) => `/quote-requests/${requestNo}`;

const recordOf = (request: Pick<QuoteRequest, "requestNo" | "company">) => ({
  recordKind: "quoteRequest" as const,
  recordKey: String(request.requestNo),
  recordLabel: `Quote request ${request.requestNo} · ${request.company}`,
  path: pathOf(request.requestNo),
  commentId: null,
});

/** "ZZ tray, due 12/21/26". */
const wanted = (request: Pick<QuoteRequest, "title" | "dueOn">) =>
  `${request.title}${request.dueOn === null ? "" : `, due ${dateText(request.dueOn)}`}`;

/**
 * Quote requests on the bell (docs/notifications.md, "Quote requests"): whoever is given one, or
 * everyone who quotes while nobody has it, hears of it; whoever logged it hears that it was
 * quoted or closed; and each working morning, whoever is to price it hears that it is due.
 */
export class QuoteRequestNotices extends Context.Service<
  QuoteRequestNotices,
  {
    /**
     * Tells whoever has the request now, or the Quoting staff when nobody does, unless that is
     * the signed-in user. Takes back what others have not read yet. Joins the transaction.
     */
    readonly waiting: (request: QuoteRequest) => Effect.Effect<void, never, CurrentUser>;
    /** Tells whoever logged the request that a colleague closed it. */
    readonly closed: (request: QuoteRequest) => Effect.Effect<void, never, CurrentUser>;
    /** A quote was started from the request: it is no longer news to the others. */
    readonly started: (requestNo: number) => Effect.Effect<void>;
    /** Tells whoever logged the request that a colleague sent quote `reference` for it. */
    readonly quoted: (
      requestNo: number,
      reference: string,
    ) => Effect.Effect<void, never, CurrentUser>;
    /**
     * Reminds whoever is to price each request due by `today` (the business day, by default)
     * that has no reminder yet: its estimator, or the Quoting staff. Each due date is reminded
     * once; moving a request to another day reminds again.
     */
    readonly remindDue: (today?: string) => Effect.Effect<{ readonly reminded: number }>;
  }
>()("rl-one/quote-requests/QuoteRequestNotices") {
  static readonly layer = Layer.effect(
    QuoteRequestNotices,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const notifications = yield* NotificationRepo;

      const withRole = (roles: ReadonlyArray<string>) =>
        staffWhere(
          sql,
          sql`EXISTS (SELECT 1 FROM staff_roles sr
                      WHERE sr.user_id = u.id AND sr.role IN ${sql.in(roles)})
              AND ${sql.literal(activeWith("estimating.edit"))}`,
        ).pipe(Effect.map((staff) => staff.filter((person) => canOpen("quoteRequest", person))));

      /** Everyone in Quoting; while that is nobody, the managers and admins. */
      const quoters = Effect.gen(function* () {
        const staff = yield* withRole(["estimating"]);
        return staff.length > 0 ? staff : yield* withRole(["manager", "admin"]);
      });

      /** The assignee's active account, if they have one that opens requests. */
      const holding = (email: string) =>
        staffWhere(sql, sql`lower(u.email) = ${email}`).pipe(
          Effect.map((staff) => staff.filter((person) => canOpen("quoteRequest", person))),
        );

      /** Takes back the notices of a request that nobody has read. */
      const takeBack = (requestNo: number) =>
        sql`
          DELETE FROM notifications
          WHERE kind IN ('request', 'assigned', 'due') AND path = ${pathOf(requestNo)}
            AND read_at IS NULL
        `.pipe(Effect.orDie);

      const waiting = Effect.fn("QuoteRequestNotices.waiting")(function* (request: QuoteRequest) {
        const user = yield* CurrentUser;
        yield* takeBack(request.requestNo);
        const { assignedTo } = request;
        const people = assignedTo === null ? yield* quoters : yield* holding(assignedTo);
        yield* notifications.notify(
          people
            .filter((person) => person.id !== user.id)
            .map(
              (person): NewNotification => ({
                ...recordOf(request),
                userId: person.id,
                kind: assignedTo === null ? "request" : "assigned",
                actorId: user.id,
                actorName: user.name || user.email,
                excerpt: excerptOf(
                  assignedTo === null ? `Nobody has it yet: ${wanted(request)}` : wanted(request),
                ),
              }),
            ),
        );
      });

      const load = (requestNo: number) =>
        sql`
          SELECT r.id AS "requestNo", r.title, coalesce(c.name, r.company) AS company,
                 r.due_on::text AS "dueOn", r.assigned_to AS "assignedTo",
                 r.created_by AS "createdBy"
          FROM quote_requests r LEFT JOIN customers c ON c.code = r.customer_code
          WHERE r.id = ${requestNo}
        `.pipe(
          Effect.flatMap(decodeRequests),
          Effect.map((rows) => rows[0]),
          Effect.orDie,
        );

      /** Tells whoever logged the request what became of it, unless they did it themselves. */
      const tellAsker = Effect.fnUntraced(function* (requestNo: number, what: string) {
        const user = yield* CurrentUser;
        const request = yield* load(requestNo);
        if (request === undefined) return;
        const { createdBy } = request;
        if (createdBy === null || createdBy === user.id) return;
        const staff = yield* staffWhere(sql, sql`u.id = ${createdBy}`);
        yield* notifications.notify(
          staff
            .filter((person) => canOpen("quoteRequest", person))
            .map(
              (person): NewNotification => ({
                ...recordOf(request),
                userId: person.id,
                kind: "request",
                actorId: user.id,
                actorName: user.name || user.email,
                excerpt: excerptOf(what),
              }),
            ),
        );
      });

      const closed = Effect.fn("QuoteRequestNotices.closed")(function* (request: QuoteRequest) {
        const user = yield* CurrentUser;
        yield* takeBack(request.requestNo);
        yield* tellAsker(
          request.requestNo,
          `Closed by ${user.name || user.email}${request.closeNote ? `: ${request.closeNote}` : ""}`,
        );
      });

      // Whoever logged it keeps theirs: it may be the news of an earlier quote.
      const started = (requestNo: number) =>
        sql`
          DELETE FROM notifications n USING quote_requests r
          WHERE r.id = ${requestNo} AND n.path = ${pathOf(requestNo)} AND n.read_at IS NULL
            AND n.kind IN ('request', 'due') AND n.user_id IS DISTINCT FROM r.created_by
        `.pipe(Effect.asVoid, Effect.orDie);

      const quoted = Effect.fn("QuoteRequestNotices.quoted")(function* (
        requestNo: number,
        reference: string,
      ) {
        const user = yield* CurrentUser;
        yield* takeBack(requestNo);
        yield* tellAsker(requestNo, `Quoted: ${user.name || user.email} sent quote ${reference}`);
      });

      const remindDue = Effect.fn("QuoteRequestNotices.remindDue")(
        function* (today?: string) {
          const [{ day }] = (yield* sql`
            SELECT ${
              today === undefined
                ? sql`(now() AT TIME ZONE ${BUSINESS_TIME_ZONE})::date`
                : sql`${today}::date`
            }::text AS day
          `.pipe(Effect.flatMap(decodeDay), Effect.orDie)) as [{ day: string }];
          // Claimed first, so a second run (or a retried one) never reminds again.
          const due = yield* sql`
            WITH claimed AS (
              UPDATE quote_requests r SET reminded_due_on = r.due_on
              WHERE r.due_on <= ${day}::date AND r.reminded_due_on IS DISTINCT FROM r.due_on
                AND ${sql.literal(QUOTE_REQUEST_STATUS)} IN ('new', 'quoting')
              RETURNING r.*
            )
            SELECT r.id AS "requestNo", r.title, coalesce(c.name, r.company) AS company,
                   r.due_on::text AS "dueOn", r.assigned_to AS "assignedTo",
                   r.created_by AS "createdBy"
            FROM claimed r LEFT JOIN customers c ON c.code = r.customer_code
            ORDER BY r.due_on, r.id
          `.pipe(Effect.flatMap(decodeRequests), Effect.orDie);
          if (due.length === 0) return { reminded: 0 };
          const everyone = yield* quoters;
          const reminders: Array<NewNotification> = [];
          for (const request of due) {
            const holders: ReadonlyArray<StaffRow> =
              request.assignedTo === null ? [] : yield* holding(request.assignedTo);
            for (const person of holders.length > 0 ? holders : everyone) {
              reminders.push({
                ...recordOf(request),
                userId: person.id,
                kind: "due",
                actorId: null,
                actorName: "RL One",
                excerpt: excerptOf(
                  `${request.title}: ${
                    request.dueOn === day ? "due today" : `was due ${dayName(request.dueOn ?? day)}`
                  }`,
                ),
              });
            }
          }
          yield* notifications.notify(reminders, (mine) => ({
            title: `${mine.length} quote requests due`,
            body: excerptOf(mine.map((n) => n.recordLabel).join("; ")),
            url: "/quote-requests",
            tag: "quote-requests-due",
          }));
          return { reminded: reminders.length };
        },
        sql.withTransaction,
        Effect.orDie,
        runAfterCommit,
      );

      return { waiting, closed, started, quoted, remindDue };
    }),
  ).pipe(Layer.provide(NotificationRepo.layer));
}
