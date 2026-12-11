import { PgClient } from "@effect/sql-pg";
import { describe, expect, it, layer } from "@effect/vitest";
import { type CustomerCode, RlOneRpcs, STAFF_USER_HEADER } from "@rl-one/domain";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcClient, RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { RpcHandlers } from "../src/handlers.ts";

// Runs against DATABASE_URL: CI's Postgres, or locally this checkout's migrated database.
const SqlLive = PgClient.layerConfig({ url: Config.Redacted("DATABASE_URL") });
const TestLive = Layer.mergeAll(RpcHandlers, SqlLive).pipe(Layer.provideMerge(SqlLive));

const code = (s: string) => s as CustomerCode;

/** Calls made as a signed-in user, the way the website's `/rpc` proxy sends them. */
const signedIn = RpcClient.withHeaders({
  [STAFF_USER_HEADER]: JSON.stringify({
    id: "zz-test-user",
    email: "zz-test@rlpackaging.ca",
    name: "ZZ Test",
  }),
});

layer(TestLive)("customer RPCs", (it) => {
  it.effect("creates, lists and gets a customer", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`DELETE FROM customers WHERE code LIKE 'ZZT%'`;
      const client = yield* RpcTest.makeClient(RlOneRpcs);

      const created = yield* client.createCustomer({ code: code("ZZTEST1"), name: "Test Co" });
      expect(created.name).toBe("Test Co");
      expect(created.createdAt).toBeInstanceOf(Date);

      const fetched = yield* client.getCustomer({ code: code("ZZTEST1") });
      expect(fetched.code).toBe("ZZTEST1");

      const all = yield* client.listCustomers();
      expect(all.map((c) => c.code)).toContain("ZZTEST1");
    }).pipe(signedIn),
  );

  it.effect("rejects a duplicate code with CustomerCodeTaken", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(RlOneRpcs);
      yield* client.createCustomer({ code: code("ZZTEST2"), name: "One" }).pipe(Effect.ignore);
      const error = yield* client
        .createCustomer({ code: code("ZZTEST2"), name: "Two" })
        .pipe(Effect.flip);
      expect(error._tag).toBe("CustomerCodeTaken");
    }).pipe(signedIn),
  );

  it.effect("fails getCustomer with CustomerNotFound", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(RlOneRpcs);
      const error = yield* client.getCustomer({ code: code("ZZNOPE") }).pipe(Effect.flip);
      expect(error._tag).toBe("CustomerNotFound");
    }).pipe(signedIn),
  );

  it.effect("fails with Unauthorized when no user is signed in", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(RlOneRpcs);
      const error = yield* client.listCustomers().pipe(Effect.flip);
      expect(error._tag).toBe("Unauthorized");
    }),
  );

  it.effect("fails with Unauthorized when the user header is malformed", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(RlOneRpcs);
      const error = yield* client
        .listCustomers()
        .pipe(Effect.flip, RpcClient.withHeaders({ [STAFF_USER_HEADER]: "{not json" }));
      expect(error._tag).toBe("Unauthorized");
    }),
  );
});

describe("schema", () => {
  it("is wired", () => expect(RlOneRpcs.requests.size).toBe(3));
});
