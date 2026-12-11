import { PgClient } from "@effect/sql-pg";
import { describe, expect, it, layer } from "@effect/vitest";
import { type CustomerCode, OrderlineRpcs } from "@orderline/domain";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { RpcHandlers } from "../src/handlers.ts";

// Runs against DATABASE_URL (the local docker Postgres, migrated).
const SqlLive = PgClient.layerConfig({ url: Config.Redacted("DATABASE_URL") });
const TestLive = Layer.mergeAll(RpcHandlers, SqlLive).pipe(Layer.provideMerge(SqlLive));

const code = (s: string) => s as CustomerCode;

layer(TestLive)("customer RPCs", (it) => {
  it.effect("creates, lists and gets a customer", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`DELETE FROM customers WHERE code LIKE 'ZZT%'`;
      const client = yield* RpcTest.makeClient(OrderlineRpcs);

      const created = yield* client.createCustomer({ code: code("ZZTEST1"), name: "Test Co" });
      expect(created.name).toBe("Test Co");
      expect(created.createdAt).toBeInstanceOf(Date);

      const fetched = yield* client.getCustomer({ code: code("ZZTEST1") });
      expect(fetched.code).toBe("ZZTEST1");

      const all = yield* client.listCustomers();
      expect(all.map((c) => c.code)).toContain("ZZTEST1");
    }),
  );

  it.effect("rejects a duplicate code with CustomerCodeTaken", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(OrderlineRpcs);
      yield* client.createCustomer({ code: code("ZZTEST2"), name: "One" }).pipe(Effect.ignore);
      const error = yield* client
        .createCustomer({ code: code("ZZTEST2"), name: "Two" })
        .pipe(Effect.flip);
      expect(error._tag).toBe("CustomerCodeTaken");
    }),
  );

  it.effect("fails getCustomer with CustomerNotFound", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(OrderlineRpcs);
      const error = yield* client.getCustomer({ code: code("ZZNOPE") }).pipe(Effect.flip);
      expect(error._tag).toBe("CustomerNotFound");
    }),
  );
});

describe("schema", () => {
  it("is wired", () => expect(OrderlineRpcs.requests.size).toBe(3));
});
