import { ReferenceRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { ReferenceRepo } from "./ReferenceRepo.ts";

export const ReferenceHandlers = ReferenceRpcs.toLayer(
  Effect.gen(function* () {
    const repo = yield* ReferenceRepo;
    return {
      listReferenceCodes: (input) => repo.list(input),
      upsertReferenceCode: (input) => repo.upsert(input),
      setReferenceCodeActive: ({ kind, code, active }) => repo.setActive(kind, code, active),
      listNumberSequences: () => repo.listSequences,
      setNumberSequence: ({ name, nextValue }) => repo.setSequence(name, nextValue),
    };
  }),
).pipe(Layer.provide(ReferenceRepo.layer));
