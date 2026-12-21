import { expect, layer } from "@effect/vitest";
import {
  CALLER_HEADER,
  type CustomerCode,
  isSave,
  RlOneRpcs,
  RPC_PERMISSIONS,
  type RpcName,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { RpcClient, RpcTest } from "effect/rpc";
import { RpcHandlers } from "../src/handlers.ts";
import { Analytics, type UsageEvent } from "../src/shared/Analytics.ts";
import { asRoles, testLayer, testUser, zz } from "./support.ts";

/** An `Analytics` that keeps what it is sent. */
const recording = () => {
  const events: Array<UsageEvent> = [];
  const analytics = {
    capture: (event: UsageEvent) => Effect.sync(() => void events.push(event)),
  };
  return { events, analytics };
};

layer(testLayer(RpcHandlers), { timeout: 30_000 })("usage analytics", (it) => {
  it.effect("records each save, as who made it and from where, and no reads", () => {
    const { events, analytics } = recording();
    return Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(RlOneRpcs);
      const code = zz("A") as CustomerCode;

      yield* client.createCustomer({ code, name: "ZZ Analytics" }).pipe(asRoles(["sales"]));
      yield* client.getCustomer({ code }).pipe(asRoles(["sales"]));
      yield* client
        .updateCustomer({ code, name: "ZZ Analytics Two" })
        .pipe(asRoles(["sales"]), RpcClient.withHeaders({ [CALLER_HEADER]: "claude" }));

      expect(events).toEqual([
        {
          distinctId: testUser.id,
          event: "createCustomer",
          properties: { via: "screen", roles: "sales", preview_role: null },
        },
        {
          distinctId: testUser.id,
          event: "updateCustomer",
          properties: { via: "claude", roles: "sales", preview_role: null },
        },
      ]);
    }).pipe(Effect.provideService(Analytics, analytics));
  });

  it.effect("records nothing for a lookup only those who may save can make", () => {
    const { events, analytics } = recording();
    return Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(RlOneRpcs);
      const code = zz("A") as CustomerCode;
      yield* client.createCustomer({ code, name: "ZZ Looks" }).pipe(asRoles(["sales"]));
      yield* client.listOrderItems({ customerCode: code }).pipe(asRoles(["sales"]));
      expect(events.map((e) => e.event)).toEqual(["createCustomer"]);
    }).pipe(Effect.provideService(Analytics, analytics));
  });

  it("counts no call named as a lookup as a save", () => {
    const names = Object.keys(RPC_PERMISSIONS) as Array<RpcName>;
    expect(names.filter((n) => isSave(n) && /^(list|page|get|preview|search|find)[A-Z]/.test(n))) //
      .toEqual([]);
  });

  it.effect("records nothing for a save that was refused", () => {
    const { events, analytics } = recording();
    return Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(RlOneRpcs);
      yield* client
        .createCustomer({ code: zz("A") as CustomerCode, name: "ZZ Nope" })
        .pipe(asRoles(["shopfloor"]), Effect.flip);
      expect(events).toEqual([]);
    }).pipe(Effect.provideService(Analytics, analytics));
  });
});
