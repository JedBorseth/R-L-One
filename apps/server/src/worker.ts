import * as Cloudflare from "@alchemy.run/cloudflare";
import * as SQL from "@alchemy.run/sql/Postgres";
import { RlOneRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcSerialization, RpcServer } from "effect/rpc";
import { Hyperdrive } from "../../../infra/database.ts";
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
    schema: RlOneRpcs,
  },
  Effect.gen(function* () {
    const hd = yield* Cloudflare.Hyperdrive.Connect(Hyperdrive);
    const SqlLive = SQL.PostgresLayer({ url: hd.connectionString });

    return RpcServer.toHttpEffect(RlOneRpcs).pipe(
      Effect.provide(
        Layer.mergeAll(RpcHandlers, RpcSerialization.layerJson).pipe(Layer.provide(SqlLive)),
      ),
    );
  }).pipe(Effect.provide(Cloudflare.Hyperdrive.ConnectBinding)),
) {}
