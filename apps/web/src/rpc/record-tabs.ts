import type { HistoryKind } from "@rl-one/domain";
import { RlOneClient } from "@/rpc-client";
import { attachmentsKey } from "./attachments";
import { commentsKey } from "./comments";
import { specDocumentsKey } from "./specs";

/** How many documents and comments a record has, for its page's tabs. */
export const recordTabCountsQuery = (kind: HistoryKind, key: string) =>
  RlOneClient.query(
    "countRecordTabs",
    { kind, key },
    { reactivityKeys: [attachmentsKey, commentsKey, specDocumentsKey] },
  );
