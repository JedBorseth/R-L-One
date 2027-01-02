import { queriesOf, RlOneClient } from "@/rpc-client";

/** Queries and mutations behind Setup > Users and roles. Every mutation refreshes both lists. */
export const staffKey = "staffMembers";

const query = queriesOf(staffKey);

export const staffMembersAtom = query("listStaffMembers", undefined);

/** People given roles before their first sign-in. */
export const expectedStaffAtom = query("listExpectedStaff", undefined);

/** Everyone's name and work email, which any staff may read: what `StaffInput` suggests. */
export const staffDirectoryAtom = query("listStaffDirectory", undefined);

export const accessAuditAtom = query("listAccessAudit", { limit: 200 });

/** The signed-in user's own preferences (print at once, default location, ...). */
export const myPreferencesAtom = query("getMyPreferences", undefined);

export const staffPreferencesAtom = (userId: string) => query("getStaffPreferences", { userId });

/** `{ dashboard, panels }`: the signed-in user's own panels for one dashboard; null resets. */
export const setMyDashboardMutation = RlOneClient.mutation("setMyDashboard");
/** `{ compact }`: the signed-in user's own compact view, on or off. */
export const setCompactViewMutation = RlOneClient.mutation("setCompactView");
export const setStaffPreferencesMutation = RlOneClient.mutation("setStaffPreferences");
export const setStaffRolesMutation = RlOneClient.mutation("setStaffRoles");
export const setExpectedStaffRolesMutation = RlOneClient.mutation("setExpectedStaffRoles");
export const setStaffDisabledMutation = RlOneClient.mutation("setStaffDisabled");
