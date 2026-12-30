import type { ListDesignRequestsInput } from "@rl-one/domain";
import { pagedQuery } from "@/lib/paged-list";
import { RlOneClient } from "@/rpc-client";
import { commentsKey } from "./comments";
import { notificationsKey } from "./notifications";

/** Design requests: what we ask the outside designer to draw. */
const designRequestsKey = "designRequests";

// A list row counts the comments.
const keys = { reactivityKeys: [designRequestsKey, commentsKey] };

/** What a change to one refreshes: a move can add a comment, and news on the bell. */
export const designRequestChanged = [designRequestsKey, commentsKey, notificationsKey];

/** Open ones: rush first, then soonest due. */
export const designRequestsList = (filter: ListDesignRequestsInput) =>
  pagedQuery("pageDesignRequests", filter, { ...keys, rowKey: (r) => r.requestNo });

export const designRequestAtom = (requestNo: number) =>
  RlOneClient.query("getDesignRequest", { requestNo }, keys);

export const createDesignRequestAtom = RlOneClient.mutation("createDesignRequest");
export const updateDesignRequestAtom = RlOneClient.mutation("updateDesignRequest");
export const moveDesignRequestAtom = RlOneClient.mutation("moveDesignRequest");
