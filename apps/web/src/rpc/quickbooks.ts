import { RlOneClient } from "@/rpc-client";

/** Setup > QuickBooks (docs/quickbooks.md). */
export const quickBooksKey = "quickbooks";

export const quickBooksStatusAtom = RlOneClient.query("getQuickBooksStatus", undefined, {
  reactivityKeys: [quickBooksKey],
});

export const startQuickBooksConnectionMutation = RlOneClient.mutation("startQuickBooksConnection");
export const checkQuickBooksConnectionMutation = RlOneClient.mutation("checkQuickBooksConnection");
export const disconnectQuickBooksMutation = RlOneClient.mutation("disconnectQuickBooks");
