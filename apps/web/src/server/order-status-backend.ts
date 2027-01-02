import { type OrderStatusProof, OrderStatusRpcs, OrderStatusView } from "@rl-one/domain";
import * as Cause from "effect/Cause";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { RpcClient, RpcSerialization } from "effect/rpc";
import * as Schema from "effect/Schema";
import type { BackendFetch } from "./mcp/backend.ts";

/**
 * What the customer's order-status page has to show. `invalid`: the token opens nothing,
 * whatever the reason. `unavailable`: the backend failed or took too long.
 */
export type OrderStatusPage =
  | { readonly state: "open"; readonly view: typeof OrderStatusView.Encoded }
  | { readonly state: "invalid" }
  | { readonly state: "unavailable" };

/** The backend has no URL of its own; the service binding ignores the host. */
const BACKEND_URL = "https://backend.internal/rpc";

/** A client of the customers' RPCs, calling the backend as nobody: no user is ever passed on. */
const customerClient = RpcClient.make(OrderStatusRpcs);

const calling = (backend: BackendFetch) =>
  Effect.provide(
    RpcClient.layerProtocolHttp({ url: BACKEND_URL }).pipe(
      Layer.provide(FetchHttpClient.layer),
      Layer.provide(RpcSerialization.layerJson),
      Layer.provide(
        Layer.succeed(FetchHttpClient.Fetch)(((input, init) =>
          backend(new Request(input, init))) as typeof globalThis.fetch),
      ),
    ),
  );

/** What the customers' RPC `ask` names answers, or why not. */
const askBackend = <A, E>(
  backend: BackendFetch,
  ask: (client: Effect.Success<typeof customerClient>) => Effect.Effect<A, E>,
) => Effect.flatMap(customerClient, ask).pipe(Effect.scoped, calling(backend));

const encodeView = Schema.encodeEffect(OrderStatusView);

/**
 * The page for `token`, as plain JSON for the HTML. Never fails: a backend that is down, or
 * takes longer than `within`, gives `unavailable`. Nothing about the token is logged.
 */
export const readOrderStatus = async (
  backend: BackendFetch,
  token: string,
  within: Duration.Input,
): Promise<OrderStatusPage> => {
  const exit = await Effect.runPromiseExit(
    askBackend(backend, (client) =>
      Effect.flatMap(client.getOrderStatus({ token }), encodeView),
    ).pipe(Effect.timeout(within)),
  );
  if (Exit.isSuccess(exit)) return { state: "open", view: exit.value };
  const error = Option.getOrUndefined(Cause.findErrorOption(exit.cause));
  if (error?._tag === "StatusLinkInvalid") return { state: "invalid" };
  console.error(`Order status page not read: ${error?._tag ?? "defect"}`);
  return { state: "unavailable" };
};

/** The proof of a signed delivery the customer may see, or null when the link doesn't open it. */
export const readOrderStatusProof = async (
  backend: BackendFetch,
  token: string,
  despatchNo: number,
): Promise<OrderStatusProof | null> => {
  const exit = await Effect.runPromiseExit(
    askBackend(backend, (client) => client.getOrderStatusProof({ token, despatchNo })),
  );
  return Exit.isSuccess(exit) ? exit.value : null;
};

/** Counts one view of the link. A view that can't be counted is dropped. */
export const countOrderStatusView = async (backend: BackendFetch, token: string): Promise<void> => {
  await Effect.runPromiseExit(
    askBackend(backend, (client) => client.countOrderStatusView({ token })),
  );
};
