import type { CommentKind } from "@rl-one/domain";
import { RlOneClient } from "@/rpc-client";
import { attachmentsKey } from "./attachments";
import { commentsKey } from "./comments";
import { salesOrdersKey } from "./orders";
import { productionKey } from "./production";
import { specDocumentsKey, specSamplesKey, specsKey } from "./specs";

/** An item's counts move with its orders, jobs and samples too. */
const itemKeys = [specsKey, salesOrdersKey, productionKey, specSamplesKey];

/** How many documents and comments a record has, and an item its lists, for its page's tabs. */
export const recordTabCountsQuery = (kind: CommentKind, key: string) =>
  RlOneClient.query(
    "countRecordTabs",
    { kind, key },
    {
      reactivityKeys: [
        attachmentsKey,
        commentsKey,
        specDocumentsKey,
        ...(kind === "spec" ? itemKeys : []),
      ],
    },
  );
