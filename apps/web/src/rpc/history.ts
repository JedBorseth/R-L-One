import type { HistoryArea, HistoryKind } from "@rl-one/domain";
import { RlOneClient } from "@/rpc-client";

/** Whose history: a record's, or everything a Setup screen or a shared board sets. */
export type HistorySource =
  | { readonly kind: HistoryKind; readonly key: string }
  | { readonly area: HistoryArea };

/**
 * One page of a History, newest first; `before` (an entry id) asks for the page after it. Live
 * updates refresh it when anybody changes what it shows.
 */
export const historyAtom = (source: HistorySource, before?: number) => {
  const page = before === undefined ? { limit: 30 } : { before, limit: 30 };
  const options = { reactivityKeys: ["recordHistory"] };
  return "kind" in source
    ? RlOneClient.query("listRecordHistory", { ...source, ...page }, options)
    : RlOneClient.query("listAreaHistory", { ...source, ...page }, options);
};
