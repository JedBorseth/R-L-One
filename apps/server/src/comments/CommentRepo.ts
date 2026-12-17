import {
  type AddCommentInput,
  COMMENT_KIND_PERMISSIONS,
  Comment,
  type CommentCount,
  type CommentKind,
  CommentMention,
  CommentPosted,
  type CountCommentsInput,
  type EditCommentInput,
  Forbidden,
  NotFound,
  permissionsFor,
  ROLES,
  type Role,
  type StaffUser,
  tripLabel,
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

/** Kinds whose pages name them by a number. */
const NUMBERED: ReadonlySet<CommentKind> = new Set([
  "quote",
  "salesOrder",
  "job",
  "purchaseOrder",
  "despatch",
  "invoice",
  "trip",
]);

/** A record's key as comments keep it: a number without leading zeros, a code in capitals. */
export const commentKey = (kind: CommentKind, key: string): string | null => {
  const trimmed = key.trim();
  if (NUMBERED.has(kind)) return /^\d{1,9}$/.test(trimmed) ? String(Number(trimmed)) : null;
  return trimmed === "" ? null : trimmed.toUpperCase();
};

/** A record that takes comments, named for notifications. */
interface RecordRef {
  readonly key: string;
  /** "Quote 1234 · ZZ Boxes Ltd". */
  readonly label: string;
  /** Its page, from the site's root. */
  readonly path: string;
  /** What a link to one of its comments starts its `#` with, when its page shows several records. */
  readonly anchor?: string;
}

const LookupRow = Schema.Struct({ name: Schema.NullOr(Schema.String) });
const decodeLookup = Schema.decodeUnknownEffect(Schema.Array(LookupRow));

const CommentRow = Schema.Struct({
  id: Schema.Number,
  kind: Schema.String,
  key: Schema.String,
  authorId: Schema.String,
  authorEmail: Schema.String,
  authorName: Schema.String,
  body: Schema.String,
  createdAt: Schema.Date,
  editedAt: Schema.NullOr(Schema.Date),
  mentions: Schema.Array(Schema.Struct({ email: Schema.String, name: Schema.String })),
});
type CommentRow = typeof CommentRow.Type;
const decodeComments = Schema.decodeUnknownEffect(Schema.Array(CommentRow));

const StaffRow = Schema.Struct({
  id: Schema.String,
  email: Schema.String,
  name: Schema.String,
  roles: Schema.Array(Schema.String),
});
type StaffRow = typeof StaffRow.Type;
const decodeStaff = Schema.decodeUnknownEffect(Schema.Array(StaffRow));

const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.String })));
const decodeCounts = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ key: Schema.String, count: Schema.Number })),
);

const isRole = (role: string): role is Role => (ROLES as ReadonlyArray<string>).includes(role);

const toComment = (row: CommentRow) =>
  new Comment({
    id: row.id,
    kind: row.kind as CommentKind,
    key: row.key,
    authorEmail: row.authorEmail,
    authorName: row.authorName,
    body: row.body,
    mentions: row.mentions.map((m) => new CommentMention(m)),
    createdAt: row.createdAt,
    editedAt: row.editedAt,
  });

/**
 * Comments on records and who they notify (docs/notifications.md). A comment notifies the
 * staff it mentions, and everyone who commented on the record or was mentioned there before;
 * never its author, and never anyone who can't open the record or is disabled.
 */
export class CommentRepo extends Context.Service<
  CommentRepo,
  {
    readonly list: (kind: CommentKind, key: string) => Effect.Effect<ReadonlyArray<Comment>>;
    readonly counts: (input: CountCommentsInput) => Effect.Effect<ReadonlyArray<CommentCount>>;
    readonly add: (
      user: StaffUser,
      input: AddCommentInput,
    ) => Effect.Effect<CommentPosted, NotFound>;
    readonly edit: (
      user: StaffUser,
      input: EditCommentInput,
    ) => Effect.Effect<CommentPosted, NotFound | Forbidden>;
    readonly remove: (user: StaffUser, id: number) => Effect.Effect<void, NotFound | Forbidden>;
  }
>()("rl-one/comments/CommentRepo") {
  static readonly layer = Layer.effect(
    CommentRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const notifications = yield* NotificationRepo;

      const lookup = <E, R>(statement: Effect.Effect<ReadonlyArray<unknown>, E, R>) =>
        statement.pipe(
          Effect.flatMap(decodeLookup),
          Effect.map((rows) => rows[0]),
          Effect.orDie,
        );

      /** The record `key` names, or undefined when there is none. */
      const findRecord = (kind: CommentKind, rawKey: string) =>
        Effect.gen(function* () {
          const key = commentKey(kind, rawKey);
          if (key === null) return undefined;
          const n = NUMBERED.has(kind) ? Number(key) : 0;
          const named =
            (word: string, path: string) => (row: { name: string | null } | undefined) =>
              row === undefined
                ? undefined
                : ({
                    key,
                    label: row.name ? `${word} ${key} · ${row.name}` : `${word} ${key}`,
                    path,
                  } satisfies RecordRef);
          switch (kind) {
            case "customer":
              return named(
                "Customer",
                `/customers/${encodeURIComponent(key)}`,
              )(yield* lookup(sql`SELECT name FROM customers WHERE code = ${key}`));
            case "supplier":
              return named(
                "Supplier",
                `/suppliers/${encodeURIComponent(key)}`,
              )(yield* lookup(sql`SELECT name FROM suppliers WHERE code = ${key}`));
            case "spec":
              return named(
                "Item",
                `/specs/${encodeURIComponent(key)}`,
              )(
                yield* lookup(sql`
                  SELECT c.name FROM specs s LEFT JOIN customers c ON c.code = s.customer_code
                  WHERE s.item_no = ${key}`),
              );
            case "quote":
              return named(
                "Quote",
                `/quotes/${n}`,
              )(
                yield* lookup(sql`
                  SELECT c.name FROM quotes q LEFT JOIN customers c ON c.code = q.customer_code
                  WHERE q.quote_no = ${n}`),
              );
            case "salesOrder":
              return named(
                "Order",
                `/orders/${n}`,
              )(
                yield* lookup(sql`
                  SELECT c.name FROM sales_orders o JOIN customers c ON c.code = o.customer_code
                  WHERE o.order_no = ${n}`),
              );
            case "job":
              return named(
                "Job",
                `/production/${n}`,
              )(
                yield* lookup(sql`
                  SELECT c.name FROM works_orders w
                  LEFT JOIN sales_order_lines l ON l.id = w.sales_order_line_id
                  LEFT JOIN sales_orders o ON o.order_no = l.order_no
                  LEFT JOIN customers c ON c.code = o.customer_code
                  WHERE w.wo_no = ${n}`),
              );
            case "purchaseOrder":
              return named(
                "PO",
                `/purchasing/${n}`,
              )(
                yield* lookup(sql`
                  SELECT s.name FROM purchase_orders p JOIN suppliers s ON s.code = p.supplier_code
                  WHERE p.po_no = ${n}`),
              );
            case "despatch":
              return named(
                "BOL",
                `/despatches/${n}`,
              )(
                yield* lookup(sql`
                  SELECT c.name FROM despatch_notes d JOIN customers c ON c.code = d.customer_code
                  WHERE d.despatch_no = ${n}`),
              );
            case "invoice":
              return named(
                "Invoice",
                `/invoices/${n}`,
              )(
                yield* lookup(sql`
                  SELECT c.name FROM invoices i JOIN customers c ON c.code = i.customer_code
                  WHERE i.invoice_no = ${n}`),
              );
            case "trip": {
              const row = yield* lookup(
                sql`SELECT trip_date::text AS name FROM trips WHERE trip_no = ${n}`,
              );
              return row === undefined
                ? undefined
                : ({
                    key,
                    label: `Trip ${tripLabel(n)}${row.name ? ` · ${row.name}` : ""}`,
                    path: `/trips${row.name ? `?date=${row.name}` : ""}`,
                    anchor: `trip-${n}-`,
                  } satisfies RecordRef);
            }
          }
        });

      const getRecord = (kind: CommentKind, key: string) =>
        findRecord(kind, key).pipe(
          Effect.flatMap((record) =>
            record === undefined
              ? Effect.fail(new NotFound({ entity: kind, key }))
              : Effect.succeed(record),
          ),
        );

      const selectComments = (where: Statement.Fragment) =>
        sql`
          SELECT c.id::float8 AS id, c.record_kind AS kind, c.record_key AS key,
                 c.author_id AS "authorId", u.email AS "authorEmail", u.name AS "authorName",
                 c.body, c.created_at AS "createdAt", c.edited_at AS "editedAt",
                 coalesce((
                   SELECT json_agg(json_build_object('email', mu.email, 'name', mu.name)
                                   ORDER BY mu.name)
                   FROM comment_mentions m JOIN auth_user mu ON mu.id = m.user_id
                   WHERE m.comment_id = c.id
                 ), '[]'::json) AS mentions
          FROM comments c JOIN auth_user u ON u.id = c.author_id
          WHERE ${where}
          ORDER BY c.id
        `.pipe(Effect.flatMap(decodeComments), Effect.orDie);

      const list = Effect.fn("CommentRepo.list")(function* (kind: CommentKind, rawKey: string) {
        const key = commentKey(kind, rawKey);
        if (key === null) return [];
        const rows = yield* selectComments(sql`c.record_kind = ${kind} AND c.record_key = ${key}`);
        return rows.map(toComment);
      });

      const counts = Effect.fn("CommentRepo.counts")(function* (input: CountCommentsInput) {
        const keys = [
          ...new Set(input.keys.map((k) => commentKey(input.kind, k)).filter((k) => k !== null)),
        ];
        if (keys.length === 0) return [];
        return yield* sql`
          SELECT record_key AS key, count(*)::int AS count FROM comments
          WHERE record_kind = ${input.kind} AND record_key IN ${sql.in(keys)}
          GROUP BY record_key
        `.pipe(Effect.flatMap(decodeCounts), Effect.orDie);
      });

      /** Active staff among `where`, with their roles. */
      const staffWhere = (where: Statement.Fragment) =>
        sql`
          SELECT u.id, u.email, u.name,
                 coalesce(array_agg(r.role) FILTER (WHERE r.role IS NOT NULL), '{}') AS roles
          FROM auth_user u
          LEFT JOIN staff_roles r ON r.user_id = u.id
          WHERE ${where}
            AND NOT EXISTS (SELECT 1 FROM staff_disabled d WHERE d.user_id = u.id)
          GROUP BY u.id, u.email, u.name
        `.pipe(Effect.flatMap(decodeStaff), Effect.orDie);

      const canOpen = (kind: CommentKind, staff: StaffRow) =>
        permissionsFor(staff.roles.filter(isRole)).includes(COMMENT_KIND_PERMISSIONS[kind]);

      /** Staff the emails name, at most once each. */
      const mentioned = (emails: ReadonlyArray<string>) => {
        const lower = [...new Set(emails.map((e) => e.trim().toLowerCase()))];
        return lower.length === 0
          ? Effect.succeed<ReadonlyArray<StaffRow>>([])
          : staffWhere(sql`lower(u.email) IN ${sql.in(lower)}`);
      };

      const saveMentions = (commentId: number, staff: ReadonlyArray<StaffRow>) =>
        Effect.gen(function* () {
          yield* sql`DELETE FROM comment_mentions WHERE comment_id = ${commentId}`;
          for (const person of staff) {
            yield* sql`
              INSERT INTO comment_mentions (comment_id, user_id) VALUES (${commentId}, ${person.id})
              ON CONFLICT DO NOTHING
            `;
          }
        }).pipe(Effect.orDie);

      const loadComment = (id: number) =>
        selectComments(sql`c.id = ${id}`).pipe(Effect.map((rows) => rows[0]));

      /**
       * Notifies `mentions` of a mention and `others` of a reply, leaving out the author,
       * anyone notified as mentioned, and anyone who can't open the record. Returns the names
       * of mentioned staff who can't open it.
       */
      const send = (
        user: StaffUser,
        record: RecordRef,
        kind: CommentKind,
        comment: Comment,
        mentions: ReadonlyArray<StaffRow>,
        others: ReadonlyArray<StaffRow>,
      ) =>
        Effect.gen(function* () {
          const notNotified: Array<string> = [];
          const out: Array<NewNotification> = [];
          const told = new Set<string>([user.id]);
          const base = {
            actorId: user.id,
            actorName: user.name || user.email,
            recordKind: kind,
            recordKey: record.key,
            recordLabel: record.label,
            path: `${record.path}#${record.anchor ?? ""}comment-${comment.id}`,
            commentId: comment.id,
            excerpt: excerptOf(comment.body),
          };
          for (const person of mentions) {
            if (told.has(person.id)) continue;
            told.add(person.id);
            if (!canOpen(kind, person)) {
              notNotified.push(person.name || person.email);
              continue;
            }
            out.push({ ...base, userId: person.id, kind: "mention" });
          }
          for (const person of others) {
            if (told.has(person.id) || !canOpen(kind, person)) continue;
            told.add(person.id);
            out.push({ ...base, userId: person.id, kind: "reply" });
          }
          yield* notifications.notify(out);
          return notNotified;
        });

      const add = Effect.fn("CommentRepo.add")(function* (user: StaffUser, input: AddCommentInput) {
        const record = yield* getRecord(input.kind, input.key);
        // Everyone in the conversation so far: who commented, and who was mentioned.
        const participants = yield* staffWhere(sql`u.id IN (
          SELECT author_id FROM comments WHERE record_kind = ${input.kind} AND record_key = ${record.key}
          UNION
          SELECT m.user_id FROM comment_mentions m JOIN comments c ON c.id = m.comment_id
          WHERE c.record_kind = ${input.kind} AND c.record_key = ${record.key}
        )`);
        const inserted = yield* sql`
          INSERT INTO comments (record_kind, record_key, author_id, body)
          VALUES (${input.kind}, ${record.key}, ${user.id}, ${input.body.trim()})
          RETURNING id::text AS id
        `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
        const id = Number(inserted[0]!.id);
        const people = yield* mentioned(input.mentions);
        yield* saveMentions(id, people);
        const comment = toComment((yield* loadComment(id))!);
        const notNotified = yield* send(user, record, input.kind, comment, people, participants);
        return new CommentPosted({ comment, notNotified });
      });

      /** The comment `id`, if `user` wrote it. */
      const ownComment = (user: StaffUser, id: number) =>
        Effect.gen(function* () {
          const row = yield* loadComment(id);
          if (row === undefined) return yield* new NotFound({ entity: "comment", key: String(id) });
          if (!user.can(COMMENT_KIND_PERMISSIONS[row.kind as CommentKind])) {
            return yield* new Forbidden({
              permission: COMMENT_KIND_PERMISSIONS[row.kind as CommentKind],
            });
          }
          if (row.authorId !== user.id) {
            return yield* new Forbidden({ permission: "comment.author" });
          }
          return row;
        });

      const edit = Effect.fn("CommentRepo.edit")(function* (
        user: StaffUser,
        input: EditCommentInput,
      ) {
        const before = yield* ownComment(user, input.id);
        const kind = before.kind as CommentKind;
        const record = yield* getRecord(kind, before.key);
        yield* sql`
          UPDATE comments SET body = ${input.body.trim()}, edited_at = now() WHERE id = ${input.id}
        `.pipe(Effect.orDie);
        const people = yield* mentioned(input.mentions);
        yield* saveMentions(input.id, people);
        const comment = toComment((yield* loadComment(input.id))!);
        // Only people the change newly mentions are told; the rest heard when it was posted.
        const already = new Set(before.mentions.map((m) => m.email.toLowerCase()));
        const added = people.filter((p) => !already.has(p.email.toLowerCase()));
        const notNotified = yield* send(user, record, kind, comment, added, []);
        return new CommentPosted({ comment, notNotified });
      });

      const remove = Effect.fn("CommentRepo.remove")(function* (user: StaffUser, id: number) {
        yield* ownComment(user, id);
        yield* notifications.withdraw(id);
        yield* sql`DELETE FROM comments WHERE id = ${id}`.pipe(Effect.orDie);
      });

      return { list, counts, add, edit, remove };
    }),
  ).pipe(Layer.provide(NotificationRepo.layer));
}
