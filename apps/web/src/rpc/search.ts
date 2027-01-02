import type { GlobalSearchInput } from "@rl-one/domain";
import { RlOneClient } from "@/rpc-client";

/**
 * The records the ⌘K menu finds. Transient: a search it stops reading is dropped and its fetch
 * aborted.
 */
export const globalSearchAtom = (input: GlobalSearchInput) =>
  RlOneClient.query("globalSearch", input, { transient: true });
