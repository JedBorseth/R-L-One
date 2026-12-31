import type { StaffAskKind } from "@rl-one/domain";
import { RlOneClient } from "@/rpc-client";
import { notificationsKey } from "./notifications";

/** Requests for a step only another role may do (docs/notifications.md). */
export const asksKey = "staff-asks";

/** The request waiting on a record, or null. Live: it goes when the work is done. */
export const staffAskQuery = (kind: StaffAskKind, recordKey: string) =>
  RlOneClient.query("getStaffAsk", { kind, recordKey }, { reactivityKeys: [asksKey] });

/** What waits on the signed-in user. */
export const staffAsksQuery = RlOneClient.query("listStaffAsks", undefined, {
  reactivityKeys: [asksKey],
});

export const askStaffMutation = RlOneClient.mutation("askStaff");
export const closeStaffAskMutation = RlOneClient.mutation("closeStaffAsk");
export const askKeys = [asksKey, notificationsKey];
