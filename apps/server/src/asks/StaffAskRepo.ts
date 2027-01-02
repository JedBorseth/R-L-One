import {
  type AskStaffInput,
  COMMENT_KIND_LABELS,
  type CommentKind,
  CurrentUser,
  STAFF_ASK_KINDS,
  STAFF_ASKS,
  StaffAsk,
  type StaffAskKind,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { RETURN_TO_CREDIT } from "../despatch/returnsToCredit.ts";
import { excerptOf, NotificationRepo } from "../notifications/NotificationRepo.ts";
import { activeWith, canOpen, staffWhere } from "../notifications/recipients.ts";
import { invalid, invalidState, notFound } from "../shared/refusals.ts";
import { rowsAs, rowsOf } from "../shared/rows.ts";
import { oneOr } from "../shared/sqlParts.ts";

const readAsks = rowsAs(StaffAsk);
const readAsked = rowsOf({ ...StaffAsk.fields, askerId: Schema.NullOr(Schema.String) });

const nameOf = (person: { readonly name: string; readonly email: string }) =>
  person.name || person.email;

const readRecords = rowsOf({
  label: Schema.String,
  path: Schema.String,
  waits: Schema.Boolean,
});

/** What to say when the step was done already, or was never needed. */
const NOTHING_TO_DO: { readonly [Kind in StaffAskKind]: string } = {
  approveItem: "This item is not waiting for approval",
  receiveGoods: "Nothing on this PO is waiting to be received",
  issueBoard: "This job is not waiting for board",
  creditReturn: "This return is not waiting for a credit",
  customerTerms: "",
};

/**
 * Requests for a step only another role may do (docs/notifications.md). The database closes one,
 * and takes its unread notices back, when the work is done (`close_staff_asks`).
 */
export class StaffAskRepo extends Context.Service<StaffAskRepo>()("rl-one/asks/StaffAskRepo", {
  make: Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const notifications = yield* NotificationRepo;

    const columns = sql.literal(`
        a.id, a.kind, a.record_key AS "recordKey", a.label, a.path, a.note,
        a.asked_name AS "askedBy", a.asked_at AS "askedAt", a.told`);

    const waiting = Effect.fn("StaffAskRepo.waiting")(function* (
      kind: StaffAskKind,
      recordKey: string,
    ) {
      const [ask] = yield* sql`
          SELECT ${columns} FROM staff_asks a
          WHERE a.kind = ${kind} AND a.record_key = ${recordKey} AND a.closed_at IS NULL
        `.pipe(readAsks);
      return ask ?? null;
    });

    const recordOf = (kind: StaffAskKind, key: string) => {
      switch (kind) {
        case "approveItem":
          return sql`
              SELECT 'Item ' || s.item_no || ' · ' || c.name AS label, '/specs/' || s.item_no AS path,
                     (NOT s.archived AND v.status IN ('pending', 'unapproved')) AS waits
              FROM specs s
              JOIN spec_versions v ON v.spec_id = s.id AND v.version_no = s.latest_version
              JOIN customers c ON c.code = s.customer_code
              WHERE s.item_no = ${key}`;
        case "receiveGoods":
          return sql`
              SELECT 'PO ' || po.po_no || ' · ' || su.name AS label,
                     '/purchasing/' || po.po_no AS path,
                     (po.status = 'open' AND EXISTS (
                       SELECT 1 FROM purchase_order_lines l
                       WHERE l.po_no = po.po_no AND l.status IN ('open', 'part_received'))) AS waits
              FROM purchase_orders po JOIN suppliers su ON su.code = po.supplier_code
              WHERE po.po_no::text = ${key}`;
        case "issueBoard":
          return sql`
              SELECT 'Job ' || w.wo_no AS label, '/production/' || w.wo_no AS path,
                     w.status IN ('open', 'in_progress') AS waits
              FROM works_orders w WHERE w.wo_no::text = ${key}`;
        case "creditReturn":
          return sql`
              SELECT 'Return ' || r.id || ' · ' || c.name AS label, '/returns/' || r.id AS path,
                     ${sql.literal(RETURN_TO_CREDIT("r"))} AS waits
              FROM customer_returns r JOIN customers c ON c.code = r.customer_code
              WHERE r.id::text = ${key}`;
        case "customerTerms":
          return sql`
              SELECT c.name AS label, '/customers/' || c.code AS path, true AS waits
              FROM customers c WHERE c.code = ${key}`;
      }
    };

    const tell = Effect.fn("StaffAskRepo.tell")(function* (
      people: ReadonlyArray<{ readonly id: string }>,
      record: {
        readonly kind: CommentKind;
        readonly key: string;
        readonly label: string;
        readonly path: string;
      },
      says: (by: string) => string,
    ) {
      const user = yield* CurrentUser;
      yield* notifications.notify(
        people.map((person) => ({
          userId: person.id,
          kind: "approval",
          actorId: user.id,
          actorName: nameOf(user),
          recordKind: record.kind,
          recordKey: record.key,
          recordLabel: record.label,
          path: record.path,
          commentId: null,
          excerpt: excerptOf(says(nameOf(user))),
        })),
      );
    });

    const ask = Effect.fn("StaffAskRepo.ask")(function* (input: AskStaffInput) {
      const user = yield* CurrentUser;
      const rules = STAFF_ASKS[input.kind];
      const nothingToDo = (why: string) =>
        invalidState(COMMENT_KIND_LABELS[rules.record], input.recordKey, why);
      const note = (input.note ?? "").trim();
      if (rules.noteNeeded && note === "") {
        return yield* invalid("Say what you need changed");
      }
      const record = yield* recordOf(input.kind, input.recordKey).pipe(
        readRecords,
        oneOr(notFound(COMMENT_KIND_LABELS[rules.record], input.recordKey)),
      );
      if (!record.waits) return yield* nothingToDo(NOTHING_TO_DO[input.kind]);
      const people = (yield* staffWhere(sql, sql.literal(activeWith(rules.permission)))).filter(
        (person) => person.id !== user.id && canOpen(rules.record, person),
      );
      if (people.length === 0) {
        return yield* invalid("Nobody else who can do this uses RL One yet: ask an admin");
      }
      const told = people.map(nameOf).sort((a, b) => a.localeCompare(b));
      // Two people asking at once: the second finds the first one's.
      const [made] = yield* sql`
            INSERT INTO staff_asks AS a
              (kind, record_kind, record_key, label, path, note, asked_by, asked_name, told)
            VALUES (${input.kind}, ${rules.record}, ${input.recordKey}, ${record.label},
                    ${record.path}, ${note}, ${user.id}, ${nameOf(user)},
                    ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(told)}::text::jsonb)))
            ON CONFLICT (kind, record_key) WHERE closed_at IS NULL DO NOTHING
            RETURNING ${columns}
          `.pipe(readAsks);
      if (made === undefined) {
        const already = yield* waiting(input.kind, input.recordKey);
        return already ?? (yield* nothingToDo("Somebody just dealt with this: reload to see it"));
      }
      yield* tell(
        people,
        { kind: rules.record, key: input.recordKey, label: record.label, path: record.path },
        (by) => `${by} asked you to ${rules.wants}${note ? `: ${note}` : ""}`,
      );
      return made;
    });

    /** What waits on the signed-in user, oldest first. */
    const mine = Effect.gen(function* () {
      const user = yield* CurrentUser;
      const kinds = STAFF_ASK_KINDS.filter((kind) => user.can(STAFF_ASKS[kind].permission));
      if (kinds.length === 0) return [];
      return yield* sql`
          SELECT ${columns} FROM staff_asks a
          WHERE a.closed_at IS NULL AND a.kind IN ${sql.in(kinds)}
          ORDER BY a.asked_at, a.id
        `.pipe(readAsks);
    }).pipe(Effect.withSpan("StaffAskRepo.mine"));

    const byId = Effect.fn("StaffAskRepo.byId")(function* (id: number) {
      const { askerId, ...ask } = yield* sql`
          SELECT ${columns}, a.asked_by AS "askerId" FROM staff_asks a
          WHERE a.id = ${id} AND a.closed_at IS NULL
        `.pipe(readAsked, oneOr(notFound("request", id)));
      return { ask, askerId };
    });

    const close = Effect.fn("StaffAskRepo.close")(function* (id: number) {
      const user = yield* CurrentUser;
      yield* sql`
          UPDATE staff_asks SET closed_at = now(), closed_by = ${user.id}
          WHERE id = ${id} AND closed_at IS NULL
        `.pipe(Effect.orDie);
    });

    /** Runs a save that may approve item `specNo`, then tells whoever asked for it. */
    const approving = <A, E, R>(specNo: string, approve: Effect.Effect<A, E, R>) =>
      Effect.gen(function* () {
        const user = yield* CurrentUser;
        // Read before: approving closes it.
        const [asked] = yield* sql<{ readonly id: string; readonly label: string }>`
            SELECT a.asked_by AS id, a.label FROM staff_asks a
            WHERE a.kind = 'approveItem' AND a.record_key = ${specNo} AND a.closed_at IS NULL
              AND a.asked_by IS NOT NULL AND a.asked_by <> ${user.id}
          `.pipe(Effect.orDie);
        const done = yield* approve;
        if (asked !== undefined) {
          const people = yield* staffWhere(sql, sql`u.id = ${asked.id}`);
          yield* tell(
            people.filter((person) => canOpen("spec", person)),
            { kind: "spec", key: specNo, label: asked.label, path: `/specs/${specNo}` },
            (by) => `Approved by ${by}: it can be ordered now`,
          );
        }
        return done;
      });

    return { ask, waiting, mine, byId, close, approving };
  }),
}) {
  static readonly layer = Layer.effect(StaffAskRepo, StaffAskRepo.make).pipe(
    Layer.provide(NotificationRepo.layer),
  );
}
