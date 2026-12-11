import { OrderlineRpcs } from "@orderline/domain";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as AtomRpc from "effect/reactivity/AtomRpc";
import { RpcClient, RpcSerialization } from "effect/rpc";

/**
 * Reactive RPC client: `.query()` / `.mutation()` return atoms. Serialization
 * must match the backend (`RpcSerialization.layerJson`).
 */
export class OrderlineClient extends AtomRpc.Service<OrderlineClient>()("OrderlineClient", {
  group: OrderlineRpcs,
  protocol: RpcClient.layerProtocolHttp({ url: "/rpc" }).pipe(
    Layer.provide(FetchHttpClient.layer),
    Layer.provide(RpcSerialization.layerJson),
  ),
}) {}

/** Mutations that pass the same reactivity key refetch this query. */
export const customersKey = "customers";

export const customersAtom = OrderlineClient.query("listCustomers", undefined, {
  reactivityKeys: [customersKey],
});
export const createCustomerAtom = OrderlineClient.mutation("createCustomer");
