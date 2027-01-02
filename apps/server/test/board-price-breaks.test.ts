import { expect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { EstimatingHandlers } from "../src/estimating/handlers.ts";
import { PurchasingHandlers } from "../src/purchasing/handlers.ts";
import { StockBoardHandlers } from "../src/purchasing/stockBoardHandlers.ts";
import { fixtures, layer, rpc, sql, testLayer, zz } from "./support.ts";

/**
 * Board takes the price of the band its order's area falls in, on every screen that raises it.
 * 375 sheets of 40" x 48" (13 1/3 ft2) are exactly 5,000 ft2, so they take that break's price.
 */

/** $100/MSF under 5,000 ft2, $80 from there. */
const withBreakAt5000 = (materialId: number, code?: string) =>
  Effect.gen(function* () {
    const supplierCode = code ?? (yield* fixtures.supplier());
    const price = yield* rpc.upsertSupplierMaterial({
      supplierCode,
      materialId,
      bands: [
        { fromFt2: 0, toFt2: 4999, pricePerMsf: 100 },
        { fromFt2: 5000, toFt2: 999_999, pricePerMsf: 80 },
      ],
    });
    return { supplierCode, supplierMaterialId: price.id };
  });

layer(testLayer(Layer.mergeAll(EstimatingHandlers, PurchasingHandlers, StockBoardHandlers)))(
  "board price breaks",
  (it) => {
    it("board for a job is ordered at the break's price, as it was proposed", function* () {
      const { materialId } = yield* fixtures.boardPart(zz("G"));
      const { supplierCode, supplierMaterialId } = yield* withBreakAt5000(materialId);
      const customer = yield* fixtures.customer();
      const { specVersionId } = yield* fixtures.spec(customer);
      // Two 19 1/2" x 48" blanks from a 40" x 48" sheet.
      yield* sql`
          UPDATE spec_versions
          SET supplier_material_id = ${supplierMaterialId}, number_out_deckle = 2,
              trim_deckle_16ths = 16, blank_width_16ths = 312, blank_length_16ths = 768
          WHERE id = ${specVersionId}
        `;
      const partId = yield* fixtures.finishedPart(specVersionId, customer);
      const [job] = yield* sql<{ woNo: number }>`
          INSERT INTO works_orders (wo_no, part_id, quantity, due_on)
          VALUES (next_number('sales_order'), ${partId}, 750, current_date + 14)
          RETURNING wo_no AS "woNo"
        `;
      const proposal = (yield* rpc.listJobBoardProposals({})).find(
        (p) => p.worksOrderNo === job!.woNo,
      );
      expect(proposal).toMatchObject({ sheets: 375, pricePerMsf: 80, value: 400 });

      const [po] = yield* rpc.raiseJobBoardPurchaseOrders({
        lines: [{ worksOrderNo: job!.woNo, supplierCode, quantity: 375 }],
      });
      expect(po!.lines[0]).toMatchObject({ price: 80, value: 400 });
    });

    it("stock sheets are reviewed and ordered at the break's price", function* () {
      yield* fixtures.referenceCode("location", "WHSE");
      const { materialId, partId } = yield* fixtures.boardPart(zz("G"), 640, 768);
      const { supplierCode } = yield* withBreakAt5000(materialId);
      // The same line on a hand-raised PO has the break.
      const byHand = yield* rpc.createPurchaseOrder({
        type: "board",
        supplierCode,
        lines: [{ partId, quantity: 375 }],
      });
      expect(byHand.lines[0]).toMatchObject({ price: 80, value: 400 });

      const line = { partId, supplierCode, quantity: 375 };
      const review = yield* rpc.reviewStockBoardOrder({ lines: [line] });
      const [po] = yield* rpc.raiseStockBoardPurchaseOrders({ lines: [line] });
      expect([review.lines[0]!.pricePerMsf, po!.lines[0]!.price, po!.lines[0]!.value]).toEqual([
        80, 80, 400,
      ]);
    });

    it("a line added by hand takes the price for the PO's total when breaks count the whole order", function* () {
      yield* fixtures.referenceCode("location", "WHSE");
      const supplierCode = yield* fixtures.supplier();
      yield* sql`
          UPDATE suppliers SET board_breaks_per_order = true WHERE code = ${supplierCode}
        `;
      // Two 48" x 96" sizes (32 ft2).
      const sheet = Effect.gen(function* () {
        const { materialId, partId } = yield* fixtures.boardPart(zz("G"), 768, 1536);
        yield* withBreakAt5000(materialId, supplierCode);
        return partId;
      });
      const first = { partId: yield* sheet, quantity: 125 };
      const second = { partId: yield* sheet, quantity: 125 };
      // 4,000 ft2 on the PO, and another 4,000: 8,000 ft2.
      const { poNo } = yield* rpc.createPurchaseOrder({
        type: "board",
        supplierCode,
        lines: [first],
      });
      const review = yield* rpc.reviewStockBoardOrder({
        poNo,
        lines: [{ ...second, supplierCode }],
      });
      expect(review.lines[0]!.pricePerMsf).toBe(80);
      const added = yield* rpc.addPurchaseOrderLine({ poNo, line: second });
      expect(added).toMatchObject({ price: 80, value: 320 });
    });
  },
);
