import { RlOneRpcs } from "@rl-one/domain";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as AtomRpc from "effect/reactivity/AtomRpc";
import { RpcClient, RpcSerialization } from "effect/rpc";

/**
 * Reactive RPC client: `.query()` / `.mutation()` return atoms. Serialization
 * must match the backend (`RpcSerialization.layerJson`).
 */
export class RlOneClient extends AtomRpc.Service<RlOneClient>()("RlOneClient", {
  group: RlOneRpcs,
  protocol: RpcClient.layerProtocolHttp({ url: "/rpc" }).pipe(
    Layer.provide(FetchHttpClient.layer),
    Layer.provide(RpcSerialization.layerJson),
  ),
}) {}

/** Mutations that pass the same reactivity key refetch this query. */
export const customersKey = "customers";

export const customersAtom = RlOneClient.query(
  "listCustomers",
  {},
  {
    reactivityKeys: [customersKey],
  },
);
export const createCustomerAtom = RlOneClient.mutation("createCustomer");
