import { CurrentUser, ReferenceRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { ReferenceRepo } from "./ReferenceRepo.ts";
import { keepHiddenAttributes, redactReferenceCode } from "./redact.ts";

export const ReferenceHandlers = ReferenceRpcs.toLayer(
  Effect.gen(function* () {
    const repo = yield* ReferenceRepo;
    return {
      listReferenceCodes: (input) =>
        Effect.gen(function* () {
          const codes = yield* repo.list(input);
          const user = yield* CurrentUser;
          return codes.map((code) => redactReferenceCode(user, code));
        }),
      upsertReferenceCode: (input) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;
          const { attributes } = input;
          const stored =
            attributes === undefined ? undefined : yield* repo.get(input.kind, input.code);
          const saved = yield* repo.upsert(
            attributes === undefined
              ? input
              : {
                  ...input,
                  attributes: keepHiddenAttributes(
                    user,
                    input.kind,
                    attributes,
                    stored?.attributes,
                  ),
                },
          );
          return redactReferenceCode(user, saved);
        }),
      setReferenceCodeActive: ({ kind, code, active }) =>
        Effect.gen(function* () {
          const saved = yield* repo.setActive(kind, code, active);
          return redactReferenceCode(yield* CurrentUser, saved);
        }),
      listNumberSequences: () => repo.listSequences,
      setNumberSequence: ({ name, nextValue }) => repo.setSequence(name, nextValue),
    };
  }),
).pipe(Layer.provide(ReferenceRepo.layer));
