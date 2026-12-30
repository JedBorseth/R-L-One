import { CurrentUser, type DesignRequest, OUTSIDE_ROLES } from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import {
  excerptOf,
  type NewNotification,
  NotificationRepo,
} from "../notifications/NotificationRepo.ts";
import { canOpen, staffWhere } from "../notifications/recipients.ts";

/** The ids of everyone with the outside designer's role: every request is for all of them. */
export const designerIds = (sql: SqlClient.SqlClient) =>
  sql`SELECT user_id FROM staff_roles WHERE role IN ${sql.in(OUTSIDE_ROLES)}`;

/** The ids of whoever sent request `key`. */
export const requesterId = (sql: SqlClient.SqlClient, key: string) =>
  sql`SELECT created_by FROM design_requests WHERE id = ${Number(key)}`;

/**
 * Design requests on the bell (docs/notifications.md, "Design requests"). Only the latest news of
 * a request stays unread, so ten changes are not ten notices.
 */
export class DesignRequestNotices extends Context.Service<
  DesignRequestNotices,
  {
    /** Tells the designers `what` happened, unless they did it. Joins the transaction. */
    readonly tellDesigners: (
      request: DesignRequest,
      what: string,
    ) => Effect.Effect<void, never, CurrentUser>;
    /** Tells everyone on the request: the designers, who sent it, and who commented or watches. */
    readonly tellAll: (
      request: DesignRequest,
      what: string,
    ) => Effect.Effect<void, never, CurrentUser>;
  }
>()("rl-one/design-requests/DesignRequestNotices") {
  static readonly layer = Layer.effect(
    DesignRequestNotices,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const notifications = yield* NotificationRepo;

      const tell = Effect.fnUntraced(function* (
        request: DesignRequest,
        what: string,
        ids: Statement.Fragment,
      ) {
        const user = yield* CurrentUser;
        const key = String(request.requestNo);
        const path = `/design-requests/${key}`;
        const people = (yield* staffWhere(sql, sql`u.id IN (${ids})`)).filter(
          (person) => person.id !== user.id && canOpen("designRequest", person),
        );
        if (people.length === 0) return;
        yield* sql`
          DELETE FROM notifications
          WHERE kind = 'request' AND path = ${path} AND read_at IS NULL
            AND user_id IN ${sql.in(people.map((person) => person.id))}
        `.pipe(Effect.orDie);
        yield* notifications.notify(
          people.map(
            (person): NewNotification => ({
              userId: person.id,
              kind: "request",
              actorId: user.id,
              actorName: user.name || user.email,
              recordKind: "designRequest",
              recordKey: key,
              recordLabel: `Design request ${key} · ${request.title}`,
              path,
              commentId: null,
              excerpt: excerptOf(what),
            }),
          ),
        );
      });

      return {
        tellDesigners: (request, what) => tell(request, what, designerIds(sql)),
        tellAll: (request, what) => {
          const key = String(request.requestNo);
          return tell(
            request,
            what,
            sql`${designerIds(sql)}
                UNION ${requesterId(sql, key)}
                UNION SELECT author_id FROM comments
                      WHERE record_kind = 'designRequest' AND record_key = ${key}
                UNION SELECT user_id FROM record_watches
                      WHERE record_kind = 'designRequest' AND record_key = ${key} AND watching`,
          );
        },
      };
    }),
  ).pipe(Layer.provide(NotificationRepo.layer));
}
