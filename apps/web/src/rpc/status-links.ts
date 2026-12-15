import type { StatusLinkScope } from "@rl-one/domain";
import { RlOneClient } from "@/rpc-client";

/** Creating or revoking a link passes this key so the link lists refetch. */
export const statusLinksKey = "statusLinks";

/** An order's links, or a customer's links for all their open orders. */
export const statusLinksQuery = (scope: StatusLinkScope) =>
  RlOneClient.query("listStatusLinks", scope, { reactivityKeys: [statusLinksKey] });

export const createStatusLinkAtom = RlOneClient.mutation("createStatusLink");

export const revokeStatusLinkAtom = RlOneClient.mutation("revokeStatusLink");

/**
 * The customer's order-status page. It never changes while open, and each fetch counts as a
 * view, so it is fetched once per visit.
 */
export const orderStatusQuery = (token: string) =>
  RlOneClient.query("getOrderStatus", { token }, { staleTime: "1 hour" });

/** The URL a customer opens: this site's `/s/<token>`. */
export const statusLinkUrl = (token: string) => `${window.location.origin}/s/${token}`;
