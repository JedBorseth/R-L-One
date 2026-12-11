// Manual smoke test: `node test/e2e-smoke.ts http://localhost:1338` while `pnpm dev` runs.
import { NodeRuntime } from "@effect/platform-node";
import { OrderlineRpcs, type CustomerCode } from "@orderline/domain";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import { RpcClient, RpcSerialization } from "effect/rpc";

const base = process.argv[2] ?? "http://localhost:1337";

const program = Effect.gen(function* () {
  const client = yield* RpcClient.make(OrderlineRpcs);
  const code = `ZZE${Date.now() % 100000}` as CustomerCode;
  yield* client.createCustomer({ code, name: "Smoke Test Ltd" });
  const customers = yield* client.listCustomers();
  yield* Effect.log(`created ${code}; ${customers.length} customers via ${base}/rpc`);
}).pipe(
  Effect.scoped,
  Effect.provide(
    RpcClient.layerProtocolHttp({ url: `${base}/rpc` }).pipe(
      Layer.provide([FetchHttpClient.layer, RpcSerialization.layerJson]),
    ),
  ),
);

NodeRuntime.runMain(program);
