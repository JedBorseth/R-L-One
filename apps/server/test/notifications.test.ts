import { expect, layer } from "@effect/vitest";
import { isPushEndpoint, RlOneRpcs, type Role, staffUserWithRoles } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { RpcHandlers } from "../src/handlers.ts";
import { sentPushes } from "../src/notifications/PushSender.ts";
import {
  base64url,
  fromBase64url,
  generateVapidKeys,
  vapidAuthorization,
} from "../src/notifications/web-push.ts";
import { as, fixtures, testLayer, testUser, zz } from "./support.ts";

const decoder = new TextDecoder();

/** A browser's push keys: what `PushManager.subscribe` makes. */
const browserKeys = async () => {
  const pair = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
    "deriveBits",
  ])) as CryptoKeyPair;
  const raw = new Uint8Array((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer);
  const auth = crypto.getRandomValues(new Uint8Array(16));
  return { pair, p256dh: base64url(raw), auth: base64url(auth) };
};

const hkdf = async (
  salt: Uint8Array<ArrayBuffer>,
  ikm: Uint8Array<ArrayBuffer>,
  info: Uint8Array<ArrayBuffer>,
  length: number,
) => {
  const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(
    await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, length * 8),
  );
};

/** Decrypts a push as the browser does (RFC 8291), to check what RL One sends. */
const decrypt = async (
  body: Uint8Array,
  browser: Awaited<ReturnType<typeof browserKeys>>,
): Promise<string> => {
  const salt = body.slice(0, 16);
  const idLength = body[20]!;
  const serverKey = body.slice(21, 21 + idLength);
  const cipher = body.slice(21 + idLength);
  const serverPublic = await crypto.subtle.importKey(
    "raw",
    serverKey,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );
  const shared = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: "ECDH", public: serverPublic } as unknown as SubtleCryptoDeriveKeyAlgorithm,
      browser.pair.privateKey,
      256,
    ),
  );
  const enc = new TextEncoder();
  const browserRaw = fromBase64url(browser.p256dh);
  const info = new Uint8Array([...enc.encode("WebPush: info\0"), ...browserRaw, ...serverKey]);
  const ikm = await hkdf(fromBase64url(browser.auth), shared, info, 32);
  const cek = await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);
  const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["decrypt"]);
  const plain = new Uint8Array(
    await crypto.subtle.decrypt({ name: "AES-GCM", iv: nonce }, key, cipher),
  );
  expect(plain.at(-1)).toBe(2); // the last record's delimiter
  return decoder.decode(plain.slice(0, -1));
};

/**
 * A member of staff with `roles` and a sign-in row, so they can write and be mentioned. Mostly
 * "readonly": the tests below read everything on a person's bell, and other test files' price cuts,
 * requests and returns are sent to everyone in Sales or Quoting, but never to a read-only account.
 */
const staff = (roles: ReadonlyArray<Role>, name = "ZZ Person") =>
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

/** A push subscription for a made-up browser. */
const subscription = (path = "ok") =>
  Effect.promise(async () => {
    const keys = await browserKeys();
    return {
      keys,
      input: {
        endpoint: `https://fcm.googleapis.com/fcm/send/${path}/${crypto.randomUUID()}`,
        p256dh: keys.p256dh,
        auth: keys.auth,
        device: "ZZ test browser",
      },
    };
  });

layer(testLayer(RpcHandlers), { timeout: 30_000 })("comments and notifications", (it) => {
  it.effect("signs a push", () =>
    Effect.gen(function* () {
      const vapid = yield* Effect.promise(generateVapidKeys);
      const header = yield* Effect.promise(() =>
        vapidAuthorization("https://fcm.googleapis.com/fcm/send/abc", vapid),
      );
      const [, token, k] = /^vapid t=([^,]+), k=(.+)$/.exec(header)!;
      expect(k).toBe(vapid.publicKey);
      const [h, c, s] = token!.split(".");
      const claims = JSON.parse(decoder.decode(fromBase64url(c!)));
      expect(claims.aud).toBe("https://fcm.googleapis.com");
      const publicKey = yield* Effect.promise(() =>
        crypto.subtle.importKey(
          "raw",
          fromBase64url(vapid.publicKey),
          { name: "ECDSA", namedCurve: "P-256" },
          false,
          ["verify"],
        ),
      );
      const valid = yield* Effect.promise(() =>
        crypto.subtle.verify(
          { name: "ECDSA", hash: "SHA-256" },
          publicKey,
          fromBase64url(s!),
          new TextEncoder().encode(`${h}.${c}`),
        ),
      );
      expect(valid).toBe(true);
    }),
  );

  it.effect("notifies who a comment mentions, and pushes it to their browsers", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(RlOneRpcs);
      const customer = yield* fixtures.customer(zz("CM"), { name: "ZZ Mention Co" });
      const austin = yield* staff(["readonly"], "ZZ Austin");
      const driver = yield* staff(["driver"], "ZZ Driver");
      const { keys, input } = yield* subscription();
      yield* client.subscribePush(input).pipe(as(austin));

      const posted = yield* client.addComment({
        kind: "customer",
        key: customer.toLowerCase(),
        body: "@ZZ Austin can we deliver today? cc @ZZ Driver",
        mentions: [austin.email, driver.email, testUser.email],
      });
      expect(posted.comment.key).toBe(customer);
      expect(posted.comment.mentions.map((m) => m.name)).toEqual([
        "ZZ Austin",
        "ZZ Driver",
        "ZZ Test",
      ]);
      // A driver can't open customers, so isn't told; the author never is.
      expect(posted.notNotified).toEqual(["ZZ Driver"]);

      const austinsPage = yield* client.listNotifications({}).pipe(as(austin));
      expect(austinsPage.unread).toBe(1);
      expect(austinsPage.notifications[0]).toMatchObject({
        kind: "mention",
        actorName: testUser.name,
        recordKind: "customer",
        recordKey: customer,
        recordLabel: `Customer ${customer} · ZZ Mention Co`,
        path: `/customers/${customer}#comment-${posted.comment.id}`,
        excerpt: "@ZZ Austin can we deliver today? cc @ZZ Driver",
      });
      const driversPage = yield* client.listNotifications({}).pipe(as(driver));
      expect(driversPage.notifications).toEqual([]);
      const mine = yield* client.listNotifications({});
      expect(mine.notifications.some((n) => n.recordKey === customer)).toBe(false);

      const push = sentPushes.find((p) => p.url === input.endpoint);
      expect(push?.headers["Content-Encoding"]).toBe("aes128gcm");
      expect(push?.headers.Authorization).toMatch(/^vapid t=.+, k=.+$/);
      const message = JSON.parse(yield* Effect.promise(() => decrypt(push!.body, keys)));
      expect(message).toEqual({
        title: `${testUser.name} mentioned you on Customer ${customer} · ZZ Mention Co`,
        body: "@ZZ Austin can we deliver today? cc @ZZ Driver",
        url: `/customers/${customer}#comment-${posted.comment.id}`,
        tag: `customer:${customer}`,
        unread: 1,
      });

      // Reading clears the count.
      const read = yield* client
        .markNotificationsRead({ ids: [austinsPage.notifications[0]!.id] })
        .pipe(as(austin));
      expect(read.unread).toBe(0);
    }),
  );

  it.effect("tells everyone in the conversation about a reply", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(RlOneRpcs);
      const customer = yield* fixtures.customer(zz("CR"));
      const angela = yield* staff(["readonly"], "ZZ Angela");
      const austin = yield* staff(["readonly"], "ZZ Austin");
      const luke = yield* staff(["readonly"], "ZZ Luke");

      yield* client
        .addComment({
          kind: "customer",
          key: customer,
          body: "@ZZ Austin can we deliver today?",
          mentions: [austin.email],
        })
        .pipe(as(angela));
      yield* client
        .addComment({
          kind: "customer",
          key: customer,
          body: "Monday / Tuesday is preferred by the customer. @ZZ Luke FYI",
          mentions: [luke.email],
        })
        .pipe(as(austin));

      const angelas = yield* client.listNotifications({}).pipe(as(angela));
      expect(angelas.notifications.map((n) => [n.kind, n.actorName, n.excerpt])).toEqual([
        ["reply", "ZZ Austin", "Monday / Tuesday is preferred by the customer. @ZZ Luke FYI"],
      ]);
      const austins = yield* client.listNotifications({}).pipe(as(austin));
      expect(austins.notifications.map((n) => [n.kind, n.actorName])).toEqual([
        ["mention", "ZZ Angela"],
      ]);
      const lukes = yield* client.listNotifications({}).pipe(as(luke));
      expect(lukes.notifications.map((n) => n.kind)).toEqual(["mention"]);

      const thread = yield* client.listComments({ kind: "customer", key: customer });
      expect(thread.map((c) => c.authorName)).toEqual(["ZZ Angela", "ZZ Austin"]);
      const counts = yield* client.countComments({ kind: "customer", keys: [customer, zz("X")] });
      expect(counts).toEqual([{ key: customer, count: 2 }]);
    }),
  );

  it.effect("clears read notifications from the bell after a week, keeping the comment", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const client = yield* RpcTest.makeClient(RlOneRpcs);
      const customer = yield* fixtures.customer(zz("CE"));
      const austin = yield* staff(["readonly"], "ZZ Austin");
      for (const body of ["@ZZ Austin first", "@ZZ Austin second", "@ZZ Austin third"]) {
        yield* client.addComment({
          kind: "customer",
          key: customer,
          body,
          mentions: [austin.email],
        });
      }
      const [third, second, first] = (yield* client.listNotifications({}).pipe(as(austin)))
        .notifications;
      // The first was read 8 days ago, the second 6; the third is still unread, from long ago.
      yield* sql`UPDATE notifications SET read_at = now() - interval '8 days' WHERE id = ${first!.id}`;
      yield* sql`UPDATE notifications SET read_at = now() - interval '6 days' WHERE id = ${second!.id}`;
      yield* sql`UPDATE notifications SET created_at = now() - interval '30 days' WHERE id = ${third!.id}`;

      const page = yield* client.listNotifications({}).pipe(as(austin));
      expect(page.notifications.map((n) => n.excerpt)).toEqual([
        "@ZZ Austin third",
        "@ZZ Austin second",
      ]);
      expect(page.unread).toBe(1);

      // Marking read deletes what has left the bell; the comments stay.
      yield* client.markNotificationsRead({ ids: [third!.id] }).pipe(as(austin));
      const left = yield* sql`SELECT id FROM notifications WHERE id = ${first!.id}`;
      expect(left).toEqual([]);
      const thread = yield* client.listComments({ kind: "customer", key: customer });
      expect(thread).toHaveLength(3);
    }),
  );

  it.effect("counts what is unread on every page, even one with nothing on it", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(RlOneRpcs);
      const customer = yield* fixtures.customer(zz("CP"));
      const austin = yield* staff(["readonly"], "ZZ Austin");
      const list = (input: { readonly before?: number; readonly limit?: number }) =>
        client.listNotifications(input).pipe(
          as(austin),
          Effect.map((page) => ({
            excerpts: page.notifications.map((n) => n.excerpt),
            unread: page.unread,
            nextBefore: page.nextBefore,
          })),
        );
      expect(yield* list({})).toEqual({ excerpts: [], unread: 0, nextBefore: null });

      for (const body of ["@ZZ Austin first", "@ZZ Austin second"]) {
        yield* client.addComment({
          kind: "customer",
          key: customer,
          body,
          mentions: [austin.email],
        });
      }
      const [second, first] = (yield* client.listNotifications({}).pipe(as(austin))).notifications;
      expect(yield* list({ limit: 1 })).toEqual({
        excerpts: ["@ZZ Austin second"],
        unread: 2,
        nextBefore: second!.id,
      });
      expect(yield* list({ limit: 1, before: second!.id })).toEqual({
        excerpts: ["@ZZ Austin first"],
        unread: 2,
        nextBefore: null,
      });
      // Past the last one there is nothing to show, and still two to read.
      expect(yield* list({ before: first!.id })).toEqual({
        excerpts: [],
        unread: 2,
        nextBefore: null,
      });
    }),
  );

  it.effect("lets only the author change or delete a comment", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(RlOneRpcs);
      const customer = yield* fixtures.customer(zz("CE"));
      const author = yield* staff(["readonly"], "ZZ Author");
      const other = yield* staff(["readonly"], "ZZ Other");
      const late = yield* staff(["readonly"], "ZZ Late");

      const posted = yield* client
        .addComment({
          kind: "customer",
          key: customer,
          body: "Hello @ZZ Other",
          mentions: [other.email],
        })
        .pipe(as(author));
      const refused = yield* client
        .editComment({ id: posted.comment.id, body: "Changed", mentions: [] })
        .pipe(as(other), Effect.flip);
      expect(refused._tag).toBe("Forbidden");

      // An edit tells only the people it newly mentions.
      const edited = yield* client
        .editComment({
          id: posted.comment.id,
          body: "Hello @ZZ Other and @ZZ Late",
          mentions: [other.email, late.email],
        })
        .pipe(as(author));
      expect(edited.comment.editedAt).not.toBeNull();
      expect((yield* client.listNotifications({}).pipe(as(other))).notifications).toHaveLength(1);
      expect((yield* client.listNotifications({}).pipe(as(late))).notifications).toHaveLength(1);

      const notDeleted = yield* client
        .deleteComment({ id: posted.comment.id })
        .pipe(as(other), Effect.flip);
      expect(notDeleted._tag).toBe("Forbidden");
      yield* client.deleteComment({ id: posted.comment.id }).pipe(as(author));
      expect(yield* client.listComments({ kind: "customer", key: customer })).toEqual([]);
      // Its notifications go with it.
      expect((yield* client.listNotifications({}).pipe(as(other))).notifications).toEqual([]);
    }),
  );

  it.effect("refuses records the user can't open, and records that don't exist", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(RlOneRpcs);
      const driver = yield* staff(["driver"]);
      const forbidden = yield* client
        .listComments({ kind: "quote", key: "1" })
        .pipe(as(driver), Effect.flip);
      expect(forbidden._tag).toBe("Forbidden");
      const missing = yield* client
        .addComment({ kind: "customer", key: zz("NO"), body: "Hi", mentions: [] })
        .pipe(Effect.flip);
      expect(missing._tag).toBe("NotFound");
      const badKey = yield* client
        .addComment({ kind: "salesOrder", key: "abc", body: "Hi", mentions: [] })
        .pipe(Effect.flip);
      expect(badKey._tag).toBe("NotFound");
    }),
  );

  it.effect("posts a comment once when it is sent again after a lost answer", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(RlOneRpcs);
      const code = zz("AG");
      yield* client.createCustomer({ code: code as never, name: "ZZ Again" });
      const comment = { kind: "customer", key: code, body: "ZZ once", mentions: [] } as const;
      const first = yield* client.addComment(comment);
      const again = yield* client.addComment({ ...comment, again: true });
      expect(again.comment.id).toBe(first.comment.id);
      // Typed twice on purpose, or with other words, it is another comment.
      yield* client.addComment(comment);
      yield* client.addComment({ ...comment, body: "ZZ other", again: true });
      const comments = yield* client.listComments({ kind: "customer", key: code });
      expect(comments.map((c) => c.body)).toEqual(["ZZ once", "ZZ once", "ZZ other"]);
    }),
  );

  it.effect("keeps a customer's comments when its code changes", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(RlOneRpcs);
      const code = zz("RN");
      yield* client.createCustomer({ code: code as never, name: "ZZ Rename" });
      yield* client.addComment({ kind: "customer", key: code, body: "Kept", mentions: [] });
      const renamed = zz("RN");
      yield* client.renameCustomer({ code: code as never, newCode: renamed as never });
      const comments = yield* client.listComments({ kind: "customer", key: renamed });
      expect(comments.map((c) => c.body)).toEqual(["Kept"]);
    }),
  );

  it.effect("forgets a browser whose subscription has gone, and refuses other addresses", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(RlOneRpcs);
      const sql = yield* SqlClient.SqlClient;
      const user = yield* staff(["readonly"]);
      const { input } = yield* subscription("gone");
      yield* client.subscribePush(input).pipe(as(user));
      const test = yield* client.sendTestPush({ endpoint: input.endpoint }).pipe(as(user));
      expect(test.delivered).toBe(false);
      const left = yield* sql`SELECT 1 FROM push_subscriptions WHERE endpoint = ${input.endpoint}`;
      expect(left).toHaveLength(0);

      // Pushes go only to the browsers' own push services.
      expect(isPushEndpoint("https://example.com/push/abc")).toBe(false);
      expect(isPushEndpoint("https://fcm.googleapis.com.example.com/x")).toBe(false);
      expect(isPushEndpoint("https://fcm.googleapis.com:8443/x")).toBe(false);
      expect(isPushEndpoint("https://web.push.apple.com/QGx")).toBe(true);
      expect(isPushEndpoint("https://wns2-by3p.notify.windows.com/w/?token=x")).toBe(true);
      expect(isPushEndpoint("https://updates.push.services.mozilla.com/wpush/v2/x")).toBe(true);

      const setup = yield* client.getPushSetup();
      expect(fromBase64url(setup.publicKey)).toHaveLength(65);
      expect((yield* client.getPushSetup()).publicKey).toBe(setup.publicKey);
    }),
  );
});
