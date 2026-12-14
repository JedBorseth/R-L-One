import * as NodeFs from "node:fs";
import * as NodePath from "node:path";
import { expect, layer } from "@effect/vitest";
import { RlOneRpcs, STAFF_USER_HEADER } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcClient, RpcTest } from "effect/rpc";
import { RpcHandlers } from "../src/handlers.ts";
import { SqlLive, signedIn } from "./support.ts";

// The API plan's tables name every RPC in backticks in their first column.
const plan = NodeFs.readFileSync(
  NodePath.resolve(import.meta.dirname, "../../../docs/api-phase-1.md"),
  "utf8",
);
const planned = new Set(
  plan
    .split("\n")
    .filter((line) => line.startsWith("| `"))
    .flatMap((line) => [...line.split("|")[1]!.matchAll(/`(\w+)`/g)].map((m) => m[1]!)),
);
const served = new Set(RlOneRpcs.requests.keys());

layer(RpcHandlers.pipe(Layer.provide(SqlLive)))("the Phase 1 contract", (it) => {
  it("serves exactly the RPCs docs/api-phase-1.md lists", () => {
    expect([...planned].filter((name) => !served.has(name))).toEqual([]);
    expect([...served].filter((name) => !planned.has(name))).toEqual([]);
  });

  it.effect("answers through the merged handlers", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(RlOneRpcs);
      const units = yield* client.listReferenceCodes({ kind: "unit" });
      expect(units.map((u) => u.code)).toContain("EAC");
    }).pipe(signedIn),
  );

  it.effect("refuses every group without a signed-in user", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(RlOneRpcs);
      const error = yield* client.listReferenceCodes({ kind: "unit" }).pipe(Effect.flip);
      expect(error._tag).toBe("Unauthorized");
    }),
  );

  it.effect("answers the customers' order-status group without a signed-in user", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(RlOneRpcs);
      const error = yield* client.getOrderStatus({ token: "x".repeat(43) }).pipe(Effect.flip);
      expect(error._tag).toBe("StatusLinkInvalid");
      // Staff manage the links: that group still needs a signed-in user.
      const staff = yield* client.createStatusLink({ orderNo: 1 }).pipe(Effect.flip);
      expect(staff._tag).toBe("Unauthorized");
    }),
  );

  it.effect("refuses a malformed user header", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(RlOneRpcs);
      const error = yield* client
        .listCustomers({})
        .pipe(Effect.flip, RpcClient.withHeaders({ [STAFF_USER_HEADER]: "{not json" }));
      expect(error._tag).toBe("Unauthorized");
    }),
  );
});
