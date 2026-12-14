import * as Cloudflare from "@alchemy.run/cloudflare";
import * as SQL from "@alchemy.run/sql/Postgres";
import { RlOneRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcSerialization, RpcServer } from "effect/rpc";
import * as Scope from "effect/Scope";
import { DatabasePlacement, Hyperdrive } from "../../../infra/database.ts";
import { staticResourceName } from "../../../infra/names.ts";
import { RpcHandlers } from "./handlers.ts";

/**
 * The backend: an Effect RPC server on a Cloudflare Worker, talking to
 * Postgres through Hyperdrive with `@effect/sql-pg`. It has no public URL;
 * the web app reaches it over a private service binding.
 */
export default class Backend extends Cloudflare.Workers.RpcWorker<Backend>()(
  "Backend",
  {
    main: import.meta.filename,
    ...staticResourceName("backend"),
    workersDev: false,
    placement: DatabasePlacement,
    schema: RlOneRpcs,
  },
  Effect.gen(function* () {
    const hd = yield* Cloudflare.Hyperdrive.Connect(Hyperdrive);
    const SqlLive = SQL.PostgresLayer({ url: hd.connectionString });

    // Build every handler group, service and the SqlClient once per isolate,
    // not on every request: the returned Effect runs for each request, and an
    // `Effect.provide(layer)` there rebuilt them all each time. This is safe on
    // Workers because the layers hold no per-request state, and the SqlClient
    // only opens its pool when a statement runs, once per request and against
    // that request's Scope (`@alchemy.run/sql` keys it on the execution
    // Scope), so no socket outlives the request that opened it. The Scope here
    // is never closed, like Alchemy's own isolate-lifetime scope: workerd has
    // no teardown hook, and these layers register no finalizers.
    const services = yield* Layer.buildWithScope(
      Layer.mergeAll(RpcHandlers, RpcSerialization.layerJson).pipe(Layer.provide(SqlLive)),
      yield* Scope.make(),
    );

    // The RPC server itself stays per request: it forks into the request's
    // Scope and must not outlive it.
    return RpcServer.toHttpEffect(RlOneRpcs).pipe(Effect.provideContext(services));
  }).pipe(Effect.provide(Cloudflare.Hyperdrive.ConnectBinding)),
) {}
