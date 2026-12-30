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
import { canOpen, type StaffRow, staffWhere } from "../notifications/recipients.ts";
import { findRecords, RECORD_PAGES, type RecordRef } from "../shared/recordNames.ts";
import { changedJobNotices, newJobNotices } from "./newJobs.ts";
import { WatchRepo } from "./WatchRepo.ts";

/**
 * The key changes a record's watchers are told about, in words. The database notes them
 * (`note_record_change`, migration `20270114600000`), so every way a status changes counts: an
 * order completed by its last despatch, a job by its last booking. docs/notifications.md lists
 * them; the kinds with none here tell their watchers of comments only.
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
  supplier: {},
  complaint: {},
  supplierInvoice: {},
  goodsReceipt: {},
  supplierReturn: {},
  customerReturn: {},
  crmTask: {},
  quoteRequest: {},
  // Its own notices say when it moves (DesignRequestNotices).
  designRequest: {},
};

/**
 * What happens in the plant to an order someone watches, told of the order itself: one of its
 * jobs or BOLs changed (`note_order_change`, migration `20270116400000`), or goods bought for it
 * arrived (`note_goods_received`). An item's sample made reads the same way (`sample_made_noted`).
 */
const ORDER_CHANGES: Readonly<
  Record<string, { readonly by: CommentKind; readonly say: (key: string) => string }>
> = {
  job_started: { by: "job", say: (key) => `Job ${key} started` },
  job_complete: { by: "job", say: (key) => `Job ${key} completed` },
  shipped: { by: "despatch", say: (key) => `Shipped on BOL ${key}` },
  delivered: { by: "despatch", say: (key) => `Delivered: BOL ${key}` },
  short: { by: "despatch", say: (key) => `Delivered short: BOL ${key}` },
  damaged: { by: "despatch", say: (key) => `Delivered damaged: BOL ${key}` },
  refused: { by: "despatch", say: (key) => `Refused at the door: BOL ${key}` },
  not_delivered: { by: "despatch", say: (key) => `Came back, not delivered: BOL ${key}` },
  despatch_cancelled: { by: "despatch", say: (key) => `BOL ${key} cancelled: it did not ship` },
  goods_received: { by: "purchaseOrder", say: (key) => `Goods arrived on PO ${key}` },
  goods_direct: {
    by: "purchaseOrder",
    say: (key) => `The supplier delivered PO ${key} to the customer`,
  },
  goods_late: {
    by: "purchaseOrder",
    say: (key) => `Goods on PO ${key} are now expected after the order is due`,
  },
  receipt_cancelled: { by: "purchaseOrder", say: (key) => `Goods receipt cancelled on PO ${key}` },
  sample_made: { by: "spec", say: (key) => `Sample made on job ${key}` },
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
  readonly about?: string;
}

const decodeNoted = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      noted: Schema.NullOr(Schema.String),
      jobs: Schema.NullOr(Schema.String),
      changedJobs: Schema.NullOr(Schema.String),
    }),
  ),
);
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
const decodeRequesters = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ job: Schema.String, userId: Schema.String })),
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
 * ("Cancelled. Also Job 12: Cancelled"), or how many of them there are ("8 quotes"). An order
 * says all that happened to it ("Shipped on BOL 34. Complete: nothing left to despatch").
 */
const describeChanges = (
  changes: ReadonlyArray<Change>,
): Pick<NewNotification, "recordKind" | "recordKey" | "recordLabel" | "path" | "excerpt"> => {
  const sorted = [...changes].sort((a, b) => LEADS.indexOf(a.kind) - LEADS.indexOf(b.kind));
  const first = sorted[0]!;
  const leading = new Set(sorted.filter((c) => c.kind === first.kind).map((c) => c.record.key))
    .size;
  const byWhat = (list: ReadonlyArray<Change>) =>
    [...new Set(list.map((c) => c.what))]
      .map((what) => `${named(list.filter((c) => c.what === what))}: ${what}`)
      .join("; ");
  if (leading > 1) {
    const { plural, path } = RECORD_PAGES[first.kind];
    return {
      recordKind: first.kind,
      recordKey: first.record.key,
      recordLabel: `${leading} ${plural}`,
      path,
      excerpt: excerptOf(byWhat(sorted)),
    };
  }
  const own = sorted.filter((c) => c.kind === first.kind);
  const rest = sorted.filter((c) => c.kind !== first.kind);
  // What happened to the order's jobs and BOLs, then what that made of the order.
  const said = [...own.filter((c) => c.about), ...own.filter((c) => !c.about)]
    .map((c) => c.what)
    .join(". ");
  return {
    recordKind: first.kind,
    recordKey: first.record.key,
    recordLabel: first.record.label,
    path: first.record.path,
    excerpt: excerptOf(rest.length === 0 ? said : `${said}. Also ${byWhat(rest)}`),
  };
};

/**
 * Tells people about key changes to the records they watch, and Production staff about new jobs
 * (docs/notifications.md). The
 * database notes the changes as they are written; `Authentication.ts` calls `send` at the end
 * of every call that writes, inside its transaction, so one call is one notification each.
 */
export class ChangeNotices extends Context.Service<
  ChangeNotices,
  {
    /**
     * Tells the watchers, other than `user`, of what this transaction changed, and Production
     * staff of the jobs it raised (`JobFactory.create` notes them) or the office changed
     * (`noteJobChange`). Never fails: a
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

      /** Who asked for the samples `jobs` made, by job, when they may open the item. */
      const requestersOf = Effect.fn("ChangeNotices.requestersOf")(function* (
        jobs: ReadonlyArray<string>,
      ) {
        const found = new Map<string, StaffRow>();
        if (jobs.length === 0) return found;
        const rows = yield* sql`
          SELECT w.wo_no::text AS job, sa.requester_id AS "userId"
          FROM works_orders w JOIN spec_samples sa ON sa.id = w.spec_sample_id
          WHERE w.wo_no IN ${sql.in(jobs.map(Number))} AND sa.requester_id IS NOT NULL
        `.pipe(Effect.flatMap(decodeRequesters));
        if (rows.length === 0) return found;
        const staff = yield* staffWhere(
          sql,
          sql`u.id IN ${sql.in([...new Set(rows.map((row) => row.userId))])}`,
        );
        for (const { job, userId } of rows) {
          const person = staff.find((s) => s.id === userId);
          if (person && canOpen("spec", person)) found.set(job, person);
        }
        return found;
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
            readonly about?: string;
            readonly aboutKey?: string | undefined;
          }
        >();
        for (const [kind, key, noted, by, byKey] of lines) {
          const about = by === undefined ? undefined : `${by}:${byKey}`;
          const id = `${kind}:${key} ${about ?? ""}`;
          // The receipt that finishes a PO says both.
          const code =
            kind === "purchaseOrder" && noted === "complete"
              ? (COMPLETED_BY[last.get(id)?.code ?? ""] ?? noted)
              : noted;
          last.set(id, {
            kind,
            key,
            code,
            ...(about === undefined ? {} : { about, aboutKey: byKey }),
          });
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
            const inPlant = about === undefined ? undefined : ORDER_CHANGES[code];
            const what = inPlant ? inPlant.say(aboutKey ?? "") : RECORD_CHANGES[kind][code];
            if (record === undefined || what === undefined) continue;
            const watching = watchers.get(key) ?? [];
            const asked = code === "sample_made" ? requesters.get(aboutKey ?? "") : undefined;
            for (const person of asked && !watching.some((w) => w.id === asked.id)
              ? [...watching, asked]
              : watching) {
              if (person.id === user.id || (inPlant && !canOpen(inPlant.by, person))) continue;
              byUser.set(person.id, [
                ...(byUser.get(person.id) ?? []),
                { kind, record, what, ...(about === undefined ? {} : { about }) },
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
            SELECT user_id AS "userId" FROM notifications
            WHERE user_id = ${userId} AND record_kind = ${notice.recordKind}
              AND record_key = ${notice.recordKey} AND created_at = now()
          `.pipe(Effect.flatMap(decodeUsers));
          if (already.length > 0) continue;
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
          SELECT current_setting('rlone.record_changes', true) AS noted,
                 current_setting('rlone.new_jobs', true) AS jobs,
                 current_setting('rlone.changed_jobs', true) AS "changedJobs"
        `.pipe(Effect.flatMap(decodeNoted), Effect.orDie);
        // Each in a savepoint, so a problem here leaves the save itself standing. Changed jobs
        // go first: they say more than a watcher's "Cancelled", which `tell` then leaves out.
        if (row?.changedJobs) {
          yield* changedJobNotices(sql, user, row.changedJobs).pipe(
            Effect.flatMap(notifications.notify),
            sql.withTransaction,
            Effect.catchCause((cause) =>
              Effect.logError("Production not told of a changed job", cause),
            ),
          );
        }
        if (row?.noted) {
          yield* tell(user, row.noted).pipe(
            sql.withTransaction,
            Effect.catchCause((cause) => Effect.logError("Watchers not told of a change", cause)),
          );
        }
        if (row?.jobs) {
          yield* newJobNotices(sql, user, row.jobs.split(",").map(Number)).pipe(
            Effect.flatMap(notifications.notify),
            sql.withTransaction,
            Effect.catchCause((cause) => Effect.logError("Production not told of a job", cause)),
          );
        }
      });

      return { send };
    }),
  ).pipe(Layer.provide([NotificationRepo.layer, WatchRepo.layer]));
}
