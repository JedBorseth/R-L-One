import type * as Rpc from "effect/rpc/Rpc";
import type * as RpcGroup from "effect/rpc/RpcGroup";

/**
 * What each call of `Group` sends, by its name: `Payloads<typeof PurchasingRpcs>["receiveGoods"]`.
 */
export type Payloads<Group extends RpcGroup.Any> = {
  readonly [R in RpcGroup.Rpcs<Group> as R["_tag"]]: Rpc.Payload<R>;
};
