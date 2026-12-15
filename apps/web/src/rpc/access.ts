import { RlOneClient } from "@/rpc-client";

/** Queries and mutations behind Setup > Users and roles. Every mutation refreshes both lists. */
export const staffKey = "staffMembers";

export const staffMembersAtom = RlOneClient.query("listStaffMembers", undefined, {
  reactivityKeys: [staffKey],
});

export const accessAuditAtom = RlOneClient.query(
  "listAccessAudit",
  { limit: 200 },
  { reactivityKeys: [staffKey] },
);

export const setStaffRolesMutation = RlOneClient.mutation("setStaffRoles");
export const setStaffDisabledMutation = RlOneClient.mutation("setStaffDisabled");
