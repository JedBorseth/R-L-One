import type { Rpc } from "./fixtures.ts";
import { testCode } from "./test-codes.ts";

/** Made-up suppliers, board and purchase orders for the browser tests. ZZ data only. */

/** A made-up supplier called `label` and its code; returns its code and name. */
export async function newSupplier(
  rpc: Rpc,
  label = "ZZ Mill",
  more: Partial<Parameters<Rpc["createSupplier"]>[0]> = {},
) {
  const code = testCode("", 10);
  const name = `${label} ${code}`;
  await rpc.createSupplier({ code, name, ...more });
  return { code, name };
}
