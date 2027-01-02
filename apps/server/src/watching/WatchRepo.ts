import {
  COMMENT_KIND_PERMISSIONS,
  COMMENT_KINDS,
  type CommentKind,
  RecordWatch,
  RecordWatcher,
  type StaffUser,
  Stars,
  WATCHED_RECORDS_LIMIT,
  WatchedRecord,
  WatchedRecords,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import {
  canOpen,
  decodeStaff,
  type StaffRow,
  staffRows,
  staffWhere,
} from "../notifications/recipients.ts";
import { NotificationSettingsRepo } from "../notifications/SettingsRepo.ts";
import { findRecords, type RecordRef, recordKey } from "../shared/recordNames.ts";
import { notFound } from "../shared/refusals.ts";
import { rowsOf } from "../shared/rows.ts";

const decodeWatching = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ watching: Schema.Boolean })),
);
const readWatchers = rowsOf({ key: Schema.String, userId: Schema.String });
const readKeys = rowsOf({ kind: Schema.String, key: Schema.String });

const readOrders = rowsOf({ orderNo: Schema.Int });

/** Who watches which record (docs/notifications.md, "Watching"). */
export class WatchRepo extends Context.Service<WatchRepo>()("rl-one/watching/WatchRepo", {
  make: Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const settings = yield* NotificationSettingsRepo;

    /** `watchers` of several records of a kind, by key; those nobody watches are left out. */
    const watchersOf = Effect.fn("WatchRepo.watchersOf")(function* (
      kind: CommentKind,
      keys: ReadonlyArray<string>,
    ) {
      const watchers = new Map<string, ReadonlyArray<StaffRow>>();
      if (keys.length === 0) return watchers;
      const rows = yield* sql`
          SELECT record_key AS key, user_id AS "userId" FROM record_watches
          WHERE record_kind = ${kind} AND record_key IN ${sql.in(keys)} AND watching
        `.pipe(readWatchers);
      if (rows.length === 0) return watchers;
      const staff = yield* staffWhere(
        sql,
        sql`u.id IN ${sql.in([...new Set(rows.map((row) => row.userId))])}`,
      );
      const mayOpen = new Map(
        staff.filter((person) => canOpen(kind, person)).map((person) => [person.id, person]),
      );
      for (const { key, userId } of rows) {
        const person = mayOpen.get(userId);
        if (person) watchers.set(key, [...(watchers.get(key) ?? []), person]);
      }
      return watchers;
    });

    /** Everyone watching a record who can still open it. */
    const watchers = (kind: CommentKind, key: string) =>
      watchersOf(kind, [key]).pipe(Effect.map((found) => found.get(key) ?? []));

    /** The sales order job `key` is made for, if `user` watches that and may open it. */
    const watchedOrderOf = Effect.fn("WatchRepo.watchedOrderOf")(function* (
      user: StaffUser,
      key: string,
    ) {
      if (key === "" || !user.can(COMMENT_KIND_PERMISSIONS.salesOrder)) return null;
      const [row] = yield* sql`
          SELECT j.order_no AS "orderNo"
          FROM (SELECT job_order_no(job_line_id(w.sales_order_line_id, w.split_from_wo_no), w.kit_wo_no) AS order_no
                FROM works_orders w WHERE w.wo_no = ${Number(key)}) j
          JOIN record_watches rw ON rw.record_kind = 'salesOrder'
            AND rw.record_key = j.order_no::text AND rw.user_id = ${user.id} AND rw.watching
        `.pipe(readOrders);
      return row?.orderNo ?? null;
    });

    const get = Effect.fn("WatchRepo.get")(function* (
      user: StaffUser,
      kind: CommentKind,
      rawKey: string,
    ) {
      const key = recordKey(kind, rawKey) ?? "";
      // One statement: every record page reads this. `me` is always one row, so whether they
      // watch it comes back when nobody else does (one row, its staff columns null), and
      // holds even for someone `staffRows` or `canOpen` leaves out.
      const rows = yield* sql`
          SELECT me.watching, s.id, s.email, s.name, s.roles
          FROM (SELECT EXISTS (SELECT 1 FROM record_watches
                               WHERE user_id = ${user.id} AND record_kind = ${kind}
                                 AND record_key = ${key} AND watching) AS watching) me
          LEFT JOIN (${staffRows(
            sql,
            sql`u.id IN (SELECT user_id FROM record_watches
                         WHERE record_kind = ${kind} AND record_key = ${key} AND watching)`,
          )}) s ON true
        `.pipe(Effect.orDie);
      const [mine] = yield* decodeWatching(rows).pipe(Effect.orDie);
      const staff = yield* decodeStaff(rows.filter((row) => row.id !== null)).pipe(Effect.orDie);
      const throughOrderNo = kind === "job" ? yield* watchedOrderOf(user, key) : null;
      const others = staff.filter((person) => person.id !== user.id && canOpen(kind, person));
      return new RecordWatch({
        watching: mine?.watching ?? false,
        throughOrderNo,
        others: others
          .map((person) => new RecordWatcher({ email: person.email, name: person.name }))
          .sort((a, b) => (a.name || a.email).localeCompare(b.name || b.email)),
      });
    });

    const set = Effect.fn("WatchRepo.set")(function* (
      user: StaffUser,
      input: { readonly kind: CommentKind; readonly key: string; readonly watching: boolean },
    ) {
      const key = recordKey(input.kind, input.key) ?? "";
      if (!(yield* findRecords(sql, input.kind, [key])).has(key)) {
        return yield* notFound(input.kind, input.key);
      }
      yield* sql`
          INSERT INTO record_watches (user_id, record_kind, record_key, watching)
          VALUES (${user.id}, ${input.kind}, ${key}, ${input.watching})
          ON CONFLICT (user_id, record_kind, record_key) DO UPDATE
          SET watching = EXCLUDED.watching, updated_at = now()
          WHERE record_watches.watching <> EXCLUDED.watching
        `.pipe(Effect.orDie);
      return yield* get(user, input.kind, key);
    });

    /** The sales orders and jobs `user` watches and may open. */
    const stars = Effect.fn("WatchRepo.stars")(function* (user: StaffUser) {
      const rows = yield* sql`
          SELECT record_kind AS kind, record_key AS key FROM record_watches
          WHERE user_id = ${user.id} AND watching AND record_kind IN ('salesOrder', 'job')
          ORDER BY record_key::int
        `.pipe(readKeys);
      const numbers = (kind: "salesOrder" | "job") =>
        user.can(COMMENT_KIND_PERMISSIONS[kind])
          ? rows.filter((row) => row.kind === kind).map((row) => Number(row.key))
          : [];
      return new Stars({ orderNos: numbers("salesOrder"), jobNos: numbers("job") });
    });

    /** What `user` watches and may open, the latest first. */
    const list = Effect.fn("WatchRepo.list")(function* (user: StaffUser) {
      const kinds = COMMENT_KINDS.filter((kind) => user.can(COMMENT_KIND_PERMISSIONS[kind]));
      if (kinds.length === 0) return new WatchedRecords({ records: [], total: 0 });
      const rows = yield* sql`
          SELECT record_kind AS kind, record_key AS key FROM record_watches
          WHERE user_id = ${user.id} AND watching AND record_kind IN ${sql.in(kinds)}
          ORDER BY updated_at DESC, record_kind, record_key
        `.pipe(readKeys);
      const shown = rows.slice(0, WATCHED_RECORDS_LIMIT);
      const found = new Map<string, ReadonlyMap<string, RecordRef>>();
      for (const kind of kinds) {
        const keys = shown.filter((row) => row.kind === kind).map((row) => row.key);
        if (keys.length > 0) found.set(kind, yield* findRecords(sql, kind, keys));
      }
      return new WatchedRecords({
        records: shown.flatMap((row) => {
          const record = found.get(row.kind)?.get(row.key);
          return record === undefined
            ? []
            : [
                new WatchedRecord({
                  kind: row.kind as CommentKind,
                  key: record.key,
                  label: record.label,
                  path: record.path,
                }),
              ];
        }),
        total: rows.length,
      });
    });

    /**
     * Watches a record for someone who just commented on it, if their settings say to and they
     * never stopped watching it.
     */
    const commented = Effect.fn("WatchRepo.commented")(function* (
      userId: string,
      kind: CommentKind,
      key: string,
    ) {
      if (!(yield* settings.get(userId)).autoWatchComment) return;
      // A row already there says they watch it, or that they stopped: both stand.
      yield* sql`
          INSERT INTO record_watches (user_id, record_kind, record_key, watching)
          VALUES (${userId}, ${kind}, ${key}, true)
          ON CONFLICT DO NOTHING
        `.pipe(Effect.orDie);
    });

    return { watchers, watchersOf, get, set, stars, list, commented };
  }),
}) {
  static readonly layer = Layer.effect(WatchRepo, WatchRepo.make).pipe(
    Layer.provide(NotificationSettingsRepo.layer),
  );
}
