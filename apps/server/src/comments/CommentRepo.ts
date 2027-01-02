import {
  type AddCommentInput,
  COMMENT_KIND_PERMISSIONS,
  Comment,
  type CommentKind,
  CommentPosted,
  type CountCommentsInput,
  type EditCommentInput,
  Forbidden,
  type StaffUser,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import { designerIds, requesterId } from "../design-requests/DesignRequestNotices.ts";
import {
  actorOf,
  excerptOf,
  type NewNotification,
  NotificationRepo,
} from "../notifications/NotificationRepo.ts";
import { canOpen, type StaffRow, staffWhere } from "../notifications/recipients.ts";
import { findRecords, type RecordRef, recordKey } from "../shared/recordNames.ts";
import { needs, notFound } from "../shared/refusals.ts";
import { rowsOf } from "../shared/rows.ts";
import { oneOr } from "../shared/sqlParts.ts";
import { WatchRepo } from "../watching/WatchRepo.ts";

const readComments = rowsOf({ ...Comment.fields, authorId: Schema.String });
const readIds = rowsOf({ id: Schema.String });
const readCounts = rowsOf({ key: Schema.String, count: Schema.Number });

const toComment = ({
  authorId: _,
  ...comment
}: Effect.Success<ReturnType<typeof readComments>>[number]) => new Comment(comment);

/**
 * Comments on records and who they notify (docs/notifications.md). A comment notifies the
 * staff it mentions, everyone who commented on the record or was mentioned there before, and
 * everyone watching the record: each person once, for the first of those that they are and have
 * turned on. Never its author, and never anyone who can't open the record or is disabled.
 */
export class CommentRepo extends Context.Service<CommentRepo>()("rl-one/comments/CommentRepo", {
  make: Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const notifications = yield* NotificationRepo;
    const watches = yield* WatchRepo;

    /** The record `key` names. */
    const getRecord = (kind: CommentKind, key: string) =>
      findRecords(sql, kind, [key]).pipe(
        Effect.map((found) => [...found.values()]),
        oneOr(notFound(kind, key)),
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
        `.pipe(readComments);

    const list = Effect.fn("CommentRepo.list")(function* (kind: CommentKind, rawKey: string) {
      const key = recordKey(kind, rawKey);
      if (key === null) return [];
      const rows = yield* selectComments(sql`c.record_kind = ${kind} AND c.record_key = ${key}`);
      return rows.map(toComment);
    });

    const counts = Effect.fn("CommentRepo.counts")(function* (input: CountCommentsInput) {
      const keys = [
        ...new Set(input.keys.map((k) => recordKey(input.kind, k)).filter((k) => k !== null)),
      ];
      if (keys.length === 0) return [];
      return yield* sql`
          SELECT record_key AS key, count(*)::int AS count FROM comments
          WHERE record_kind = ${input.kind} AND record_key IN ${sql.in(keys)}
          GROUP BY record_key
        `.pipe(readCounts);
    });

    /** Staff the emails name, at most once each. */
    const mentioned = (emails: ReadonlyArray<string>) => {
      const lower = [...new Set(emails.map((e) => e.trim().toLowerCase()))];
      return lower.length === 0
        ? Effect.succeed<ReadonlyArray<StaffRow>>([])
        : staffWhere(sql, sql`lower(u.email) IN ${sql.in(lower)}`);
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
      selectComments(sql`c.id = ${id}`).pipe(Effect.map(([row]) => toComment(row!)));

    /**
     * Notifies `mentions` of a mention, `others` of a reply and `watchers` (who can all open it)
     * of a comment on a record they watch, each person once, leaving out the author and anyone
     * who can't open the record. Returns the names of mentioned staff who can't open it.
     */
    const send = Effect.fnUntraced(function* (
      user: StaffUser,
      record: RecordRef,
      { id, kind, body }: Comment,
      mentions: ReadonlyArray<StaffRow>,
      others: ReadonlyArray<StaffRow> = [],
      watchers: ReadonlyArray<StaffRow> = [],
    ) {
      const out: Array<NewNotification> = [];
      const told = new Set([user.id]);
      const tell = (
        people: ReadonlyArray<StaffRow>,
        why: (person: StaffRow) => Pick<NewNotification, "kind" | "otherwise">,
      ) => {
        for (const person of people) {
          if (told.has(person.id)) continue;
          told.add(person.id);
          out.push({
            ...actorOf(user),
            ...why(person),
            userId: person.id,
            recordKind: kind,
            recordKey: record.key,
            recordLabel: record.label,
            path: `${record.path}#${record.anchor ?? ""}comment-${id}`,
            commentId: id,
            excerpt: excerptOf(body),
          });
        }
      };
      const opens = (person: StaffRow) => canOpen(kind, person);
      const watching = new Set(watchers.map((w) => w.id));
      tell(mentions.filter(opens), () => ({ kind: "mention" }));
      tell(others.filter(opens), ({ id }) =>
        watching.has(id) ? { kind: "reply", otherwise: "watched" } : { kind: "reply" },
      );
      tell(watchers, () => ({ kind: "watched" }));
      yield* notifications.notify(out);
      return mentions
        .filter((person) => person.id !== user.id && !opens(person))
        .map((person) => person.name || person.email);
    });

    const add = Effect.fn("CommentRepo.add")(function* (user: StaffUser, input: AddCommentInput) {
      const record = yield* getRecord(input.kind, input.key);
      if (input.again) {
        const [last] = yield* selectComments(sql`c.id = (
            SELECT max(id) FROM comments
            WHERE record_kind = ${input.kind} AND record_key = ${record.key}
              AND author_id = ${user.id} AND created_at > now() - interval '1 hour'
          )`);
        if (last?.body === input.body.trim()) {
          return new CommentPosted({ comment: toComment(last), notNotified: [] });
        }
      }
      // Everyone in the conversation so far: who commented, and who was mentioned. A design
      // request is one between whoever sent it and the designers from the start.
      const participants = yield* staffWhere(
        sql,
        sql`u.id IN (
          SELECT author_id FROM comments WHERE record_kind = ${input.kind} AND record_key = ${record.key}
          UNION
          SELECT m.user_id FROM comment_mentions m JOIN comments c ON c.id = m.comment_id
          WHERE c.record_kind = ${input.kind} AND c.record_key = ${record.key}
          ${
            input.kind === "designRequest"
              ? sql`UNION ${requesterId(sql, record.key)} UNION ${designerIds(sql)}`
              : sql``
          }
        )`,
      );
      const inserted = yield* sql`
          INSERT INTO comments (record_kind, record_key, author_id, body)
          VALUES (${input.kind}, ${record.key}, ${user.id}, ${input.body.trim()})
          RETURNING id::text AS id
        `.pipe(readIds);
      const id = Number(inserted[0]!.id);
      const people = yield* mentioned(input.mentions);
      yield* saveMentions(id, people);
      const comment = yield* loadComment(id);
      const watchers = yield* watches.watchers(input.kind, record.key);
      const notNotified = yield* send(user, record, comment, people, participants, watchers);
      yield* watches.commented(user.id, input.kind, record.key);
      return new CommentPosted({ comment, notNotified });
    });

    /** The comment `id`, if `user` wrote it. */
    const ownComment = Effect.fnUntraced(function* (user: StaffUser, id: number) {
      const row = yield* selectComments(sql`c.id = ${id}`).pipe(oneOr(notFound("comment", id)));
      yield* needs(COMMENT_KIND_PERMISSIONS[row.kind]);
      if (row.authorId !== user.id) return yield* new Forbidden({ permission: "comment.author" });
      return row;
    });

    const edit = Effect.fn("CommentRepo.edit")(function* (
      user: StaffUser,
      input: EditCommentInput,
    ) {
      const before = yield* ownComment(user, input.id);
      const record = yield* getRecord(before.kind, before.key);
      yield* sql`
          UPDATE comments SET body = ${input.body.trim()}, edited_at = now() WHERE id = ${input.id}
        `.pipe(Effect.orDie);
      const people = yield* mentioned(input.mentions);
      yield* saveMentions(input.id, people);
      const comment = yield* loadComment(input.id);
      // Only people the change newly mentions are told; the rest heard when it was posted.
      const already = new Set(before.mentions.map((m) => m.email.toLowerCase()));
      const added = people.filter((p) => !already.has(p.email.toLowerCase()));
      const notNotified = yield* send(user, record, comment, added);
      return new CommentPosted({ comment, notNotified });
    });

    const remove = Effect.fn("CommentRepo.remove")(function* (user: StaffUser, id: number) {
      yield* ownComment(user, id);
      yield* notifications.withdraw(id);
      yield* sql`DELETE FROM comments WHERE id = ${id}`.pipe(Effect.orDie);
    });

    return { list, counts, add, edit, remove };
  }),
}) {
  static readonly layer = Layer.effect(CommentRepo, CommentRepo.make).pipe(
    Layer.provide([NotificationRepo.layer, WatchRepo.layer]),
  );
}
