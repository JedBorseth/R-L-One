import { COMMENT_KINDS, CommentKind, type StaffUser } from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import {
  actorOf,
  excerptOf,
  type NewNotification,
  NotificationRepo,
} from "../notifications/NotificationRepo.ts";
import { canOpen, openersAmong, type StaffRow } from "../notifications/recipients.ts";
import { groupBy } from "../shared/groupBy.ts";
import { findRecords, RECORD_PAGES, type RecordRef } from "../shared/recordNames.ts";
import { rowsOf } from "../shared/rows.ts";
import { changedJobNotices, newJobNotices } from "./newJobs.ts";
import { WatchRepo } from "./WatchRepo.ts";

/**
 * The key changes a record's watchers are told about, in words. The database notes them
 * (`note_record_change`, migration `20270114600000`), so every way a status changes counts: an
 * order completed by its last despatch, a job by its last booking. docs/notifications.md lists
 * them; the kinds with none here tell their watchers of comments only.
 */
const RECORD_CHANGES: {
  readonly [Kind in CommentKind]?: Readonly<Record<string, string>>;
} = {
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
    complete: "Complete: nothing left to ship",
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
  purchaseOrder: {
    received: "Goods received",
    all_received: "Goods received. Completed",
    received_direct: "Delivered to the customer by the supplier",
    all_direct: "Delivered to the customer by the supplier. Completed",
    receipt_cancelled: "Goods receipt cancelled",
    complete: "Completed",
    cancelled: "Cancelled",
    reopened: "Reopened",
  },
  despatch: {
    delivered: "Delivered",
    short: "Delivered short",
    damaged: "Delivered damaged",
    refused: "Refused at the door",
    not_delivered: "Came back: not delivered",
    cancelled: "Cancelled",
  },
  invoice: { issued: "Issued", void: "Voided" },
  trip: { dispatched: "On the road", done: "Done" },
  customer: { on_stop: "Put on stop", off_stop: "Taken off stop" },
  // A design request's own notices say when it moves (DesignRequestNotices).
};

/**
 * What happens in the plant to an order someone watches, told of the order itself: one of its
 * jobs or BOLs changed (`note_order_change`, migration `20270116400000`), or goods bought for it
 * arrived (`note_goods_received`). An item's sample made reads the same way (`sample_made_noted`).
 * `#` is the number of the job, BOL or PO.
 */
const ORDER_CHANGES: Readonly<Record<string, readonly [by: CommentKind, said: string]>> = {
  job_started: ["job", "Job # started"],
  job_complete: ["job", "Job # completed"],
  shipped: ["despatch", "Shipped on BOL #"],
  delivered: ["despatch", "Delivered: BOL #"],
  short: ["despatch", "Delivered short: BOL #"],
  damaged: ["despatch", "Delivered damaged: BOL #"],
  refused: ["despatch", "Refused at the door: BOL #"],
  not_delivered: ["despatch", "Came back, not delivered: BOL #"],
  despatch_cancelled: ["despatch", "BOL # cancelled: it did not ship"],
  goods_received: ["purchaseOrder", "Goods arrived on PO #"],
  goods_direct: ["purchaseOrder", "The supplier delivered PO # to the customer"],
  goods_late: ["purchaseOrder", "Goods on PO # are now expected after the order is due"],
  receipt_cancelled: ["purchaseOrder", "Goods receipt cancelled on PO #"],
  sample_made: ["spec", "Sample made on job #"],
};

/** A receipt that finishes its PO: one change instead of the two noted. */
const COMPLETED_BY: Readonly<Record<string, string>> = {
  received: "all_received",
  received_direct: "all_direct",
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
  "supplierInvoice",
  "goodsReceipt",
  "supplierReturn",
  "customerReturn",
  "crmTask",
];

/** The most records a notification names. */
const NAMED = 4;

interface Change {
  readonly kind: CommentKind;
  readonly record: RecordRef;
  /** "Won", "Cancelled", "Job 1001 started". */
  readonly what: string;
  /** An order's change that is about one of its jobs or BOLs: "job:1001". */
  readonly about: string | undefined;
}

const readNoted = rowsOf({
  noted: Schema.NullOr(Schema.String),
  jobs: Schema.NullOr(Schema.String),
  changedJobs: Schema.NullOr(Schema.String),
});
/** The record, what changed, and for an order in the plant, the job or BOL it is about. */
const decodeChange = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Tuple([
      CommentKind,
      Schema.String,
      Schema.String,
      Schema.optionalKey(CommentKind),
      Schema.optionalKey(Schema.String),
    ]),
  ),
);
const readRequesters = rowsOf({ job: Schema.String, userId: Schema.String });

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
 * ("Cancelled. Also Job 12: Cancelled"), or how many of them there are ("8 quotes"). An order
 * says all that happened to it ("Shipped on BOL 34. Complete: nothing left to despatch").
 */
const describeChanges = (
  changes: ReadonlyArray<Change>,
): Pick<NewNotification, "recordKind" | "recordKey" | "recordLabel" | "path" | "excerpt"> => {
  const sorted = changes.toSorted((a, b) => LEADS.indexOf(a.kind) - LEADS.indexOf(b.kind));
  const { kind, record } = sorted[0]!;
  const own = sorted.filter((c) => c.kind === kind);
  const rest = sorted.filter((c) => c.kind !== kind);
  const leading = new Set(own.map((c) => c.record.key)).size;
  const byWhat = (list: ReadonlyArray<Change>) =>
    [...groupBy(list, (c) => c.what)]
      .map(([what, several]) => `${named(several)}: ${what}`)
      .join("; ");
  if (leading > 1) {
    const { plural, path } = RECORD_PAGES[kind];
    return {
      recordKind: kind,
      recordKey: record.key,
      recordLabel: `${leading} ${plural}`,
      path,
      excerpt: excerptOf(byWhat(sorted)),
    };
  }
  // What happened to the order's jobs and BOLs, then what that made of the order.
  const said = [...own.filter((c) => c.about), ...own.filter((c) => !c.about)]
    .map((c) => c.what)
    .join(". ");
  return {
    recordKind: kind,
    recordKey: record.key,
    recordLabel: record.label,
    path: record.path,
    excerpt: excerptOf(rest.length === 0 ? said : `${said}. Also ${byWhat(rest)}`),
  };
};

/**
 * Tells people about key changes to the records they watch, and Production staff about new jobs
 * (docs/notifications.md). The
 * database notes the changes as they are written; `Authentication.ts` calls `send` at the end
 * of every call that writes, inside its transaction, so one call is one notification each.
 */
export class ChangeNotices extends Context.Service<ChangeNotices>()(
  "rl-one/watching/ChangeNotices",
  {
    make: Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const notifications = yield* NotificationRepo;
      const watches = yield* WatchRepo;

      /** Who asked for the samples `jobs` made, by job, when they may open the item. */
      const requestersOf = Effect.fn("ChangeNotices.requestersOf")(function* (
        jobs: ReadonlyArray<string>,
      ) {
        if (jobs.length === 0) return new Map<string, StaffRow>();
        const rows = yield* sql`
          SELECT w.wo_no::text AS job, sa.requester_id AS "userId"
          FROM works_orders w JOIN spec_samples sa ON sa.id = w.spec_sample_id
          WHERE w.wo_no IN ${sql.in(jobs.map(Number))} AND sa.requester_id IS NOT NULL
        `.pipe(readRequesters);
        if (rows.length === 0) return new Map<string, StaffRow>();
        const openers = yield* openersAmong(
          sql,
          "spec",
          rows.map((row) => row.userId),
        );
        return new Map(
          rows.flatMap(({ job, userId }) => {
            const person = openers.get(userId);
            return person ? [[job, person] as const] : [];
          }),
        );
      });

      const tell = Effect.fn("ChangeNotices.tell")(function* (user: StaffUser, noted: string) {
        const lines = yield* Effect.forEach(
          noted.split("\n").filter((line) => line !== ""),
          (line) => decodeChange(line),
        );
        // A record changed twice in one go (a job started and completed by one booking) is told
        // as it ended up.
        const last = new Map<
          string,
          {
            readonly kind: CommentKind;
            readonly key: string;
            readonly code: string;
            readonly about: string | undefined;
            readonly aboutKey: string | undefined;
          }
        >();
        for (const [kind, key, noted, by, aboutKey] of lines) {
          const about = by && `${by}:${aboutKey}`;
          const id = `${kind}:${key} ${about ?? ""}`;
          // The receipt that finishes a PO says both.
          const code =
            kind === "purchaseOrder" && noted === "complete"
              ? (COMPLETED_BY[last.get(id)?.code ?? ""] ?? noted)
              : noted;
          last.set(id, { kind, key, code, about, aboutKey });
        }
        const byUser = new Map<string, Array<Change>>();
        for (const kind of COMMENT_KINDS) {
          const mine = [...last.values()].filter((c) => c.kind === kind);
          const keys = mine.map((c) => c.key);
          // Most changed records have no watchers: then their names are never read.
          const watchers = yield* watches.watchersOf(kind, keys);
          // Whoever asked for a sample is told it is made without watching its item.
          const requesters = yield* requestersOf(
            mine.flatMap((c) => (c.code === "sample_made" && c.aboutKey ? [c.aboutKey] : [])),
          );
          if (watchers.size === 0 && requesters.size === 0) continue;
          const records = yield* findRecords(sql, kind, keys);
          for (const { key, code, about, aboutKey } of mine) {
            const record = records.get(key);
            const [by, said] = (about && ORDER_CHANGES[code]) || [];
            const what = said?.replace("#", aboutKey ?? "") ?? RECORD_CHANGES[kind]?.[code];
            if (record === undefined || what === undefined) continue;
            const watching = watchers.get(key) ?? [];
            const asked = code === "sample_made" ? requesters.get(aboutKey ?? "") : undefined;
            for (const person of asked && !watching.some((w) => w.id === asked.id)
              ? [...watching, asked]
              : watching) {
              if (person.id === user.id || (by && !canOpen(by, person))) continue;
              byUser.set(person.id, [
                ...(byUser.get(person.id) ?? []),
                { kind, record, what, about },
              ]);
            }
          }
        }
        const out: Array<NewNotification> = [];
        for (const [userId, all] of byUser) {
          // Someone who watches an order and its job hears of the job from the order alone.
          const told = new Set(all.flatMap((c) => c.about ?? []));
          const changes = all.filter((c) => c.about || !told.has(`${c.kind}:${c.record.key}`));
          const notice = describeChanges(changes);
          // Sending a quote someone else wrote gives them its follow-up, which tells them
          // already. Everything one transaction writes has its time.
          const already = yield* sql`
            SELECT 1 FROM notifications
            WHERE user_id = ${userId} AND record_kind = ${notice.recordKind}
              AND record_key = ${notice.recordKey} AND created_at = now()
          `;
          if (already.length > 0) continue;
          out.push({
            ...notice,
            userId,
            kind: "change",
            ...actorOf(user),
            commentId: null,
          });
        }
        yield* notifications.notify(out);
      });

      /** In a savepoint, so a problem here leaves the save itself standing. */
      const apart = <E, R>(what: string, work: Effect.Effect<void, E, R>) =>
        work.pipe(
          sql.withTransaction,
          Effect.catchCause((cause) => Effect.logError(what, cause)),
        );

      /**
       * Tells the watchers, other than `user`, of what this transaction changed, and Production
       * staff of the jobs it raised (`JobFactory.create` notes them) or the office changed
       * (`noteJobChange`). Never fails: a
       * problem is logged, and the change is saved without telling anyone.
       */
      const send = Effect.fn("ChangeNotices.send")(function* (user: StaffUser) {
        const [row] = yield* sql`
          SELECT current_setting('rlone.record_changes', true) AS noted,
                 current_setting('rlone.new_jobs', true) AS jobs,
                 current_setting('rlone.changed_jobs', true) AS "changedJobs"
        `.pipe(readNoted);
        // Changed jobs go first: they say more than a watcher's "Cancelled", which `tell` then
        // leaves out.
        if (row?.changedJobs) {
          yield* apart(
            "Production not told of a changed job",
            changedJobNotices(sql, user, row.changedJobs).pipe(
              Effect.flatMap(notifications.notify),
            ),
          );
        }
        if (row?.noted) yield* apart("Watchers not told of a change", tell(user, row.noted));
        if (row?.jobs) {
          yield* apart(
            "Production not told of a job",
            newJobNotices(sql, user, row.jobs.split(",").map(Number)).pipe(
              Effect.flatMap(notifications.notify),
            ),
          );
        }
      });

      return { send };
    }),
  },
) {
  static readonly layer = Layer.effect(ChangeNotices, ChangeNotices.make).pipe(
    Layer.provide([NotificationRepo.layer, WatchRepo.layer]),
  );
}
