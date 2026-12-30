import { BUSINESS_TIME_ZONE, CurrentUser, dateText } from "@rl-one/domain";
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
import { runAfterCommit } from "../shared/afterCommit.ts";

/** What a notice needs to know of a request. */
const NoticeRequest = Schema.Struct({
  requestNo: Schema.Int,
  supplierName: Schema.String,
  description: Schema.String,
  replyBy: Schema.NullOr(Schema.String),
  quoteReference: Schema.NullOr(Schema.String),
  /** Whoever asked, and whoever wrote the quote it is for. */
  people: Schema.Array(Schema.String),
});
type NoticeRequest = typeof NoticeRequest.Type;
const decodeRequests = Schema.decodeUnknownEffect(Schema.Array(NoticeRequest));

const REQUEST = `
  r.request_no AS "requestNo", s.name AS "supplierName", r.description,
  r.reply_by::text AS "replyBy", q.reference AS "quoteReference",
  array_remove(ARRAY[r.created_by, CASE WHEN q.created_by IS DISTINCT FROM r.created_by
                                        THEN q.created_by END], NULL) AS people`;

const pathOf = (requestNo: number) => `/purchasing/supplier-requests/${requestNo}`;

const recordOf = (request: NoticeRequest) => ({
  recordKind: "supplierRequest" as const,
  recordKey: String(request.requestNo),
  recordLabel: `Supplier request ${request.requestNo} · ${request.supplierName}`,
  path: pathOf(request.requestNo),
  commentId: null,
});

/** "ZZ wax coating, for quote 1234". */
const about = (request: NoticeRequest) =>
  [
    request.description,
    ...(request.quoteReference === null ? [] : [`for quote ${request.quoteReference}`]),
  ]
    .filter((part) => part !== "")
    .join(", ");

/**
 * What a supplier was asked to price, on the bell (docs/notifications.md, "Supplier quote
 * requests"): whoever asked, and whoever wrote the quote it is for, hear that a reply is due and
 * that it has come in.
 */
export class SupplierRequestNotices extends Context.Service<
  SupplierRequestNotices,
  {
    /** Tells them a colleague recorded the supplier's reply. Joins the transaction. */
    readonly replied: (requestNo: number) => Effect.Effect<void, never, CurrentUser>;
    /**
     * Reminds them of each request sent and not answered whose reply is due by `today` (the
     * business day, by default). Each reply-by date is reminded once.
     */
    readonly remindDue: (today?: string) => Effect.Effect<{ readonly reminded: number }>;
  }
>()("rl-one/purchasing/SupplierRequestNotices") {
  static readonly layer = Layer.effect(
    SupplierRequestNotices,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const notifications = yield* NotificationRepo;

      const readers = (ids: ReadonlyArray<string>) =>
        ids.length === 0
          ? Effect.succeed([])
          : staffWhere(sql, sql`u.id IN ${sql.in(ids)}`).pipe(
              Effect.map((staff) => staff.filter((person) => canOpen("supplierRequest", person))),
            );

      const replied = Effect.fn("SupplierRequestNotices.replied")(function* (requestNo: number) {
        const user = yield* CurrentUser;
        const [request] = yield* sql`
          SELECT ${sql.literal(REQUEST)}
          FROM supplier_requests r JOIN suppliers s ON s.code = r.supplier_code
          LEFT JOIN quotes q ON q.id = r.quote_id
          WHERE r.request_no = ${requestNo}
        `.pipe(Effect.flatMap(decodeRequests), Effect.orDie);
        if (request === undefined) return;
        // A reminder nobody read is out of date.
        yield* sql`
          DELETE FROM notifications
          WHERE kind = 'due' AND path = ${pathOf(requestNo)} AND read_at IS NULL
        `.pipe(Effect.orDie);
        const people = yield* readers(request.people.filter((id) => id !== user.id));
        yield* notifications.notify(
          people.map(
            (person): NewNotification => ({
              ...recordOf(request),
              userId: person.id,
              kind: "request",
              actorId: user.id,
              actorName: user.name || user.email,
              // Prices stay on the page, which shows them to those who may see costs.
              excerpt: excerptOf(`The supplier replied: ${about(request)}`),
            }),
          ),
        );
      });

      const remindDue = Effect.fn("SupplierRequestNotices.remindDue")(
        function* (today?: string) {
          const day =
            today === undefined
              ? sql`(now() AT TIME ZONE ${BUSINESS_TIME_ZONE})::date`
              : sql`${today}::date`;
          // Claimed first, so a second run (or a retried one) never reminds again.
          const due = yield* sql`
            WITH claimed AS (
              UPDATE supplier_requests SET reminded_reply_by = reply_by
              WHERE reply_by <= ${day} AND reminded_reply_by IS DISTINCT FROM reply_by
                AND sent_at IS NOT NULL AND replied_on IS NULL AND cancelled_at IS NULL
              RETURNING *
            )
            SELECT ${sql.literal(REQUEST)}
            FROM claimed r JOIN suppliers s ON s.code = r.supplier_code
            LEFT JOIN quotes q ON q.id = r.quote_id
            ORDER BY r.reply_by, r.request_no
          `.pipe(Effect.flatMap(decodeRequests), Effect.orDie);
          const reminders: Array<NewNotification> = [];
          for (const request of due) {
            for (const person of yield* readers(request.people)) {
              reminders.push({
                ...recordOf(request),
                userId: person.id,
                kind: "due",
                actorId: null,
                actorName: "RL One",
                excerpt: excerptOf(
                  `No reply yet, due ${dateText(request.replyBy ?? "")}: ${about(request)}`,
                ),
              });
            }
          }
          yield* notifications.notify(reminders, (mine) => ({
            title: `${mine.length} supplier replies due`,
            body: excerptOf(mine.map((n) => n.recordLabel).join("; ")),
            url: "/purchasing/supplier-requests",
            tag: "supplier-requests-due",
          }));
          return { reminded: reminders.length };
        },
        sql.withTransaction,
        Effect.orDie,
        runAfterCommit,
      );

      return { replied, remindDue };
    }),
  ).pipe(Layer.provide(NotificationRepo.layer));
}
