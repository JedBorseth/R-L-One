import { AttachmentRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { AttachmentStore } from "./AttachmentStore.ts";

/** Files on records (docs/attachments.md); the store checks each kind's permissions. */
export const AttachmentHandlers = AttachmentRpcs.toLayer(
  Effect.gen(function* () {
    const store = yield* AttachmentStore;
    return {
      listAttachments: ({ kind, key }) => store.list(kind, key),
      uploadAttachment: (input) => store.upload(input),
      getAttachment: ({ id }) => store.get(id),
      updateAttachment: (input) => store.update(input),
      deleteAttachment: ({ id }) => store.remove(id),
    };
  }),
).pipe(Layer.provide(AttachmentStore.layer));
