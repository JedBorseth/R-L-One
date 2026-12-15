import type { GlobalSearchInput } from "@rl-one/domain";
import { RlOneClient } from "@/rpc-client";

/** The records the ⌘K menu finds for some typed text. */
export const globalSearchAtom = (input: GlobalSearchInput) =>
  RlOneClient.query("globalSearch", input);
