import { COMMENT_KINDS, CommentKind, type StaffUser } from "@rl-one/domain";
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
import { findRecords, RECORD_PAGES, type RecordRef } from "../shared/recordNames.ts";
import { WatchRepo } from "./WatchRepo.ts";

/**
 * The key changes a record's watchers are told about, in words. The database notes them
 * (`note_record_change`, migration `20270114600000`), so every way a status changes counts: an
 * order completed by its last despatch, a job by its last booking. docs/notifications.md lists
 * them; a supplier has none.
 */
const RECORD_CHANGES: { readonly [Kind in CommentKind]: Readonly<Record<string, string>> } = {
  quote: {
    sent: "Sent to the customer",
    submitted: "Submitted for approval",
    approved: "Approved",
    changes: "Sent back for changes",
    rejected: "Rejected",
    won: "Won",
    lost: "Lost",
    reopened: "Put back to draft",
  },
  salesOrder: {
    acknowledged: "Confirmed: acknowledgement sent to the customer",
    complete: "Complete: nothing left to despatch",
    cancelled: "Cancelled",
    reopened: "Reopened",
  },
  job: {
    started: "Started",
    complete: "Completed",
    cancelled: "Cancelled",
    reopened: "Reopened",
  },
  spec: { approved: "Approved", dead: "Marked dead" },
  purchaseOrder: { complete: "Completed", cancelled: "Cancelled", reopened: "Reopened" },
  despatch: {
    delivered: "Delivered",
    short: "Delivered short",
    damaged: "Delivered damaged",
    refused: "Refused at the door",
    cancelled: "Cancelled",
  },
  invoice: { issued: "Issued", void: "Voided" },
  trip: { dispatched: "On the road", done: "Done" },
  customer: { on_stop: "Put on stop", off_stop: "Taken off stop" },
  supplier: {},
};

/** Which record leads a notification about several, most telling first. */
const LEADS: ReadonlyArray<CommentKind> = [
  "quote",
  "salesOrder",
  "spec",
  "job",
  "despatch",
  "trip",
  "purchaseOrder",
  "invoice",
  "customer",
  "supplier",
];

/** The most records a notification names. */
const NAMED = 4;

interface Change {
  readonly kind: CommentKind;
  readonly record: RecordRef;
  /** "Won", "Cancelled". */
  readonly what: string;
}

const decodeNoted = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ noted: Schema.NullOr(Schema.String) })),
);
const decodeChange = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Tuple([CommentKind, Schema.String, Schema.String])),
);
const decodeUsers = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ userId: Schema.String })),
);

/** "Quote 1001, Quote 1002 and 6 more". */
const named = (changes: ReadonlyArray<Change>) => {
  const names = changes
    .slice(0, NAMED)
    .map((c) => `${RECORD_PAGES[c.kind].word} ${c.record.key}`)
    .join(", ");
  return changes.length > NAMED ? `${names} and ${changes.length - NAMED} more` : names;
};

/**
 * One notification for everything one call changed among the records someone watches: the
 * record itself when there is one, else the one that leads with the rest named after it
 * ("Cancelled. Also Job 12: Cancelled"), or how many of them there are ("8 quotes").
 */
const describeChanges = (
  changes: ReadonlyArray<Change>,
): Pick<NewNotification, "recordKind" | "recordKey" | "recordLabel" | "path" | "excerpt"> => {
  const sorted = [...changes].sort((a, b) => LEADS.indexOf(a.kind) - LEADS.indexOf(b.kind));
  const first = sorted[0]!;
  const leading = sorted.filter((c) => c.kind === first.kind);
  const byWhat = (list: ReadonlyArray<Change>) =>
    [...new Set(list.map((c) => c.what))]
      .map((what) => `${named(list.filter((c) => c.what === what))}: ${what}`)
      .join("; ");
  if (leading.length > 1) {
    const { plural, path } = RECORD_PAGES[first.kind];
    return {
      recordKind: first.kind,
      recordKey: first.record.key,
      recordLabel: `${leading.length} ${plural}`,
      path,
      excerpt: excerptOf(byWhat(sorted)),
    };
  }
  const rest = sorted.slice(1);
  return {
    recordKind: first.kind,
    recordKey: first.record.key,
    recordLabel: first.record.label,
    path: first.record.path,
    excerpt: excerptOf(rest.length === 0 ? first.what : `${first.what}. Also ${byWhat(rest)}`),
  };
};

/**
 * Tells people about key changes to the records they watch (docs/notifications.md). The
 * database notes the changes as they are written; `Authentication.ts` calls `send` at the end
 * of every call that writes, inside its transaction, so one call is one notification each.
 */
export class ChangeNotices extends Context.Service<
  ChangeNotices,
  {
    /**
     * Tells the watchers, other than `user`, of what this transaction changed. Never fails: a
     * problem is logged, and the change is saved without telling anyone.
     */
    readonly send: (user: StaffUser) => Effect.Effect<void>;
  }
>()("rl-one/watching/ChangeNotices") {
  static readonly layer = Layer.effect(
    ChangeNotices,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const notifications = yield* NotificationRepo;
      const watches = yield* WatchRepo;

      const tell = Effect.fn("ChangeNotices.tell")(function* (user: StaffUser, noted: string) {
        const lines = yield* Effect.forEach(
          noted.split("\n").filter((line) => line !== ""),
          (line) => decodeChange(line),
        );
        // A record changed twice in one go (a job started and completed by one booking) is told
        // as it ended up.
        const last = new Map(
          lines.map(([kind, key, code]) => [`${kind}:${key}`, { kind, key, code }]),
        );
        const byUser = new Map<string, Array<Change>>();
        for (const kind of COMMENT_KINDS) {
          const mine = [...last.values()].filter((c) => c.kind === kind);
          const keys = mine.map((c) => c.key);
          const records = yield* findRecords(sql, kind, keys);
          const watchers = yield* watches.watchersOf(kind, keys);
          for (const { key, code } of mine) {
            const record = records.get(key);
            const what = RECORD_CHANGES[kind][code];
            if (record === undefined || what === undefined) continue;
            for (const person of watchers.get(key) ?? []) {
              if (person.id === user.id) continue;
              byUser.set(person.id, [...(byUser.get(person.id) ?? []), { kind, record, what }]);
            }
          }
        }
        const out: Array<NewNotification> = [];
        for (const [userId, changes] of byUser) {
          const notice = describeChanges(changes);
          // Sending a quote someone else wrote gives them its follow-up, which tells them
          // already. Everything one transaction writes has its time.
          const told = yield* sql`
            SELECT user_id AS "userId" FROM notifications
            WHERE user_id = ${userId} AND record_kind = ${notice.recordKind}
              AND record_key = ${notice.recordKey} AND created_at = now()
          `.pipe(Effect.flatMap(decodeUsers));
          if (told.length > 0) continue;
          out.push({
            ...notice,
            userId,
            kind: "change",
            actorId: user.id,
            actorName: user.name || user.email,
            commentId: null,
          });
        }
        yield* notifications.notify(out);
      });

      const send = Effect.fn("ChangeNotices.send")(function* (user: StaffUser) {
        const [row] = yield* sql`
          SELECT current_setting('rlone.record_changes', true) AS noted
        `.pipe(Effect.flatMap(decodeNoted), Effect.orDie);
        if (!row?.noted) return;
        // In a savepoint, so a problem here leaves the save itself standing.
        yield* tell(user, row.noted).pipe(
          sql.withTransaction,
          Effect.catchCause((cause) => Effect.logError("Watchers not told of a change", cause)),
        );
      });

      return { send };
    }),
  ).pipe(Layer.provide([NotificationRepo.layer, WatchRepo.layer]));
}
