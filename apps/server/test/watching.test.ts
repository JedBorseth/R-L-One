import { expect, layer } from "@effect/vitest";
import {
  type CommentKind,
  type CustomerCode,
  DEFAULT_NOTIFICATION_SETTINGS,
  type IsoDate,
  RlOneRpcs,
  type Role,
  type StaffUser,
  staffUserWithRoles,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { RpcHandlers } from "../src/handlers.ts";
import { PushSender, sentPushes } from "../src/notifications/PushSender.ts";
import { base64url } from "../src/notifications/web-push.ts";
import { afterCommit, runAfterCommit } from "../src/shared/afterCommit.ts";
import { ChangeNotices } from "../src/watching/ChangeNotices.ts";
import { as, fixtures, testLayer, testUser, zz } from "./support.ts";

/**
 * A member of staff with `roles` and a sign-in row. Purchasing opens every record watched here, and
 * nothing is ever sent to everyone who holds it: test files running at the same time tell all
 * managers of a stopped machine or returned goods, on the bell and as a push.
 */
const staff = (name: string, roles: ReadonlyArray<Role> = ["purchasing"]) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const id = `zz-${zz("W").toLowerCase()}`;
    const email = `${id}@rlpackaging.ca`;
    yield* sql`
      INSERT INTO auth_user (id, name, email, email_verified) VALUES (${id}, ${name}, ${email}, true)
    `;
    for (const role of roles) {
      yield* sql`INSERT INTO staff_roles (user_id, role) VALUES (${id}, ${role})`;
    }
    return staffUserWithRoles({ id, email, name }, roles);
  }).pipe(Effect.orDie);

const makeClient = RpcTest.makeClient(RlOneRpcs);
type Client = Effect.Success<typeof makeClient>;

/** What someone's bell shows, oldest first: "kind label: excerpt". */
const bell = (client: Client, user: StaffUser) =>
  client.listNotifications({}).pipe(
    as(user),
    Effect.map((page) =>
      page.notifications.map((n) => `${n.kind} ${n.recordLabel}: ${n.excerpt}`).reverse(),
    ),
  );

const watch = (client: Client, user: StaffUser, kind: CommentKind, key: string | number) =>
  client.setRecordWatch({ kind, key: String(key), watching: true }).pipe(as(user));

const unwatch = (client: Client, user: StaffUser, kind: CommentKind, key: string | number) =>
  client.setRecordWatch({ kind, key: String(key), watching: false }).pipe(as(user));

const comment = (
  client: Client,
  user: StaffUser,
  key: string,
  body: string,
  mentions: ReadonlyArray<StaffUser> = [],
) =>
  client
    .addComment({ kind: "customer", key, body, mentions: mentions.map((m) => m.email) })
    .pipe(as(user));

/** Turns push on for someone in a made-up browser; `pushes` says how many it was sent. */
const browser = (client: Client, user: StaffUser, path = "ok") =>
  Effect.gen(function* () {
    const pair = (yield* Effect.promise(() =>
      crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]),
    )) as CryptoKeyPair;
    const raw = yield* Effect.promise(() => crypto.subtle.exportKey("raw", pair.publicKey));
    const endpoint = `https://fcm.googleapis.com/fcm/send/${path}/${crypto.randomUUID()}`;
    yield* client
      .subscribePush({
        endpoint,
        p256dh: base64url(new Uint8Array(raw as ArrayBuffer)),
        auth: base64url(crypto.getRandomValues(new Uint8Array(16))),
        device: "ZZ test browser",
      })
      .pipe(as(user));
    return { pushes: () => sentPushes.filter((p) => p.url === endpoint).length };
  });

/** An order for a made-up customer, with its line and job. */
const makeOrder = (client: Client, customerCode: string) =>
  Effect.gen(function* () {
    const { specNo } = yield* fixtures.spec(customerCode, {
      machines: [yield* fixtures.machine()],
    });
    const { order, line } = yield* client.createOrderFromSpec({
      specNo: specNo as never,
      quantity: 1000,
      dueOn: "2027-06-01" as IsoDate,
    });
    return { orderNo: order.orderNo, lineId: line.id, woNo: line.worksOrderNo! };
  });

layer(testLayer(RpcHandlers), { timeout: 30_000 })("watching records", (it) => {
  it.effect("tells watchers of every comment, though they never took part", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const code = yield* fixtures.customer(zz("WA"), { name: "ZZ Watched Co" });
      const author = yield* staff("ZZ Author");
      const watcher = yield* staff("ZZ Watcher");

      // A watcher who wrote a comment hears nothing of it.
      yield* watch(client, author, "customer", code);
      const watched = yield* watch(client, watcher, "customer", code.toLowerCase());
      expect(watched.watching).toBe(true);
      expect(watched.others.map((w) => w.name)).toEqual(["ZZ Author"]);

      yield* comment(client, author, code, "They want it sooner");
      expect(yield* bell(client, watcher)).toEqual([
        `watched Customer ${code} · ZZ Watched Co: They want it sooner`,
      ]);
      expect(yield* bell(client, author)).toEqual([]);

      const stopped = yield* unwatch(client, watcher, "customer", code);
      expect(stopped.watching).toBe(false);
      yield* comment(client, author, code, "Never mind");
      expect(yield* bell(client, watcher)).toHaveLength(1);
    }),
  );

  it.effect("tells each person once: a mention beats a reply, a reply beats watching", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const code = yield* fixtures.customer(zz("WB"));
      const author = yield* staff("ZZ Author");
      const all = yield* staff("ZZ All");
      const replier = yield* staff("ZZ Replier");
      for (const person of [all, replier]) {
        yield* watch(client, person, "customer", code);
        yield* comment(client, person, code, "First");
      }
      const kinds = (user: StaffUser) =>
        client.listNotifications({ limit: 1 }).pipe(
          as(user),
          Effect.map((page) => page.notifications.map((n) => n.kind)),
        );
      const before = (yield* bell(client, all)).length;
      yield* comment(client, author, code, "@ZZ All look", [all]);
      expect(yield* kinds(all)).toEqual(["mention"]);
      expect((yield* bell(client, all)).length).toBe(before + 1);
      expect(yield* kinds(replier)).toEqual(["reply"]);

      // With replies off, someone in the conversation who also watches is told as a watcher.
      yield* client
        .setNotificationSettings({ reply: { bell: false, push: false } })
        .pipe(as(replier));
      yield* comment(client, author, code, "And again");
      expect(yield* kinds(replier)).toEqual(["watched"]);
      yield* unwatch(client, replier, "customer", code);
      const told = (yield* bell(client, replier)).length;
      yield* comment(client, author, code, "Once more");
      expect(yield* bell(client, replier)).toHaveLength(told);
    }),
  );

  it.effect("never tells a disabled account, or someone whose roles don't open the record", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const client = yield* makeClient;
      const code = yield* fixtures.customer(zz("WC"));
      const { orderNo } = yield* makeOrder(client, code);
      const left = yield* staff("ZZ Left");
      const moved = yield* staff("ZZ Moved");
      const driver = yield* staff("ZZ Driver", ["driver"]);
      for (const person of [left, moved]) {
        yield* watch(client, person, "customer", code);
        yield* watch(client, person, "salesOrder", orderNo);
      }
      yield* sql`
        INSERT INTO staff_disabled (user_id, disabled_by) VALUES (${left.id}, ${testUser.id})
      `;
      yield* sql`UPDATE staff_roles SET role = 'driver' WHERE user_id = ${moved.id}`;

      yield* comment(client, testUser, code, "Anyone?");
      yield* client.markOrderAcknowledgementSent({ orderNo });
      expect(yield* bell(client, left)).toEqual([]);
      expect(yield* bell(client, moved)).toEqual([]);
      expect((yield* client.getRecordWatch({ kind: "customer", key: code })).others).toEqual([]);

      const refused = yield* watch(client, driver, "customer", code).pipe(Effect.flip);
      expect(refused._tag).toBe("Forbidden");
      const unseen = yield* client
        .getRecordWatch({ kind: "customer", key: code })
        .pipe(as(driver), Effect.flip);
      expect(unseen._tag).toBe("Forbidden");
      const missing = yield* watch(client, testUser, "salesOrder", "abc").pipe(Effect.flip);
      expect(missing._tag).toBe("NotFound");
      // Their list leaves out what they may no longer open.
      const list = yield* client
        .listWatchedRecords()
        .pipe(as(staffUserWithRoles(moved, ["driver"])));
      expect(list).toMatchObject({ records: [], total: 0 });
    }),
  );

  it.effect("says you watch a record even when you are left out of who watches it", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const client = yield* makeClient;
      const code = yield* fixtures.customer(zz("WH"));
      const get = (user: StaffUser, key = code) =>
        client.getRecordWatch({ kind: "customer", key }).pipe(
          as(user),
          Effect.map((found) => ({
            watching: found.watching,
            others: found.others.map((w) => w.name),
          })),
        );
      const moved = yield* staff("ZZ Moved");
      const left = yield* staff("ZZ Left");
      const stopped = yield* staff("ZZ Stopped");
      expect(yield* get(moved)).toEqual({ watching: false, others: [] });

      for (const person of [moved, left, stopped]) yield* watch(client, person, "customer", code);
      yield* unwatch(client, stopped, "customer", code);
      expect(yield* get(moved)).toEqual({ watching: true, others: ["ZZ Left"] });
      expect(yield* get(stopped)).toEqual({ watching: false, others: ["ZZ Left", "ZZ Moved"] });

      // `moved` can no longer open customers, and `left` is disabled: calls already on their way
      // carry the roles they had.
      yield* sql`UPDATE staff_roles SET role = 'driver' WHERE user_id = ${moved.id}`;
      yield* sql`
        INSERT INTO staff_disabled (user_id, disabled_by) VALUES (${left.id}, ${testUser.id})
      `;
      expect(yield* get(moved)).toEqual({ watching: true, others: [] });
      expect(yield* get(left, ` ${code.toLowerCase()} `)).toEqual({ watching: true, others: [] });
      expect(yield* get(stopped)).toEqual({ watching: false, others: [] });
      expect(yield* get(left, zz("NO"))).toEqual({ watching: false, others: [] });
    }),
  );

  it.effect("tells watchers of key changes, but not of other edits or their own", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const code = yield* fixtures.customer(zz("WD"), { name: "ZZ Change Co" });
      const watcher = yield* staff("ZZ Watcher");
      const { orderNo, lineId, woNo } = yield* makeOrder(client, code);
      const { specNo } = yield* fixtures.spec(code, { status: "unapproved" });
      yield* watch(client, watcher, "salesOrder", orderNo);
      yield* watch(client, watcher, "job", woNo);
      yield* watch(client, watcher, "spec", specNo);

      yield* client.updateSalesOrder({ orderNo, customerPo: "ZZ-PO-1" });
      expect(yield* bell(client, watcher)).toEqual([]);

      yield* client.markOrderAcknowledgementSent({ orderNo });
      // Sent again, after a change, is not news.
      yield* client.markOrderAcknowledgementSent({ orderNo });
      yield* client.setSpecStatus({ specNo: specNo as never, status: "approved" });
      // Cancelling the only line cancels the order and its job: one call, one notification.
      yield* client.cancelOrderLine({ lineId });
      expect(yield* bell(client, watcher)).toEqual([
        `change Order ${orderNo} · ZZ Change Co: Confirmed: acknowledgement sent to the customer`,
        `change Item ${specNo} · ZZ Change Co: Approved`,
        `change Order ${orderNo} · ZZ Change Co: Cancelled. Also Job ${woNo}: Cancelled`,
      ]);

      const second = yield* makeOrder(client, code);
      yield* watch(client, watcher, "salesOrder", second.orderNo);
      const byWatcher = as(staffUserWithRoles(watcher, ["manager"]));
      yield* client.cancelOrderLine({ lineId: second.lineId }).pipe(byWatcher);
      expect(yield* bell(client, watcher)).toHaveLength(3);
    }),
  );

  it.effect("follows a quote from approval to lost, and its customer going on stop", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const client = yield* makeClient;
      const changes = yield* ChangeNotices.pipe(Effect.provide(ChangeNotices.layer));
      const code = (yield* fixtures.customer(zz("WE"), { name: "ZZ Quote Co" })) as CustomerCode;
      const watcher = yield* staff("ZZ Watcher", ["manager"]);
      const quote = yield* client.createQuote({ quoteType: "custom", customerCode: code });
      yield* watch(client, watcher, "quote", quote.quoteNo);
      yield* watch(client, watcher, "customer", code);
      /** One call that runs `write`, as `Authentication.ts` runs it. */
      const call = <E, R>(write: Effect.Effect<unknown, E, R>) =>
        sql`SELECT set_config('rlone.user_id', ${testUser.id}, true)`.pipe(
          Effect.andThen(write),
          Effect.andThen(changes.send(testUser)),
          sql.withTransaction,
        );
      const quotes = (fields: Record<string, unknown>) =>
        call(sql`UPDATE quotes SET ${sql.update(fields)} WHERE quote_no = ${quote.quoteNo}`);
      for (const fields of [
        { approval_status: "submitted" },
        { approval_status: "changes" },
        { approval_status: "none" },
        { approval_status: "approved" },
        { status: "sent" },
        { status: "won" },
        { status: "draft", approval_status: "none" },
        { status: "lost" },
      ]) {
        yield* quotes(fields);
      }
      yield* call(sql`UPDATE customers SET credit_status = 'on_stop' WHERE code = ${code}`);
      yield* call(sql`UPDATE customers SET credit_status = 'refer' WHERE code = ${code}`);
      yield* call(sql`UPDATE customers SET credit_status = 'clear' WHERE code = ${code}`);
      const title = `change Quote ${quote.quoteNo} · ZZ Quote Co`;
      // Quotes take a role that other test files' problems and requests are sent to: changes only.
      const told = (yield* bell(client, watcher)).filter((line) => line.startsWith("change "));
      expect(told).toEqual([
        `${title}: Submitted for approval`,
        `${title}: Sent back for changes`,
        `${title}: Approved`,
        `${title}: Sent to the customer`,
        `${title}: Won`,
        `${title}: Put back to draft`,
        `${title}: Lost`,
        `change Customer ${code} · ZZ Quote Co: Put on stop`,
        `change Customer ${code} · ZZ Quote Co: Taken off stop`,
      ]);
    }),
  );

  it.effect(
    "sends one notification for a bulk action",
    () =>
      Effect.gen(function* () {
        const client = yield* makeClient;
        const code = yield* fixtures.customer(zz("WF"));
        const watcher = yield* staff("ZZ Watcher");
        const device = yield* browser(client, watcher);
        const orderNos: Array<number> = [];
        for (let i = 0; i < 5; i++) {
          const { orderNo } = yield* makeOrder(client, code);
          yield* watch(client, watcher, "salesOrder", orderNo);
          orderNos.push(orderNo);
        }
        yield* client.markOrderAcknowledgementsSent({
          orderNos: orderNos as [number, ...Array<number>],
        });
        const page = yield* client.listNotifications({}).pipe(as(watcher));
        expect(page.notifications).toHaveLength(1);
        expect(page.notifications[0]).toMatchObject({
          kind: "change",
          actorName: testUser.name,
          recordKind: "salesOrder",
          recordLabel: "5 orders",
          path: "/orders",
        });
        expect(page.notifications[0]!.excerpt).toMatch(
          /^Order \d+, Order \d+, Order \d+, Order \d+ and 1 more: Confirmed/,
        );
        expect(device.pushes()).toBe(1);
      }),
    20_000,
  );

  it.effect("sending someone's quote tells them once, with its follow-up", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const client = yield* makeClient;
      const changes = yield* ChangeNotices.pipe(Effect.provide(ChangeNotices.layer));
      const code = (yield* fixtures.customer(zz("WG"))) as CustomerCode;
      const writer = yield* staff("ZZ Writer");
      const quote = yield* client.createQuote({ quoteType: "custom", customerCode: code });
      yield* watch(client, writer, "quote", quote.quoteNo);
      yield* Effect.gen(function* () {
        yield* sql`SELECT set_config('rlone.user_id', ${testUser.id}, true)`;
        yield* sql`UPDATE quotes SET status = 'sent' WHERE quote_no = ${quote.quoteNo}`;
        yield* sql`
          INSERT INTO notifications (user_id, kind, record_kind, record_key, record_label, path, excerpt)
          VALUES (${writer.id}, 'assigned', 'quote', ${String(quote.quoteNo)}, 'ZZ', '/', 'ZZ')
        `;
        yield* changes.send(testUser);
      }).pipe(sql.withTransaction);
      expect(yield* bell(client, writer)).toEqual(["assigned ZZ: ZZ"]);
    }),
  );

  it.effect("honours the bell and push settings separately, and keeps mentions on the bell", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const code = yield* fixtures.customer(zz("WH"));
      const watcher = yield* staff("ZZ Watcher");
      const device = yield* browser(client, watcher);
      const settings = () => client.getNotificationSettings().pipe(as(watcher));
      expect(yield* settings()).toEqual(DEFAULT_NOTIFICATION_SETTINGS);
      yield* watch(client, watcher, "customer", code);

      yield* comment(client, testUser, code, "Both");
      expect([(yield* bell(client, watcher)).length, device.pushes()]).toEqual([1, 1]);

      yield* client
        .setNotificationSettings({ watched: { bell: true, push: false } })
        .pipe(as(watcher));
      yield* comment(client, testUser, code, "Bell only");
      expect([(yield* bell(client, watcher)).length, device.pushes()]).toEqual([2, 1]);

      // A push needs the bell on.
      yield* client
        .setNotificationSettings({ watched: { bell: false, push: true } })
        .pipe(as(watcher));
      yield* comment(client, testUser, code, "Neither");
      expect([(yield* bell(client, watcher)).length, device.pushes()]).toEqual([2, 1]);

      const saved = yield* client
        .setNotificationSettings({ mention: { bell: false, push: false } })
        .pipe(as(watcher));
      expect(saved).toEqual({
        ...DEFAULT_NOTIFICATION_SETTINGS,
        mention: { bell: true, push: false },
        watched: { bell: false, push: true },
      });
      yield* comment(client, testUser, code, "@ZZ Watcher", [watcher]);
      expect([(yield* bell(client, watcher)).length, device.pushes()]).toEqual([3, 1]);

      // An admin changing the person's other preferences leaves these alone.
      yield* client.setStaffPreferences({
        userId: watcher.id,
        defaultLocationCode: null,
        printImmediately: true,
        accessHours: null,
      });
      expect(yield* settings()).toEqual(saved);
    }),
  );

  it.effect("turns off follow-ups given, and changes to watched records", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const code = (yield* fixtures.customer(zz("WI"))) as CustomerCode;
      const taskType = yield* fixtures.referenceCode("crm_task_type", zz("T"));
      const person = yield* staff("ZZ Person");
      const { orderNo } = yield* makeOrder(client, code);
      yield* watch(client, person, "salesOrder", orderNo);
      const off = { bell: false, push: false };
      yield* client.setNotificationSettings({ assigned: off, change: off }).pipe(as(person));
      yield* client.createCrmTask({
        customerCode: code,
        taskTypeCode: taskType,
        assignedTo: person.email,
        dueOn: "2027-03-01" as IsoDate,
      });
      yield* client.markOrderAcknowledgementSent({ orderNo });
      expect(yield* bell(client, person)).toEqual([]);
    }),
  );

  it.effect("watches what someone creates or comments on, only if they asked", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const code = (yield* fixtures.customer(zz("WJ"))) as CustomerCode;
      const person = yield* staff("ZZ Person", ["manager"]);
      const watched = client.listWatchedRecords().pipe(
        as(person),
        Effect.map((list) => list.records.map((r) => `${r.kind} ${r.key}`).sort()),
      );
      const create = client
        .createQuote({ quoteType: "custom", customerCode: code })
        .pipe(as(person));
      yield* create;
      yield* comment(client, person, code, "Off by default");
      expect(yield* watched).toEqual([]);

      yield* client
        .setNotificationSettings({ autoWatchCreate: true, autoWatchComment: true })
        .pipe(as(person));
      const quote = yield* create;
      yield* comment(client, person, code, "Now on");
      expect(yield* watched).toEqual([`customer ${code}`, `quote ${quote.quoteNo}`]);

      // Stopping sticks: commenting again doesn't start it again.
      yield* unwatch(client, person, "customer", code);
      yield* comment(client, person, code, "Still not watching");
      expect(yield* watched).toEqual([`quote ${quote.quoteNo}`]);
      // Asking for it does.
      yield* watch(client, person, "customer", code);
      expect(yield* watched).toEqual([`customer ${code}`, `quote ${quote.quoteNo}`]);

      // A deleted quote is no longer watched.
      yield* client.deleteQuote({ quoteNo: quote.quoteNo }).pipe(as(person));
      const list = yield* client.listWatchedRecords().pipe(as(person));
      expect(list).toMatchObject({
        total: 1,
        records: [{ kind: "customer", key: code, path: `/customers/${code}` }],
      });
    }),
  );

  it.effect("keeps a customer's watchers when its code changes", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const code = (yield* fixtures.customer(zz("WK"))) as CustomerCode;
      const watcher = yield* staff("ZZ Watcher");
      const stopped = yield* staff("ZZ Stopped");
      yield* watch(client, watcher, "customer", code);
      yield* watch(client, stopped, "customer", code);
      yield* unwatch(client, stopped, "customer", code);
      const newCode = zz("WL") as CustomerCode;
      yield* client.renameCustomer({ code, newCode });
      const now = yield* client.getRecordWatch({ kind: "customer", key: newCode });
      expect(now.others.map((w) => w.name)).toEqual(["ZZ Watcher"]);
      yield* client.setNotificationSettings({ autoWatchComment: true }).pipe(as(stopped));
      yield* comment(client, stopped, newCode, "Renamed");
      expect(
        (yield* client.getRecordWatch({ kind: "customer", key: newCode }).pipe(as(stopped)))
          .watching,
      ).toBe(false);
    }),
  );

  it.effect("saves though a push fails, and pushes only once the save has landed", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const client = yield* makeClient;
      const code = yield* fixtures.customer(zz("WM"));
      const watcher = yield* staff("ZZ Watcher");
      yield* browser(client, watcher);
      yield* watch(client, watcher, "customer", code);
      const seen: Array<number> = [];
      const broken = PushSender.of({
        // What another connection can see when the push goes out, then a crash.
        send: () =>
          sql<{ n: number }>`
            SELECT count(*)::int AS n FROM comments WHERE record_key = ${code}
          `.pipe(
            Effect.orDie,
            Effect.tap((rows) => Effect.sync(() => seen.push(rows[0]!.n))),
            Effect.andThen(Effect.die("ZZ the push service crashed")),
          ),
      });
      yield* comment(client, testUser, code, "Saved").pipe(
        Effect.provideService(PushSender, broken),
      );
      expect(yield* client.listComments({ kind: "customer", key: code })).toHaveLength(1);
      expect(yield* bell(client, watcher)).toHaveLength(1);

      const ran: Array<string> = [];
      const job = (name: string) => afterCommit(Effect.sync(() => void ran.push(name)));
      yield* runAfterCommit(job("saved").pipe(Effect.tap(Effect.sync(() => ran.push("saving")))));
      yield* runAfterCommit(job("undone").pipe(Effect.andThen(Effect.fail("ZZ")))).pipe(
        Effect.flip,
      );
      expect(ran).toEqual(["saving", "saved"]);
      expect(seen).toEqual([1]);
    }),
  );
});
