import type { HistoryKind } from "@rl-one/domain";
import { RlOneClient } from "@/rpc-client";

/**
 * One page of a record's History, newest first; `before` (an entry id) asks for the page
 * after it. Live updates refresh it when anybody changes the record.
 */
export const recordHistoryAtom = (kind: HistoryKind, key: string, before?: number) =>
  RlOneClient.query(
    "listRecordHistory",
    before === undefined ? { kind, key, limit: 30 } : { kind, key, before, limit: 30 },
    { reactivityKeys: ["recordHistory"] },
  );
