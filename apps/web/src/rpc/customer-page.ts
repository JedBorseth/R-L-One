import { PortalRequestRpcs } from "@rl-one/domain";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as AtomRpc from "effect/reactivity/AtomRpc";
import { RpcClient, RpcSerialization } from "effect/rpc";

/**
 * The RPC client of the customer's page (`/s/<token>`). It holds only what customers may call,
 * so their phones never download the staff contract that `rpc-client.ts` carries. The order
 * itself comes in the page's HTML (`server/order-status.ts`).
 */
class CustomerPageClient extends AtomRpc.Service<CustomerPageClient>()("CustomerPageClient", {
  group: PortalRequestRpcs,
  protocol: RpcClient.layerProtocolHttp({ url: "/rpc" }).pipe(
    Layer.provide(FetchHttpClient.layer),
    Layer.provide(RpcSerialization.layerJson),
  ),
}) {}

/** Sending a request passes this key so the customer's list refetches. */
export const portalKey = "portalRequests";

export const portalRequestsQuery = (token: string) =>
  CustomerPageClient.query("getPortalRequests", { token }, { reactivityKeys: [portalKey] });

export const requestQuoteAtom = CustomerPageClient.mutation("requestQuote");
export const requestOrderAtom = CustomerPageClient.mutation("requestOrder");
