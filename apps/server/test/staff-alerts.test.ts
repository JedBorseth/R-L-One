import { expect, layer } from "@effect/vitest";
import { RlOneRpcs, type Role, staffUserWithRoles } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { RpcHandlers } from "../src/handlers.ts";
import { sentPushes } from "../src/notifications/PushSender.ts";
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

// Rolled back, all of them: an alert reaches the staff of every test running beside these.
layer(testLayer(RpcHandlers), { timeout: 30_000 })("alerts to everyone", (it) => {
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
        expect(first).toMatchObject({ message, from: "system", sentBy: "ZZ Admin" });
        expect(first.unread).toBe(first.sentTo);
        yield* client.sendStaffAlert({ message: "ZZ second", from: "me" }).pipe(as(admin));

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
        expect(listed.map((a) => a.message).slice(0, 2)).toEqual(["ZZ second", message]);
        expect(listed.find((a) => a.id === first.id)?.unread).toBe(first.sentTo - 1);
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
