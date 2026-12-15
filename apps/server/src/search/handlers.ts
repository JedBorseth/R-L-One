import { CurrentUser, SearchRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { SearchRepo } from "./SearchRepo.ts";

/** Global search (⌘K), over the kinds of record the caller may open. Requires `SqlClient`. */
export const SearchHandlers = SearchRpcs.toLayer(
  Effect.gen(function* () {
    const repo = yield* SearchRepo;
    return {
      globalSearch: (input) => CurrentUser.use((user) => repo.search(user, input)),
    };
  }),
).pipe(Layer.provide(SearchRepo.layer));
