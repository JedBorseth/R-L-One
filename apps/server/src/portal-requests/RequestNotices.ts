import {
  dateText,
  type PortalRequestKind,
  type PortalRequestView,
  permissionsFor,
  ROLES,
  type Role,
} from "@rl-one/domain";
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
import { activeWith, type StaffRow, staffWhere } from "../notifications/recipients.ts";

/** What accepting a request of each kind needs; declining it needs the same. */
export const decidePermission = { quote: "estimating.edit", order: "orders.edit" } as const;

const decodeAccounts = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ name: Schema.String, repCode: Schema.NullOr(Schema.String) })),
);

const isRole = (role: string): role is Role => (ROLES as ReadonlyArray<string>).includes(role);

const mayDecide = (kind: PortalRequestKind) => (person: StaffRow) =>
  permissionsFor(person.roles.filter(isRole)).includes(decidePermission[kind]);

/** The page a request opens on. */
const pathOf = (id: number) => `/customer-requests/${id}`;

/**
 * Tells staff of a customer's quote or order request (docs/notifications.md, "Customer
 * requests"): whoever is linked to the account's rep code, and the order desk, which is everyone
 * in Sales who isn't linked to a rep code and whoever an admin put on it. While that is nobody,
 * the managers and admins.
 */
export class RequestNotices extends Context.Service<
  RequestNotices,
  {
    /** Joins the caller's transaction. */
    readonly sent: (customerCode: string, request: PortalRequestView) => Effect.Effect<void>;
    /** Takes back the unread notices of a request a colleague has decided. */
    readonly decided: (id: number) => Effect.Effect<void>;
  }
>()("rl-one/portal-requests/RequestNotices") {
  static readonly layer = Layer.effect(
    RequestNotices,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const notifications = yield* NotificationRepo;

      const sent = Effect.fn("RequestNotices.sent")(function* (
        customerCode: string,
        request: PortalRequestView,
      ) {
        const [account] = yield* sql`
          SELECT name, rep_code AS "repCode" FROM customers WHERE code = ${customerCode}
        `.pipe(Effect.flatMap(decodeAccounts), Effect.orDie);
        if (!account) return;
        const linked = sql`SELECT p.user_id FROM staff_preferences p WHERE p.rep_code`;
        const able = (staff: ReadonlyArray<StaffRow>) => staff.filter(mayDecide(request.kind));
        const people = able(
          yield* staffWhere(
            sql,
            sql`(u.id IN (${linked} = ${account.repCode})
                 OR u.id IN (SELECT od.user_id FROM staff_preferences od WHERE od.order_desk)
                 OR (EXISTS (SELECT 1 FROM staff_roles sr
                             WHERE sr.user_id = u.id AND sr.role IN ('sales', 'orderdesk'))
                     AND u.id NOT IN (${linked} IS NOT NULL)))`,
          ),
        );
        const told =
          people.length > 0
            ? people
            : able(
                yield* staffWhere(
                  sql,
                  sql`EXISTS (SELECT 1 FROM staff_roles sr
                              WHERE sr.user_id = u.id AND sr.role IN ('manager', 'admin'))
                      AND ${sql.literal(activeWith(decidePermission[request.kind]))}`,
                ),
              );
        const quantities = request.quantities.map((q) => q.toLocaleString("en-CA")).join(", ");
        const what =
          request.kind === "quote"
            ? `Asks for a quote: ${request.summary} (${quantities})`
            : `Asks to order again: ${quantities} of ${request.summary}${
                request.wantedOn ? `, wanted by ${dateText(request.wantedOn)}` : ""
              }`;
        yield* notifications.notify(
          told.map(
            (person): NewNotification => ({
              userId: person.id,
              kind: "request",
              actorId: null,
              actorName: account.name,
              recordKind: "customer",
              recordKey: customerCode,
              recordLabel: `Customer ${customerCode} · ${account.name}`,
              path: pathOf(request.id),
              commentId: null,
              excerpt: excerptOf(what),
            }),
          ),
        );
      });

      const decided = Effect.fn("RequestNotices.decided")(function* (id: number) {
        yield* sql`
          DELETE FROM notifications
          WHERE kind = 'request' AND path = ${pathOf(id)} AND read_at IS NULL
        `.pipe(Effect.orDie);
      });

      return { sent, decided };
    }),
  ).pipe(Layer.provide(NotificationRepo.layer));
}
