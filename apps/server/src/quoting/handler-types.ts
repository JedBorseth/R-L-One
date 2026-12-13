import type { CurrentUser, QuoteRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import type * as Rpc from "effect/rpc/Rpc";
import type * as RpcGroup from "effect/rpc/RpcGroup";

/**
 * Every quoting RPC's handler function; each part file implements a `Pick` of it. Handlers
 * may read `CurrentUser` (the Authentication middleware provides it) and nothing else.
 */
export type QuoteHandlerFns = {
  readonly [C in RpcGroup.Rpcs<typeof QuoteRpcs> as C["_tag"]]: Rpc.ToHandlerFn<C, CurrentUser>;
};

/** Placeholder for an RPC not built yet. */
export const todo = (rpc: string) => () => Effect.die(`${rpc} is not implemented yet`);
