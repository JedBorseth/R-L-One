import { AccessRpcs, CurrentUser } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { AccessRepo } from "./AccessRepo.ts";

export const AccessHandlers = AccessRpcs.toLayer(
  Effect.gen(function* () {
    const repo = yield* AccessRepo;
    return {
      listStaffMembers: () => repo.list,
      listStaffDirectory: () => repo.directory,
      setStaffRoles: ({ userId, roles }) =>
        CurrentUser.use((actor) => repo.setRoles(actor.id, userId, roles)),
      setStaffDisabled: ({ userId, disabled }) =>
        CurrentUser.use((actor) => repo.setDisabled(actor.id, userId, disabled)),
      listAccessAudit: ({ userId, limit }) =>
        repo.audit({
          ...(userId === undefined ? {} : { userId }),
          ...(limit === undefined ? {} : { limit }),
        }),
    };
  }),
).pipe(Layer.provide(AccessRepo.layer));
