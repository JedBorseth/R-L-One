import { RlOneRpcs } from "@rl-one/domain";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as AtomRpc from "effect/reactivity/AtomRpc";
import { RpcClient, RpcSerialization } from "effect/rpc";

/**
 * Reactive RPC client: `.query()` / `.mutation()` return atoms. Serialization
 * must match the backend (`RpcSerialization.layerJson`).
 *
 * `RlOneClient.query(tag, payload, options)` can be called during render: atoms are cached
 * by a structurally equal key, so the same filters give the same atom.
 */
export class RlOneClient extends AtomRpc.Service<RlOneClient>()("RlOneClient", {
  group: RlOneRpcs,
  protocol: RpcClient.layerProtocolHttp({ url: "/rpc" }).pipe(
    Layer.provide(FetchHttpClient.layer),
    Layer.provide(RpcSerialization.layerJson),
  ),
}) {}

/**
 * Reactivity keys: a query registered under a key refetches when a mutation passes the same
 * key. One per area keeps it simple; refetching a few extra lists is cheap.
 */
export const keys = {
  customers: "customers",
  referenceCodes: "referenceCodes",
} as const;
