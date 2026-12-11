import { PurchasingRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { PurchasingRepo } from "./PurchasingRepo.ts";

export const PurchasingHandlers = PurchasingRpcs.toLayer(
  Effect.gen(function* () {
    const repo = yield* PurchasingRepo;
    return {
      listPurchaseOrders: (input) => repo.listPurchaseOrders(input),
      listPurchaseOrderLines: (input) => repo.listPurchaseOrderLines(input),
      getPurchaseOrder: ({ poNo }) => repo.getPurchaseOrder(poNo),
      createPurchaseOrder: (input) => repo.createPurchaseOrder(input),
      updatePurchaseOrder: (input) => repo.updatePurchaseOrder(input),
      addPurchaseOrderLine: ({ poNo, line }) => repo.addPurchaseOrderLine(poNo, line),
      updatePurchaseOrderLine: (input) => repo.updatePurchaseOrderLine(input),
      completePurchaseOrderLine: ({ id }) => repo.completePurchaseOrderLine(id),
      cancelPurchaseOrderLine: ({ id }) => repo.cancelPurchaseOrderLine(id),
      receiveGoods: (input) => repo.receiveGoods(input),
      listGoodsReceipts: (input) => repo.listGoodsReceipts(input),
      getGoodsReceipt: ({ grnNo }) => repo.getGoodsReceipt(grnNo),
    };
  }),
).pipe(Layer.provide(PurchasingRepo.layer));
