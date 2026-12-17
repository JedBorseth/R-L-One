import type { GlobalSearchInput } from "@rl-one/domain";
import { RlOneClient } from "@/rpc-client";

/**
 * The records the ⌘K menu finds for some typed text. Transient: a search the menu stops
 * reading (newer text settled, or the menu closed) is dropped and its fetch aborted, and
 * results are not kept or refetched live.
 */
export const globalSearchAtom = (input: GlobalSearchInput) =>
  RlOneClient.query("globalSearch", input, { transient: true });
