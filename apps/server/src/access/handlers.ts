import { AccessRpcs, CurrentUser } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { AccessRepo } from "./AccessRepo.ts";
import { PreferencesRepo } from "./PreferencesRepo.ts";

export const AccessHandlers = AccessRpcs.toLayer(
  Effect.gen(function* () {
    const repo = yield* AccessRepo;
    const preferences = yield* PreferencesRepo;
    return {
      listStaffMembers: () => repo.list,
      listStaffDirectory: () => repo.directory,
      setStaffRoles: ({ userId, roles, seen }) =>
        CurrentUser.use((actor) => repo.setRoles(actor.id, userId, roles, seen)),
      listExpectedStaff: () => repo.listExpected,
      setExpectedStaffRoles: ({ email, roles, seen }) =>
        CurrentUser.use((actor) => repo.setExpectedRoles(actor.id, email, roles, seen)),
      setStaffDisabled: ({ userId, disabled }) =>
        CurrentUser.use((actor) => repo.setDisabled(actor.id, userId, disabled)),
      getStaffPreferences: ({ userId }) => preferences.get(userId),
      setStaffPreferences: (input) => CurrentUser.use((actor) => preferences.set(actor.id, input)),
      getMyPreferences: () => CurrentUser.use((user) => preferences.mine(user.id)),
      setMyDashboard: ({ dashboard, panels }) =>
        CurrentUser.use((user) => preferences.setDashboard(user.id, dashboard, panels)),
      setCompactView: ({ compact }) =>
        CurrentUser.use((user) => preferences.setCompactView(user.id, compact)),
      listAccessAudit: ({ userId, limit }) =>
        repo.audit({
          ...(userId === undefined ? {} : { userId }),
          ...(limit === undefined ? {} : { limit }),
        }),
    };
  }),
).pipe(Layer.provide([AccessRepo.layer, PreferencesRepo.layer]));
