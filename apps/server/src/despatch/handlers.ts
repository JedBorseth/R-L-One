import { DespatchRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { InvoiceStore } from "../invoicing/InvoiceStore.ts";
import { DespatchService } from "./DespatchService.ts";
import { ProofOfDeliveryStore } from "./ProofOfDeliveryStore.ts";

export const DespatchHandlers = DespatchRpcs.toLayer(
  Effect.gen(function* () {
    const despatches = yield* DespatchService;
    const proofs = yield* ProofOfDeliveryStore;
    return {
      listDespatchableLines: (input) => despatches.listDespatchable(input),
      createDespatch: (input) => despatches.create(input),
      cancelDespatch: ({ despatchNo, reason }) => despatches.cancel(despatchNo, reason),
      listDespatches: (input) => despatches.list(input),
      getDespatch: ({ despatchNo }) => despatches.get(despatchNo),
      setDespatchBlind: ({ despatchNo, blind }) => despatches.setBlind(despatchNo, blind),
      uploadProofOfDelivery: (input) => proofs.upload(input),
      getProofOfDelivery: ({ despatchNo }) => proofs.get(despatchNo),
    };
  }),
).pipe(
  Layer.provide(
    Layer.mergeAll(
      DespatchService.layer.pipe(Layer.provide(InvoiceStore.layer)),
      ProofOfDeliveryStore.layer,
    ),
  ),
);
