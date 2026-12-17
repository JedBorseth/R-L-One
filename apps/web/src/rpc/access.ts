import { RlOneClient } from "@/rpc-client";

/** Queries and mutations behind Setup > Users and roles. Every mutation refreshes both lists. */
export const staffKey = "staffMembers";

export const staffMembersAtom = RlOneClient.query("listStaffMembers", undefined, {
  reactivityKeys: [staffKey],
});

/** People given roles before their first sign-in. */
export const expectedStaffAtom = RlOneClient.query("listExpectedStaff", undefined, {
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

/** The signed-in user's own preferences (print at once, default location, ...). */
export const myPreferencesAtom = RlOneClient.query("getMyPreferences", undefined, {
  reactivityKeys: [staffKey],
  timeToLive: "5 minutes",
});

export const staffPreferencesAtom = (userId: string) =>
  RlOneClient.query("getStaffPreferences", { userId }, { reactivityKeys: [staffKey] });

/** `{ dashboard, panels }`: the signed-in user's own panels for one dashboard; null resets. */
export const setMyDashboardMutation = RlOneClient.mutation("setMyDashboard");
/** `{ compact }`: the signed-in user's own compact view, on or off. */
export const setCompactViewMutation = RlOneClient.mutation("setCompactView");
export const setStaffPreferencesMutation = RlOneClient.mutation("setStaffPreferences");
export const setStaffRolesMutation = RlOneClient.mutation("setStaffRoles");
export const setExpectedStaffRolesMutation = RlOneClient.mutation("setExpectedStaffRoles");
export const setStaffDisabledMutation = RlOneClient.mutation("setStaffDisabled");
