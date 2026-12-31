import {
  CurrentUser,
  DELIVERY_OUTCOME_LABELS,
  DeliveryOutcome,
  InvalidState,
  NotFound,
  ProblemHandled,
  type StaffUser,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import {
  excerptOf,
  type NewNotification,
  NotificationRepo,
} from "../notifications/NotificationRepo.ts";
import { canOpen, type StaffRow, staffWhere } from "../notifications/recipients.ts";
import { withoutContacts } from "../shared/Contacts.ts";
import { findRecords } from "../shared/recordNames.ts";
import { DELIVERY_PROBLEM } from "./deliveryProblems.ts";

const decodeProblems = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      outcome: DeliveryOutcome,
      note: Schema.String,
      handled: Schema.NullOr(ProblemHandled),
      returnsToCredit: Schema.Array(Schema.Int),
    }),
  ),
);
/** What deals with a problem already, when someone says nothing more is needed. */
const DEALT_WITH_BY = {
  return: "A customer return",
  credit: "A credit note",
  invoice: "A lower quantity on its invoice",
} as const;
const decodeHeads = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      status: Schema.String,
      deliveryMethod: Schema.String,
      ready: Schema.Boolean,
      delivered: Schema.Boolean,
    }),
  ),
);

/**
 * What follows a BOL's delivery (docs/transport.md): who is told that one went wrong, marking a
 * problem as needing nothing more, and saying that a customer pickup is ready.
 */
export class DeliveryFollowUps extends Context.Service<
  DeliveryFollowUps,
  {
    /**
     * After a delivery is recorded: when it is a problem, tells the customer's rep and whoever
     * entered its orders. Whoever watches the BOL or an order on it hears of it from
     * `ChangeNotices` already. With none of them, the whole order desk is told.
     */
    readonly tellOfProblem: (despatchNo: number) => Effect.Effect<void, never, CurrentUser>;
    /** The delivery was recorded afresh: what someone decided about the old record is void. */
    readonly reopen: (despatchNo: number) => Effect.Effect<void>;
    /** `resolveDeliveryProblem`: nothing more is needed (`note`), or open again (null). */
    readonly resolve: (
      despatchNo: number,
      note: string | null,
    ) => Effect.Effect<void, NotFound | InvalidState | ValidationFailed, CurrentUser>;
    /** `setReadyForPickup`: the first time it is ready, the people above and watchers are told. */
    readonly setReady: (
      despatchNo: number,
      ready: boolean,
    ) => Effect.Effect<void, NotFound | InvalidState, CurrentUser>;
  }
>()("rl-one/transport/DeliveryFollowUps") {
  static readonly layer = Layer.effect(
    DeliveryFollowUps,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const notifications = yield* NotificationRepo;

      const refuse = (despatchNo: number, message: string) =>
        new InvalidState({ entity: "Despatch", key: String(despatchNo), message });

      const staff = (where: Statement.Fragment) =>
        staffWhere(sql, where).pipe(
          Effect.map((people) => people.filter((person) => canOpen("despatch", person))),
        );

      /** The customer's rep and whoever entered the BOL's orders; and who watches either. */
      const peopleOf = Effect.fn("DeliveryFollowUps.peopleOf")(function* (despatchNo: number) {
        const orders = sql`
          SELECT DISTINCT l.order_no FROM despatch_lines dl
          JOIN sales_order_lines l ON l.id = dl.sales_order_line_id
          WHERE dl.despatch_no = ${despatchNo}
        `;
        const concerned = yield* staff(sql`(
          u.id IN (SELECT so.created_by FROM sales_orders so WHERE so.order_no IN (${orders}))
          OR u.id IN (SELECT sp.user_id FROM staff_preferences sp
                      JOIN customers c ON c.rep_code = sp.rep_code
                      JOIN despatch_notes d ON d.customer_code = c.code
                      WHERE d.despatch_no = ${despatchNo}))`);
        const watching = yield* staff(sql`
          u.id IN (SELECT w.user_id FROM record_watches w
                   WHERE w.watching
                     AND ((w.record_kind = 'despatch' AND w.record_key = ${String(despatchNo)})
                          OR (w.record_kind = 'salesOrder'
                              AND w.record_key IN (SELECT o.order_no::text FROM (${orders}) o))))
        `);
        return { concerned, watching };
      });

      const orderDesk = staff(
        sql`(u.id IN (SELECT s.user_id FROM staff_roles s WHERE s.role IN ('sales', 'orderdesk'))
             OR u.id IN (SELECT od.user_id FROM staff_preferences od WHERE od.order_desk))`,
      );

      const tell = Effect.fn("DeliveryFollowUps.tell")(function* (
        user: StaffUser,
        people: ReadonlyArray<StaffRow>,
        despatchNo: number,
        notice: Pick<NewNotification, "kind" | "excerpt">,
      ) {
        const key = String(despatchNo);
        const record = (yield* findRecords(sql, "despatch", [key]).pipe(Effect.orDie)).get(key);
        if (record === undefined) return;
        const once = new Map(people.map((person) => [person.id, person]));
        yield* notifications.notify(
          [...once.keys()]
            .filter((id) => id !== user.id)
            .map((userId) => ({
              ...notice,
              userId,
              actorId: user.id,
              actorName: user.name || user.email,
              recordKind: "despatch" as const,
              recordKey: key,
              recordLabel: record.label,
              path: record.path,
              commentId: null,
            })),
        );
      });

      const problemOf = (despatchNo: number) =>
        sql`
          SELECT p.outcome, p.note, p.handled, p.returns_to_credit AS "returnsToCredit"
          FROM despatch_notes d CROSS JOIN LATERAL ${sql.literal(DELIVERY_PROBLEM)} p
          WHERE d.despatch_no = ${despatchNo}
        `.pipe(
          Effect.flatMap(decodeProblems),
          Effect.orDie,
          Effect.map((rows) => rows[0] ?? null),
        );

      const tellOfProblem = Effect.fn("DeliveryFollowUps.tellOfProblem")(function* (
        despatchNo: number,
      ) {
        const problem = yield* problemOf(despatchNo);
        if (problem === null || problem.handled !== null) return;
        const user = yield* CurrentUser;
        const { concerned, watching } = yield* peopleOf(despatchNo);
        const watchers = new Set(watching.map((person) => person.id));
        const people =
          concerned.length + watching.length === 0
            ? yield* orderDesk
            : concerned.filter((person) => !watchers.has(person.id));
        yield* tell(user, people, despatchNo, {
          kind: "problem",
          excerpt: excerptOf(
            `${DELIVERY_OUTCOME_LABELS[problem.outcome]}: ${withoutContacts(problem.note)}`,
          ),
        });
      });

      const reopen = (despatchNo: number) =>
        sql`DELETE FROM delivery_problem_resolutions WHERE despatch_no = ${despatchNo}`.pipe(
          Effect.orDie,
          Effect.asVoid,
        );

      /** The BOL, locked. */
      const head = Effect.fn("DeliveryFollowUps.head")(function* (despatchNo: number) {
        const [row] = yield* sql`
          SELECT d.status, d.delivery_method AS "deliveryMethod",
                 d.ready_for_pickup_at IS NOT NULL AS ready,
                 EXISTS (SELECT 1 FROM stop_deliveries s WHERE s.despatch_no = d.despatch_no)
                   AS delivered
          FROM despatch_notes d WHERE d.despatch_no = ${despatchNo}
          FOR UPDATE
        `.pipe(Effect.flatMap(decodeHeads), Effect.orDie);
        if (!row) return yield* new NotFound({ entity: "Despatch", key: String(despatchNo) });
        return row;
      });

      const resolve = Effect.fn("DeliveryFollowUps.resolve")(
        function* (despatchNo: number, note: string | null) {
          const user = yield* CurrentUser;
          yield* head(despatchNo);
          if (note === null) return yield* reopen(despatchNo);
          const why = note.trim();
          if (why === "")
            return yield* new ValidationFailed({ message: "Say why nothing more is needed" });
          const problem = yield* problemOf(despatchNo);
          if (problem === null)
            return yield* refuse(despatchNo, `BOL ${despatchNo} has no delivery problem`);
          if (problem.returnsToCredit.length > 0)
            return yield* refuse(
              despatchNo,
              `Return ${problem.returnsToCredit.join(", ")} is not credited yet: credit it, or mark it as needing no credit`,
            );
          if (problem.handled !== null && problem.handled !== "no_action")
            return yield* refuse(
              despatchNo,
              `${DEALT_WITH_BY[problem.handled]} deals with it already`,
            );
          yield* sql`
            INSERT INTO delivery_problem_resolutions (despatch_no, note, resolved_by)
            VALUES (${despatchNo}, ${why}, ${user.id})
            ON CONFLICT (despatch_no) DO UPDATE SET
              note = excluded.note, resolved_by = excluded.resolved_by, resolved_at = now()
          `.pipe(Effect.orDie);
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", (e) => Effect.die(e)),
      );

      const setReady = Effect.fn("DeliveryFollowUps.setReady")(
        function* (despatchNo: number, ready: boolean) {
          const user = yield* CurrentUser;
          const bol = yield* head(despatchNo);
          if (ready === bol.ready) return;
          if (!ready) {
            yield* sql`
              UPDATE despatch_notes SET ready_for_pickup_at = NULL, ready_for_pickup_by = NULL
              WHERE despatch_no = ${despatchNo}
            `.pipe(Effect.orDie);
            return;
          }
          if (bol.status !== "confirmed")
            return yield* refuse(despatchNo, "The shipment is cancelled");
          if (bol.deliveryMethod !== "pickup")
            return yield* refuse(despatchNo, `BOL ${despatchNo} is not a customer pickup`);
          if (bol.delivered)
            return yield* refuse(despatchNo, `BOL ${despatchNo} was picked up already`);
          yield* sql`
            UPDATE despatch_notes SET ready_for_pickup_at = now(), ready_for_pickup_by = ${user.id}
            WHERE despatch_no = ${despatchNo}
          `.pipe(Effect.orDie);
          const { concerned, watching } = yield* peopleOf(despatchNo);
          const people = [...concerned, ...watching];
          yield* tell(user, people.length === 0 ? yield* orderDesk : people, despatchNo, {
            kind: "change",
            excerpt: "Ready for pickup: tell the customer",
          });
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", (e) => Effect.die(e)),
      );

      return DeliveryFollowUps.of({ tellOfProblem, reopen, resolve, setReady });
    }),
  ).pipe(Layer.provide(NotificationRepo.layer));
}
