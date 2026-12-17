import { CommentRpcs, CurrentUser } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { mayOpen } from "../notifications/recipients.ts";
import { CommentRepo } from "./CommentRepo.ts";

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
