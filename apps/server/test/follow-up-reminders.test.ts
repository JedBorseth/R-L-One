import { expect, layer } from "@effect/vitest";
import {
  BUSINESS_TIME_ZONE,
  type CustomerCode,
  type IsoDate,
  RlOneRpcs,
  type Role,
  staffUserWithRoles,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { RpcHandlers } from "../src/handlers.ts";
import { sentPushes } from "../src/notifications/PushSender.ts";
import { TaskNotices } from "../src/notifications/TaskNotices.ts";
import { base64url } from "../src/notifications/web-push.ts";
import { as, fixtures, testLayer, testUser, zz } from "./support.ts";

/** A member of staff with `roles` and a sign-in row. */
const staff = (roles: ReadonlyArray<Role>, name: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const id = `zz-${zz("U").toLowerCase()}`;
    const email = `${id}@rlpackaging.ca`;
    yield* sql`
      INSERT INTO auth_user (id, name, email, email_verified) VALUES (${id}, ${name}, ${email}, true)
    `;
    for (const role of roles) {
      yield* sql`INSERT INTO staff_roles (user_id, role) VALUES (${id}, ${role})`;
    }
    return staffUserWithRoles({ id, email, name }, roles);
  }).pipe(Effect.orDie);

/** Today in Vancouver, and `days` from it, as the reminders count days. */
const businessDay = (days = 0) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const [row] = yield* sql<{ day: string }>`
      SELECT ((now() AT TIME ZONE ${BUSINESS_TIME_ZONE})::date + ${days})::text AS day
    `;
    return row!.day as IsoDate;
  }).pipe(Effect.orDie);

layer(testLayer(RpcHandlers), { timeout: 30_000 })("follow-up notifications", (it) => {
  it.effect("tells someone given a follow-up, and takes it back when it no longer applies", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(RlOneRpcs);
      const code = (yield* fixtures.customer(zz("FA"), { name: "ZZ Follow Co" })) as CustomerCode;
      const taskType = yield* fixtures.referenceCode("crm_task_type", zz("T"));
      const austin = yield* staff(["sales"], "ZZ Austin");
      const angela = yield* staff(["sales"], "ZZ Angela");
      const driver = yield* staff(["driver"], "ZZ Driver");
      const mine = (user: typeof austin) =>
        client.listNotifications({}).pipe(
          as(user),
          Effect.map((page) => page.notifications.filter((n) => n.recordKey === code)),
        );

      const task = yield* client.createCrmTask({
        customerCode: code,
        taskTypeCode: taskType,
        assignedTo: austin.email,
        dueOn: "2027-03-01" as IsoDate,
        notes: "Ask about the spring range",
      });
      expect(yield* mine(austin)).toMatchObject([
        {
          kind: "assigned",
          actorName: testUser.name,
          recordKind: "customer",
          recordLabel: `Customer ${code} · ZZ Follow Co`,
          path: `/crm?assignedTo=${encodeURIComponent(austin.email)}`,
          excerpt: "Test crm_task_type, due Mon 03/01/27: Ask about the spring range",
          readAt: null,
        },
      ]);

      // A task you give yourself, or one given to someone who can't see customers, tells no one.
      yield* client
        .createCrmTask({
          customerCode: code,
          taskTypeCode: taskType,
          dueOn: "2027-03-02" as IsoDate,
        })
        .pipe(as(angela));
      expect(yield* mine(angela)).toEqual([]);
      yield* client.createCrmTask({
        customerCode: code,
        taskTypeCode: taskType,
        assignedTo: driver.email,
        dueOn: "2027-03-02" as IsoDate,
      });
      expect(yield* mine(driver)).toEqual([]);

      // Handing it to Angela tells her, and takes Austin's unread notice back.
      yield* client.updateCrmTask({ id: task.id, assignedTo: angela.email });
      expect(yield* mine(austin)).toEqual([]);
      expect((yield* mine(angela)).map((n) => n.kind)).toEqual(["assigned"]);
      // Changing anything else tells no one again.
      yield* client.updateCrmTask({ id: task.id, notes: "Spring and summer ranges" });
      expect(yield* mine(angela)).toHaveLength(1);

      // Done, the notice goes; the follow-up it raises for Austin tells him.
      const done = yield* client.completeCrmTask({
        id: task.id,
        completionNote: "Called",
        followUp: {
          taskTypeCode: taskType,
          assignedTo: austin.email,
          dueOn: "2027-04-01" as IsoDate,
        },
      });
      expect(yield* mine(angela)).toEqual([]);
      expect(yield* mine(austin)).toMatchObject([
        { kind: "assigned", excerpt: "Test crm_task_type, due Thu 04/01/27" },
      ]);
      expect(done.followUp?.assignedTo).toBe(austin.email);
    }),
  );

  it.effect("reminds each person of their follow-ups as they fall due, once", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(RlOneRpcs);
      const sql = yield* SqlClient.SqlClient;
      const notices = yield* TaskNotices;
      const code = (yield* fixtures.customer(zz("FD"), { name: "ZZ Due Co" })) as CustomerCode;
      const taskType = yield* fixtures.referenceCode("crm_task_type", zz("T"));
      const luke = yield* staff(["sales"], "ZZ Luke");
      const today = yield* businessDay();
      const reminders = () =>
        client.listNotifications({}).pipe(
          as(luke),
          Effect.map((page) =>
            page.notifications.filter((n) => n.recordKey === code && n.kind === "due"),
          ),
        );
      const task = (dueOn: IsoDate, notes = "") =>
        client
          .createCrmTask({ customerCode: code, taskTypeCode: taskType, dueOn, notes })
          .pipe(as(luke));

      const dueToday = yield* task(today, "Call the buyer");
      const overdue = yield* task(yield* businessDay(-3));
      const later = yield* task(yield* businessDay(5));
      const endpoint = `https://fcm.googleapis.com/fcm/send/ok/${crypto.randomUUID()}`;
      const p256dh = yield* Effect.promise(async () => {
        const pair = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
          "deriveBits",
        ])) as CryptoKeyPair;
        return base64url(
          new Uint8Array((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer),
        );
      });
      yield* client
        .subscribePush({
          endpoint,
          p256dh,
          auth: base64url(crypto.getRandomValues(new Uint8Array(16))),
          device: "ZZ phone",
        })
        .pipe(as(luke));

      yield* notices.remindDue();
      // Two reminders on the bell, one push to the phone for both.
      expect(sentPushes.filter((p) => p.url === endpoint)).toHaveLength(1);
      const sent = yield* reminders();
      expect(sent.map((n) => n.excerpt).sort()).toEqual([
        "Test crm_task_type, due today: Call the buyer",
        expect.stringMatching(/^Test crm_task_type, was due \w{3} \d{2}\/\d{2}\/\d{2}$/),
      ]);
      expect(sent[0]).toMatchObject({
        actorName: null,
        recordLabel: `Customer ${code} · ZZ Due Co`,
        path: `/crm?assignedTo=${encodeURIComponent(luke.email)}`,
      });

      // Again the same morning: nothing new.
      yield* notices.remindDue();
      expect(yield* reminders()).toHaveLength(2);

      // Moved to today, a task is reminded on the day; done, its unread reminder goes.
      yield* client.updateCrmTask({ id: later.id, dueOn: today }).pipe(as(luke));
      yield* notices.remindDue();
      expect(yield* reminders()).toHaveLength(3);
      yield* client.completeCrmTask({ id: dueToday.id, completionNote: "Done" }).pipe(as(luke));
      expect(yield* reminders()).toHaveLength(2);

      const [row] = yield* sql<{ reminded: string | null }>`
        SELECT reminded_due_on::text AS reminded FROM crm_tasks WHERE id = ${overdue.id}
      `;
      expect(row?.reminded).toBe(overdue.dueOn);
    }).pipe(Effect.provide(TaskNotices.layer)),
  );
});
