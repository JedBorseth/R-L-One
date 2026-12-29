import { AttachmentRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { AttachmentStore } from "./AttachmentStore.ts";

/**
 * Files on records (docs/attachments.md); the store checks each kind's permissions. The store
 * stays in the layer's output for the upload and download routes (`routes.ts`).
 */
export const AttachmentHandlers = AttachmentRpcs.toLayer(
  Effect.gen(function* () {
    const store = yield* AttachmentStore;
    return {
      listAttachments: ({ kind, key }) => store.list(kind, key),
      updateAttachment: (input) => store.update(input),
      copyAttachments: (input) => store.copy(input),
      deleteAttachment: ({ id }) => store.remove(id),
    };
  }),
).pipe(Layer.provideMerge(AttachmentStore.layer));
