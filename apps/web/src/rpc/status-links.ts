import type { StatusLinkScope } from "@rl-one/domain";
import { RlOneClient } from "@/rpc-client";

/** Creating, replacing or revoking a link passes this key so the link lists refetch. */
export const statusLinksKey = "statusLinks";

/** An order's links, or a customer's links for all their open orders. */
export const statusLinksQuery = (scope: StatusLinkScope) =>
  RlOneClient.query("listStatusLinks", scope, { reactivityKeys: [statusLinksKey] });

export const createStatusLinkAtom = RlOneClient.mutation("createStatusLink");

export const revokeStatusLinkAtom = RlOneClient.mutation("revokeStatusLink");

/** Revokes a link and creates its successor in one step; returns the new token once. */
export const replaceStatusLinkAtom = RlOneClient.mutation("replaceStatusLink");

/** The URL a customer opens: this site's `/s/<token>`. */
export const statusLinkUrl = (token: string) => `${window.location.origin}/s/${token}`;
