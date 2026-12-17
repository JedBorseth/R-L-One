import {
  COMMENT_KIND_PERMISSIONS,
  type CommentKind,
  CommentRpcs,
  CurrentUser,
  Forbidden,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { CommentRepo } from "./CommentRepo.ts";

/** Fails unless the signed-in user may open records of `kind`. */
const mayOpen = (kind: CommentKind) =>
  CurrentUser.use((user) => {
    const permission = COMMENT_KIND_PERMISSIONS[kind];
    return user.can(permission) ? Effect.succeed(user) : Effect.fail(new Forbidden({ permission }));
  });

/** Comments on records. Requires `SqlClient`. */
export const CommentHandlers = CommentRpcs.toLayer(
  Effect.gen(function* () {
    const repo = yield* CommentRepo;
    return {
      listComments: ({ kind, key }) => mayOpen(kind).pipe(Effect.andThen(repo.list(kind, key))),
      countComments: (input) => mayOpen(input.kind).pipe(Effect.andThen(repo.counts(input))),
      addComment: (input) =>
        mayOpen(input.kind).pipe(Effect.flatMap((user) => repo.add(user, input))),
      editComment: (input) => CurrentUser.use((user) => repo.edit(user, input)),
      deleteComment: ({ id }) => CurrentUser.use((user) => repo.remove(user, id)),
    };
  }),
).pipe(Layer.provide(CommentRepo.layer));
