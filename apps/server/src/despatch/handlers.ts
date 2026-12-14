import { CurrentUser, DespatchRpcs, type DespatchSummary } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { InvoiceStore } from "../invoicing/InvoiceStore.ts";
import { DespatchService } from "./DespatchService.ts";
import { ProofOfDeliveryStore } from "./ProofOfDeliveryStore.ts";

/**
 * Despatch notes carry no prices; only the total of the invoice each one raised is a selling
 * value, blanked for staff without `prices.view`.
 */
const visible = <D extends DespatchSummary, E, R>(effect: Effect.Effect<D, E, R>) =>
  Effect.gen(function* () {
    const despatch = yield* effect;
    return (yield* CurrentUser).can("prices.view") ? despatch : { ...despatch, invoiceTotal: null };
  });

const visibleAll = <E, R>(effect: Effect.Effect<ReadonlyArray<DespatchSummary>, E, R>) =>
  Effect.gen(function* () {
    const despatches = yield* effect;
    return (yield* CurrentUser).can("prices.view")
      ? despatches
      : despatches.map((d) => ({ ...d, invoiceTotal: null }));
  });

export const DespatchHandlers = DespatchRpcs.toLayer(
  Effect.gen(function* () {
    const despatches = yield* DespatchService;
    const proofs = yield* ProofOfDeliveryStore;
    return {
      listDespatchableLines: (input) => despatches.listDespatchable(input),
      createDespatch: (input) => visible(despatches.create(input)),
      cancelDespatch: ({ despatchNo, reason }) => visible(despatches.cancel(despatchNo, reason)),
      listDespatches: (input) => visibleAll(despatches.list(input)),
      getDespatch: ({ despatchNo }) => visible(despatches.get(despatchNo)),
      setDespatchBlind: ({ despatchNo, blind }) => visible(despatches.setBlind(despatchNo, blind)),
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
