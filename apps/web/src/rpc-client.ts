import { RlOneRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as AtomRpc from "effect/reactivity/AtomRpc";
import { RpcClient, RpcSerialization } from "effect/rpc";
import { handleUnauthorizedSession } from "@/lib/session-cache";

/**
 * How long unmounted query results stay in the browser registry so returning
 * to a recently viewed screen renders immediately while refreshing in the
 * background (stale-while-revalidate).
 */
const DEFAULT_QUERY_TTL = "5 minutes" as const;

const isUnauthorizedError = (error: unknown): boolean =>
  typeof error === "object" &&
  error !== null &&
  "_tag" in error &&
  (error as { readonly _tag?: unknown })._tag === "Unauthorized";

const makeRlOneRpcClient = RpcClient.make(RlOneRpcs, { flatten: true }).pipe(
  Effect.map(
    (client) =>
      ((tag, payload, options) => {
        const result = client(tag, payload, options) as Effect.Effect<unknown, unknown>;
        return Effect.tapError(result, (error) =>
          isUnauthorizedError(error) ? Effect.sync(handleUnauthorizedSession) : Effect.void,
        );
      }) as typeof client,
  ),
);

const RlOneClientBase = AtomRpc.Service<RlOneClient>()("RlOneClient", {
  group: RlOneRpcs,
  protocol: RpcClient.layerProtocolHttp({ url: "/rpc" }).pipe(
    Layer.provide(FetchHttpClient.layer),
    Layer.provide(RpcSerialization.layerJson),
  ),
  makeEffect: makeRlOneRpcClient,
});

/**
 * Reactive RPC client: `.query()` / `.mutation()` return atoms. Serialization
 * must match the backend (`RpcSerialization.layerJson`).
 *
 * `RlOneClient.query(tag, payload, options)` can be called during render: atoms
 * are cached by a structurally equal key, so the same filters give the same
 * atom. By default, queries retain their last value for 5 minutes across route
 * transitions and silently revalidate in the background (`staleTime: 0`) when
 * mounted again.
 */
export class RlOneClient extends RlOneClientBase {
  static override readonly query: typeof RlOneClientBase.query = (tag, payload, options) =>
    RlOneClientBase.query(tag, payload, {
      ...options,
      timeToLive: options?.timeToLive ?? DEFAULT_QUERY_TTL,
      staleTime: options?.staleTime ?? (options?.timeToLive === undefined ? 0 : undefined),
    });
}

/**
 * Reactivity keys: a query registered under a key refetches when a mutation passes the same
 * key. One per area keeps it simple; refetching a few extra lists is cheap.
 */
export const keys = {
  customers: "customers",
  referenceCodes: "referenceCodes",
} as const;
