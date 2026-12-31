import {
  type AskStaffInput,
  COMMENT_KIND_LABELS,
  CurrentUser,
  InvalidState,
  NotFound,
  STAFF_ASK_KINDS,
  STAFF_ASKS,
  StaffAsk,
  type StaffAskKind,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { RETURN_TO_CREDIT } from "../despatch/returnsToCredit.ts";
import { excerptOf, NotificationRepo } from "../notifications/NotificationRepo.ts";
import { activeWith, canOpen, staffWhere } from "../notifications/recipients.ts";

const decodeAsks = Schema.decodeUnknownEffect(Schema.Array(StaffAsk));

/** A record somebody asks about: how it is named, its page, and why there is nothing to do. */
const RecordRow = Schema.Struct({
  label: Schema.String,
  path: Schema.String,
  waits: Schema.Boolean,
});
const decodeRecords = Schema.decodeUnknownEffect(Schema.Array(RecordRow));

/** What to say when the step was done already, or was never needed. */
const NOTHING_TO_DO: { readonly [Kind in StaffAskKind]: string } = {
  approveItem: "This item is not waiting for approval",
  receiveGoods: "Nothing on this PO is waiting to be received",
  issueBoard: "This job is not waiting for board",
  creditReturn: "This return is not waiting for a credit",
  customerTerms: "",
};

/**
 * Requests for a step only another role may do (docs/notifications.md). Asking tells everyone
 * who can do it; the database closes a request, and takes its unread notices back, when the work
 * is done (`close_staff_asks`).
 */
export class StaffAskRepo extends Context.Service<
  StaffAskRepo,
  {
    readonly ask: (
      input: AskStaffInput,
    ) => Effect.Effect<StaffAsk, NotFound | InvalidState | ValidationFailed, CurrentUser>;
    readonly waiting: (kind: StaffAskKind, recordKey: string) => Effect.Effect<StaffAsk | null>;
    /** What waits on the signed-in user, oldest first. */
    readonly mine: Effect.Effect<ReadonlyArray<StaffAsk>, never, CurrentUser>;
    readonly byId: (
      id: number,
    ) => Effect.Effect<{ readonly ask: StaffAsk; readonly askerId: string | null }, NotFound>;
    readonly close: (id: number) => Effect.Effect<void, never, CurrentUser>;
    /** Runs a save that may approve item `specNo`, then tells whoever asked for it. */
    readonly approving: <A, E, R>(
      specNo: string,
      approve: Effect.Effect<A, E, R>,
    ) => Effect.Effect<A, E, R | CurrentUser>;
  }
>()("rl-one/asks/StaffAskRepo") {
  static readonly layer = Layer.effect(
    StaffAskRepo,
    Effect.gen(function* () {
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
        `.pipe(Effect.flatMap(decodeAsks), Effect.orDie);
        return ask ?? null;
      });

      const recordOf = (kind: StaffAskKind, key: string) => {
        switch (kind) {
          case "approveItem":
            return sql`
              SELECT 'Item ' || s.spec_no || ' · ' || c.name AS label, '/specs/' || s.spec_no AS path,
                     (NOT s.archived AND v.status IN ('pending', 'unapproved')) AS waits
              FROM specs s
              JOIN spec_versions v ON v.spec_id = s.id AND v.version_no = s.latest_version
              JOIN customers c ON c.code = s.customer_code
              WHERE s.spec_no::text = ${key}`;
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

      const ask = Effect.fn("StaffAskRepo.ask")(function* (input: AskStaffInput) {
        const user = yield* CurrentUser;
        const rules = STAFF_ASKS[input.kind];
        const note = (input.note ?? "").trim();
        if (rules.noteNeeded && note === "") {
          return yield* new ValidationFailed({ message: "Say what you need changed" });
        }
        const [record] = yield* recordOf(input.kind, input.recordKey).pipe(
          Effect.flatMap(decodeRecords),
          Effect.orDie,
        );
        if (record === undefined) {
          return yield* new NotFound({
            entity: COMMENT_KIND_LABELS[rules.record],
            key: input.recordKey,
          });
        }
        if (!record.waits) {
          return yield* new InvalidState({
            entity: COMMENT_KIND_LABELS[rules.record],
            key: input.recordKey,
            message: NOTHING_TO_DO[input.kind],
          });
        }
        const people = (yield* staffWhere(sql, sql.literal(activeWith(rules.permission)))).filter(
          (person) => person.id !== user.id && canOpen(rules.record, person),
        );
        if (people.length === 0) {
          return yield* new ValidationFailed({
            message: "Nobody else who can do this uses RL One yet: ask an admin",
          });
        }
        const name = user.name || user.email;
        const told = people.map((p) => p.name || p.email).sort((a, b) => a.localeCompare(b));
        // Two people asking at once: the second finds the first one's.
        const [made] = yield* sql`
            INSERT INTO staff_asks AS a
              (kind, record_kind, record_key, label, path, note, asked_by, asked_name, told)
            VALUES (${input.kind}, ${rules.record}, ${input.recordKey}, ${record.label},
                    ${record.path}, ${note}, ${user.id}, ${name},
                    ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(told)}::text::jsonb)))
            ON CONFLICT (kind, record_key) WHERE closed_at IS NULL DO NOTHING
            RETURNING ${columns}
          `.pipe(Effect.flatMap(decodeAsks), Effect.orDie);
        if (made === undefined) {
          const already = yield* waiting(input.kind, input.recordKey);
          if (already !== null) return already;
          return yield* new InvalidState({
            entity: COMMENT_KIND_LABELS[rules.record],
            key: input.recordKey,
            message: "Somebody just dealt with this: reload to see it",
          });
        }
        yield* notifications.notify(
          people.map((person) => ({
            userId: person.id,
            kind: "approval",
            actorId: user.id,
            actorName: name,
            recordKind: rules.record,
            recordKey: input.recordKey,
            recordLabel: record.label,
            path: record.path,
            commentId: null,
            excerpt: excerptOf(`${name} asked you to ${rules.wants}${note ? `: ${note}` : ""}`),
          })),
        );
        return made;
      });

      const mine = Effect.gen(function* () {
        const user = yield* CurrentUser;
        const kinds = STAFF_ASK_KINDS.filter((kind) => user.can(STAFF_ASKS[kind].permission));
        if (kinds.length === 0) return [];
        return yield* sql`
          SELECT ${columns} FROM staff_asks a
          WHERE a.closed_at IS NULL AND a.kind IN ${sql.in(kinds)}
          ORDER BY a.asked_at, a.id
        `.pipe(Effect.flatMap(decodeAsks), Effect.orDie);
      }).pipe(Effect.withSpan("StaffAskRepo.mine"));

      const byId = Effect.fn("StaffAskRepo.byId")(function* (id: number) {
        const rows = yield* sql<{ readonly askerId: string | null }>`
          SELECT ${columns}, a.asked_by AS "askerId" FROM staff_asks a
          WHERE a.id = ${id} AND a.closed_at IS NULL
        `.pipe(Effect.orDie);
        const [ask] = yield* decodeAsks(rows).pipe(Effect.orDie);
        if (ask === undefined) return yield* new NotFound({ entity: "request", key: String(id) });
        return { ask, askerId: rows[0]?.askerId ?? null };
      });

      const close = Effect.fn("StaffAskRepo.close")(function* (id: number) {
        const user = yield* CurrentUser;
        yield* sql`
          UPDATE staff_asks SET closed_at = now(), closed_by = ${user.id}
          WHERE id = ${id} AND closed_at IS NULL
        `.pipe(Effect.orDie);
      });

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
            yield* notifications.notify(
              people
                .filter((person) => canOpen("spec", person))
                .map((person) => ({
                  userId: person.id,
                  kind: "approval",
                  actorId: user.id,
                  actorName: user.name || user.email,
                  recordKind: "spec",
                  recordKey: specNo,
                  recordLabel: asked.label,
                  path: `/specs/${specNo}`,
                  commentId: null,
                  excerpt: excerptOf(
                    `Approved by ${user.name || user.email}: it can be ordered now`,
                  ),
                })),
            );
          }
          return done;
        });

      return { ask, waiting, mine, byId, close, approving };
    }),
  ).pipe(Layer.provide(NotificationRepo.layer));
}
