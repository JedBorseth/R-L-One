import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Customer, CustomerCode, CustomerCodeTaken, CustomerNotFound } from "./Customer.ts";

/**
 * The RPC contract between the web app and the backend worker. Both sides
 * import this group; one Schema codec round-trips every value over the wire.
 */
export class CustomerRpcs extends RpcGroup.make(
  Rpc.make("listCustomers", {
    success: Schema.Array(Customer),
  }),
  Rpc.make("getCustomer", {
    payload: { code: CustomerCode },
    success: Customer,
    error: CustomerNotFound,
  }),
  Rpc.make("createCustomer", {
    payload: { code: CustomerCode, name: Schema.NonEmptyString },
    success: Customer,
    error: CustomerCodeTaken,
  }),
) {}

/**
 * Every RPC group the backend serves. Add new groups with
 * `CustomerRpcs.merge(OrderRpcs, ...)` as the app grows.
 */
export const OrderlineRpcs = CustomerRpcs;
