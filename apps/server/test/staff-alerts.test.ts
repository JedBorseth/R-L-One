import { expect, layer } from "@effect/vitest";
import {
  CurrentUser,
  RlOneRpcs,
  type Role,
  STAFF_ALERT_IMAGES_MAX_BYTES,
  staffUserWithRoles,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { RpcHandlers } from "../src/handlers.ts";
import { sentPushes } from "../src/notifications/PushSender.ts";
import { StaffAlerts } from "../src/notifications/StaffAlerts.ts";
import { as, rolledBack, testLayer, zz } from "./support.ts";

/** A member of staff with `roles`; none is someone still waiting for access. */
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

/** Every notification of `userId`, read or not. */
const told = (userId: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    return yield* sql`SELECT kind FROM notifications WHERE user_id = ${userId}`;
  }).pipe(Effect.orDie);

/** The first bytes of a PNG, and a little more: enough to be taken for one. */
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);

// Rolled back, all of them: an alert reaches the staff of every test running beside these.
layer(testLayer(Layer.mergeAll(RpcHandlers, StaffAlerts.layer)), {
  timeout: 30_000,
})("staff alerts", (it) => {
  it.effect("reaches everyone with a role, from SYSTEM or the admin by name", () =>
    rolledBack(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const client = yield* RpcTest.makeClient(RlOneRpcs);
        const admin = yield* staff(["admin"], "ZZ Admin");
        const driver = yield* staff(["driver"], "ZZ Driver");
        const leaver = yield* staff(["sales"], "ZZ Leaver");
        const pending = yield* staff([], "ZZ Pending");
        const outsider = yield* staff(["designer"], "ZZ Outside");
        const both = yield* staff(["designer", "shopfloor"], "ZZ Both");
        yield* sql`INSERT INTO staff_disabled (user_id) VALUES (${leaver.id})`;

        const message = `ZZ ${"closed on Friday ".repeat(20)}\nZZ end`;
        const first = yield* client.sendStaffAlert({ message, from: "system" }).pipe(as(admin));
        expect(first).toMatchObject({
          message,
          from: "system",
          sentBy: "ZZ Admin",
          toEveryone: true,
          toRoles: [],
          toPeople: 0,
          images: [],
        });
        expect(first.unread).toBe(first.sentTo);
        // Everyone it went to is named, and nobody it didn't.
        expect(first.recipients).toHaveLength(first.sentTo);
        const names = first.recipients.map((person) => person.name);
        expect(names).toEqual(expect.arrayContaining(["ZZ Admin", "ZZ Driver", "ZZ Both"]));
        expect(names).not.toContain("ZZ Leaver");
        expect(names).not.toContain("ZZ Outside");
        const second = yield* client
          .sendStaffAlert({ message: "ZZ second", from: "me" })
          .pipe(as(admin));

        const page = yield* client.listNotifications({}).pipe(as(driver));
        expect(page.unread).toBe(2);
        expect(page.notifications).toMatchObject([
          { kind: "alert", actorName: "ZZ Admin", recordLabel: "ZZ Admin", excerpt: "ZZ second" },
          // Nothing the driver gets says who sent it, and all of the message is there.
          { kind: "alert", actorName: null, recordLabel: "SYSTEM", path: "", excerpt: message },
        ]);
        expect(yield* told(admin.id)).toHaveLength(2);
        expect(yield* told(leaver.id)).toEqual([]);
        expect(yield* told(pending.id)).toEqual([]);
        // Company news is for staff: not for someone who holds only an outside role.
        expect(yield* told(outsider.id)).toEqual([]);
        expect(yield* told(both.id)).toHaveLength(2);

        yield* client.markNotificationsRead({}).pipe(as(driver));
        const listed = yield* client.listStaffAlerts().pipe(as(admin));
        // Newest first. This test's own two: another test file adds an alert meanwhile.
        const mine = listed.filter((a) => a.id === first.id || a.id === second.id);
        expect(mine.map((a) => a.message)).toEqual(["ZZ second", message]);
        const read = listed.find((a) => a.id === first.id);
        expect(read?.unread).toBe(first.sentTo - 1);
        expect(read?.recipients.filter((person) => person.read)).toEqual([
          { name: "ZZ Driver", read: true },
        ]);
      }),
    ),
  );

  it.effect("goes only to the roles and people picked, and says exactly who", () =>
    rolledBack(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const client = yield* RpcTest.makeClient(RlOneRpcs);
        const admin = yield* staff(["admin"], "ZZ Admin");
        const sales = yield* staff(["sales"], "ZZ Sales");
        const floor = yield* staff(["shopfloor"], "ZZ Floor");
        // A name of their own: a role reaches the buyers other test files made, too.
        const buyerName = `ZZ Buyer ${zz("B")}`;
        const buyer = yield* staff(["purchasing"], buyerName);
        const outsider = yield* staff(["designer"], "ZZ Outside");
        const leaver = yield* staff(["shopfloor"], "ZZ Leaver");
        const pending = yield* staff([], "ZZ Pending");
        yield* sql`INSERT INTO staff_disabled (user_id) VALUES (${leaver.id})`;

        // People alone: those two, and not whoever sent it.
        const picked = yield* client
          .sendStaffAlert({
            message: "ZZ for two",
            from: "me",
            to: { roles: [], userIds: [sales.id, outsider.id, leaver.id, pending.id] },
          })
          .pipe(as(admin));
        expect(picked).toMatchObject({
          toEveryone: false,
          toRoles: [],
          toPeople: 2,
          sentTo: 2,
          unread: 2,
          recipients: [
            { name: "ZZ Outside", read: false },
            { name: "ZZ Sales", read: false },
          ],
        });
        expect(yield* told(sales.id)).toHaveLength(1);
        // Someone outside the company gets one when they are picked.
        expect(yield* told(outsider.id)).toHaveLength(1);
        expect(yield* told(admin.id)).toEqual([]);
        expect(yield* told(leaver.id)).toEqual([]);
        expect(yield* told(pending.id)).toEqual([]);

        // A role and a person: everyone who holds the role, and the person once.
        const mixed = yield* client
          .sendStaffAlert({
            message: "ZZ for the floor",
            from: "system",
            to: { roles: ["shopfloor", "purchasing"], userIds: [buyer.id, sales.id] },
          })
          .pipe(as(admin));
        expect(mixed).toMatchObject({
          toEveryone: false,
          toRoles: ["shopfloor", "purchasing"],
          toPeople: 2,
        });
        const names = mixed.recipients.map((person) => person.name);
        expect(names).toEqual(expect.arrayContaining(["ZZ Floor", buyerName, "ZZ Sales"]));
        expect(names.filter((name) => name === buyerName)).toHaveLength(1);
        expect(names).not.toContain("ZZ Leaver");
        expect(names).not.toContain("ZZ Admin");
        expect(mixed.sentTo).toBe(names.length);
        expect(yield* told(floor.id)).toHaveLength(1);
        expect(yield* told(buyer.id)).toHaveLength(1);
        expect(yield* told(sales.id)).toHaveLength(2);

        // Nobody to send to: refused, and nothing is kept.
        for (const to of [
          { roles: [], userIds: [] },
          { roles: [], userIds: [leaver.id, pending.id] },
        ]) {
          const refused = yield* client
            .sendStaffAlert({ message: "ZZ for nobody", from: "me", to })
            .pipe(as(admin), Effect.flip);
          expect(refused).toMatchObject({ _tag: "ValidationFailed" });
        }
        const listed = yield* client.listStaffAlerts().pipe(as(admin));
        expect(listed.map((a) => a.message)).not.toContain("ZZ for nobody");
      }),
    ),
  );

  it.effect("carries pictures only the people it went to, and admins, can open", () =>
    rolledBack(
      Effect.gen(function* () {
        const client = yield* RpcTest.makeClient(RlOneRpcs);
        const alerts = yield* StaffAlerts;
        const admin = yield* staff(["admin"], "ZZ Admin");
        const other = yield* staff(["admin"], "ZZ Other Admin");
        const sales = yield* staff(["sales"], "ZZ Sales");
        const floor = yield* staff(["shopfloor"], "ZZ Floor");
        const to = { roles: [], userIds: [sales.id] };

        const sent = yield* client
          .sendStaffAlert({
            message: "ZZ look at this",
            from: "me",
            to,
            images: [
              { fileName: "zz-first.png", contentType: "image/png", data: PNG },
              { fileName: " ", contentType: "image/png", data: PNG },
            ],
          })
          .pipe(as(admin));
        expect(sent.images).toHaveLength(2);
        const [first] = sent.images;

        // The bell carries them, in order.
        const page = yield* client.listNotifications({}).pipe(as(sales));
        expect(page.notifications).toMatchObject([{ kind: "alert", images: sent.images }]);

        const opened = yield* alerts
          .openImage(first!)
          .pipe(Effect.provideService(CurrentUser, sales));
        expect(opened).toMatchObject({ fileName: "zz-first.png", contentType: "image/png" });
        expect([...opened.data]).toEqual([...PNG]);
        // An admin it didn't go to can still open it, from the list of alerts sent.
        yield* alerts.openImage(first!).pipe(Effect.provideService(CurrentUser, other));
        const hidden = yield* alerts
          .openImage(first!)
          .pipe(Effect.provideService(CurrentUser, floor), Effect.flip);
        expect(hidden).toMatchObject({ _tag: "NotFound" });

        // A file that isn't the picture it says it is, and pictures too big together.
        const notOne = yield* client
          .sendStaffAlert({
            message: "ZZ not a picture",
            from: "me",
            to,
            images: [{ fileName: "zz.jpg", contentType: "image/jpeg", data: PNG }],
          })
          .pipe(as(admin), Effect.flip);
        expect(notOne).toMatchObject({ _tag: "ValidationFailed" });
        const big = new Uint8Array(STAFF_ALERT_IMAGES_MAX_BYTES / 2 + 1);
        big.set(PNG);
        const tooBig = yield* client
          .sendStaffAlert({
            message: "ZZ too big",
            from: "me",
            to,
            images: [
              { fileName: "zz-a.png", contentType: "image/png", data: big },
              { fileName: "zz-b.png", contentType: "image/png", data: big },
            ],
          })
          .pipe(as(admin), Effect.flip);
        expect(tooBig).toMatchObject({ _tag: "ValidationFailed" });
        expect(yield* told(sales.id)).toHaveLength(1);
      }),
    ),
  );

  it.effect("stays on the bell of someone who turned alerts off, without a push", () =>
    rolledBack(
      Effect.gen(function* () {
        const client = yield* RpcTest.makeClient(RlOneRpcs);
        const admin = yield* staff(["admin"], "ZZ Admin");
        const quiet = yield* staff(["sales"], "ZZ Quiet");
        const loud = yield* staff(["sales"], "ZZ Loud");
        const settings = yield* client
          .setNotificationSettings({ alert: { bell: false, push: false } })
          .pipe(as(quiet));
        expect(settings.alert).toEqual({ bell: true, push: false });

        const pair = yield* Effect.promise(
          () =>
            crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
              "deriveBits",
            ]) as Promise<CryptoKeyPair>,
        );
        const raw = yield* Effect.promise(
          () => crypto.subtle.exportKey("raw", pair.publicKey) as Promise<ArrayBuffer>,
        );
        const browser = (person: string) => ({
          endpoint: `https://fcm.googleapis.com/fcm/send/ok/${person}`,
          p256dh: Buffer.from(raw).toString("base64url"),
          auth: Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("base64url"),
          device: "ZZ test browser",
        });
        yield* client.subscribePush(browser(quiet.id)).pipe(as(quiet));
        yield* client.subscribePush(browser(loud.id)).pipe(as(loud));

        yield* client.sendStaffAlert({ message: "ZZ alert", from: "me" }).pipe(as(admin));
        expect(yield* told(quiet.id)).toEqual([{ kind: "alert" }]);
        const pushedTo = sentPushes.map((p) => p.url);
        expect(pushedTo).toContain(browser(loud.id).endpoint);
        expect(pushedTo).not.toContain(browser(quiet.id).endpoint);
      }),
    ),
  );

  it.effect("is only for admins", () =>
    rolledBack(
      Effect.gen(function* () {
        const client = yield* RpcTest.makeClient(RlOneRpcs);
        const manager = yield* staff(["manager"], "ZZ Manager");
        const refused = yield* client
          .sendStaffAlert({ message: "ZZ alert", from: "system" })
          .pipe(as(manager), Effect.flip);
        expect(refused).toMatchObject({ _tag: "Forbidden", permission: "users.manage" });
        const list = yield* client.listStaffAlerts().pipe(as(manager), Effect.flip);
        expect(list).toMatchObject({ _tag: "Forbidden" });
      }),
    ),
  );
});
