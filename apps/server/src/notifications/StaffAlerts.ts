import {
  CurrentUser,
  OUTSIDE_ROLES,
  type SendStaffAlertInput,
  StaffAlert,
  type StaffUser,
  SYSTEM_SENDER,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import { NotificationRepo } from "./NotificationRepo.ts";
import { staffWhere } from "./recipients.ts";

const decodeAlerts = Schema.decodeUnknownEffect(Schema.Array(StaffAlert));

/** How many alerts the list shows. */
const LISTED = 100;

/** Alerts an admin sends to everyone (docs/notifications.md, "Alerts to everyone"). */
export class StaffAlerts extends Context.Service<
  StaffAlerts,
  {
    /** The latest alerts, newest first, with how many have yet to read each. */
    readonly list: Effect.Effect<ReadonlyArray<StaffAlert>>;
    /**
     * To everyone with a staff role whose account isn't disabled, whoever sends it included.
     * Someone outside the company (`OUTSIDE_ROLES` only) gets none.
     */
    readonly send: (input: SendStaffAlertInput) => Effect.Effect<StaffAlert, never, CurrentUser>;
  }
>()("rl-one/notifications/StaffAlerts") {
  static readonly layer = Layer.effect(
    StaffAlerts,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const notifications = yield* NotificationRepo;

      const load = (where: Statement.Fragment) =>
        sql`
          SELECT a.id, a.message, CASE WHEN a.from_system THEN 'system' ELSE 'me' END AS "from",
                 coalesce(nullif(u.name, ''), u.email) AS "sentBy", a.sent_at AS "sentAt",
                 a.sent_to AS "sentTo",
                 (SELECT count(*)::int FROM notifications n
                  WHERE n.kind = 'alert' AND n.read_at IS NULL
                    AND n.record_key = a.id::text) AS unread
          FROM staff_alerts a
          JOIN auth_user u ON u.id = a.sent_by
          WHERE ${where}
          ORDER BY a.id DESC
          LIMIT ${LISTED}
        `.pipe(Effect.flatMap(decodeAlerts), Effect.orDie);

      const senderName = (user: StaffUser, from: SendStaffAlertInput["from"]) =>
        from === "system" ? SYSTEM_SENDER : user.name || user.email;

      const send = Effect.fn("StaffAlerts.send")(function* ({
        message,
        from,
      }: SendStaffAlertInput) {
        const user = yield* CurrentUser;
        // Company news is for staff: someone who holds only an outside role is left out.
        const everyone = yield* staffWhere(
          sql,
          sql`EXISTS (SELECT 1 FROM staff_roles sr
                      WHERE sr.user_id = u.id AND sr.role NOT IN ${sql.in(OUTSIDE_ROLES)})`,
        );
        const [row] = yield* sql<{ id: number }>`
          INSERT INTO staff_alerts (message, from_system, sent_by, sent_to)
          VALUES (${message}, ${from === "system"}, ${user.id}, ${everyone.length})
          RETURNING id
        `.pipe(Effect.orDie);
        const id = row!.id;
        const name = senderName(user, from);
        yield* notifications.notify(
          everyone.map((person) => ({
            userId: person.id,
            kind: "alert",
            actorId: from === "system" ? null : user.id,
            actorName: name,
            recordKind: "alert",
            recordKey: String(id),
            recordLabel: name,
            // It has no page: the bell shows all of it.
            path: "",
            commentId: null,
            excerpt: message,
          })),
        );
        return (yield* load(sql`a.id = ${id}`))[0]!;
      });

      return { list: load(sql`true`), send };
    }),
  ).pipe(Layer.provide(NotificationRepo.layer));
}
