import { RlOneClient } from "@/rpc-client";

/** Queries and mutations behind Setup > Users and roles. Every mutation refreshes both lists. */
export const staffKey = "staffMembers";

export const staffMembersAtom = RlOneClient.query("listStaffMembers", undefined, {
  reactivityKeys: [staffKey],
});

/** Everyone's name and work email, which any staff may read: what `StaffInput` suggests. */
export const staffDirectoryAtom = RlOneClient.query("listStaffDirectory", undefined, {
  reactivityKeys: [staffKey],
  timeToLive: "5 minutes",
});

export const accessAuditAtom = RlOneClient.query(
  "listAccessAudit",
  { limit: 200 },
  { reactivityKeys: [staffKey] },
);

export const setStaffRolesMutation = RlOneClient.mutation("setStaffRoles");
export const setStaffDisabledMutation = RlOneClient.mutation("setStaffDisabled");
