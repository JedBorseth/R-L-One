import { DespatchRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { InvoiceStore } from "../invoicing/InvoiceStore.ts";
import { DespatchService } from "./DespatchService.ts";

export const DespatchHandlers = DespatchRpcs.toLayer(
  Effect.gen(function* () {
    const despatches = yield* DespatchService;
    return {
      listDespatchableLines: (input) => despatches.listDespatchable(input),
      createDespatch: (input) => despatches.create(input),
      cancelDespatch: ({ despatchNo, reason }) => despatches.cancel(despatchNo, reason),
      listDespatches: (input) => despatches.list(input),
      getDespatch: ({ despatchNo }) => despatches.get(despatchNo),
    };
  }),
).pipe(Layer.provide(DespatchService.layer.pipe(Layer.provide(InvoiceStore.layer))));
