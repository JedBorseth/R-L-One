import { expect, layer } from "@effect/vitest";
import { PurchasingRpcs, QuoteRpcs, rollFigures, StockRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { PurchasingHandlers } from "../src/purchasing/handlers.ts";
import { QuoteHandlers } from "../src/quoting/handlers.ts";
import { StockHandlers } from "../src/stock/handlers.ts";
import { fixtures, testLayer, zz } from "./support.ts";

const TestLive = testLayer(Layer.mergeAll(PurchasingHandlers, StockHandlers, QuoteHandlers));

/**
 * Marks a quote won. It is approved first: the quote tests switch approval on in the shared
 * quoting settings while they run, and these tests run alongside them.
 */
const win = (quoteNo: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE quotes SET approval_status = 'approved' WHERE quote_no = ${quoteNo}`.pipe(
      Effect.orDie,
    );
    const quotes = yield* RpcTest.makeClient(QuoteRpcs);
    return yield* quotes.setQuoteStatus({ quoteNo, status: "won" });
  });

/** A won chipboard partition quote (the partition engine's defaults: chipboard off the roll). */
const wonPartitionQuote = Effect.gen(function* () {
  const quotes = yield* RpcTest.makeClient(QuoteRpcs);
  const customerCode = yield* fixtures.customer();
  const quote = yield* quotes.createQuote({
    quoteType: "partition",
    customerCode,
    title: `ZZ partition ${zz()}`,
  });
  yield* win(quote.quoteNo);
  return quote;
});

layer(TestLive)("chipboard rolls", (it) => {
  it("converts a roll weight to tons, MSF and linear feet", () => {
    // 2,400 lb of a 42" roll at 120 lb/MSF: 1.2 t, 20 MSF, 20,000 ft² ÷ 3.5 ft = 5,714 lin ft.
    const f = rollFigures(2400, 42, 120);
    expect(f.tons).toBe(1.2);
    expect(f.msf).toBe(20);
    expect(f.linFt).toBeCloseTo(20000 / 3.5, 9);
  });

  it.effect("stocks roll parts in pounds with their width and basis weight", () =>
    Effect.gen(function* () {
      const stock = yield* RpcTest.makeClient(StockRpcs);
      const grade = `ZZ chip ${zz()}`;
      const roll = yield* stock.createPart({
        kind: "roll",
        grade,
        rollWidthIn: 42,
        lbPerMsf: 120,
      });
      expect(roll.kind).toBe("roll");
      expect(roll.partNo).toBe(`ROLL ${grade.toUpperCase()} 42"`);
      expect(roll.grade).toBe(grade);
      expect([roll.rollWidthIn, roll.lbPerMsf, roll.unitCode]).toEqual([42, 120, "LB"]);

      const noWidth = yield* stock
        .createPart({ kind: "roll", grade, lbPerMsf: 120 })
        .pipe(Effect.flip);
      expect(noWidth._tag).toBe("ValidationFailed");
      const widthOnOther = yield* stock
        .createPart({ kind: "other", partNo: zz("O"), rollWidthIn: 42 })
        .pipe(Effect.flip);
      expect(widthOnOther._tag).toBe("ValidationFailed");

      const heavier = yield* stock.updatePart({ id: roll.id, lbPerMsf: 125 });
      expect(heavier.lbPerMsf).toBe(125);
    }),
  );

  it.effect("buys rolls per ton on a board PO and receives each roll's weight into stock", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(PurchasingRpcs);
      const stock = yield* RpcTest.makeClient(StockRpcs);
      const supplierCode = yield* fixtures.supplier();
      const roll = yield* stock.createPart({
        kind: "roll",
        grade: `ZZ chip ${zz()}`,
        rollWidthIn: 36,
        lbPerMsf: 100,
      });

      const po = yield* client.createPurchaseOrder({
        type: "board",
        supplierCode,
        lines: [{ partId: roll.id, quantity: 3000, price: 800 }],
      });
      const [line] = po.lines;
      expect(line!.priceBasis).toBe("per_ton");
      expect(line!.unitCode).toBe("LB");
      expect([line!.rollWidthIn, line!.lbPerMsf]).toEqual([36, 100]);
      // 3,000 lb = 1.5 t at $800/t.
      expect(line!.value).toBe(1200);
      expect(po.totalValue).toBe(1200);

      const forJob = yield* client
        .addPurchaseOrderLine({
          poNo: po.poNo,
          line: { partId: roll.id, quantity: 100, worksOrderNo: 1 },
        })
        .pipe(Effect.flip);
      expect(forJob._tag).toBe("ValidationFailed");
      const perMsf = yield* client
        .addPurchaseOrderLine({
          poNo: po.poNo,
          line: { partId: roll.id, quantity: 100, priceBasis: "per_msf" },
        })
        .pipe(Effect.flip);
      expect(perMsf._tag).toBe("ValidationFailed");
      const sundry = yield* client
        .createPurchaseOrder({
          type: "sundry",
          supplierCode,
          lines: [{ partId: roll.id, quantity: 100 }],
        })
        .pipe(Effect.flip);
      expect(sundry._tag).toBe("ValidationFailed");

      // Two rolls arrive, weighed.
      const grn = yield* client.receiveGoods({
        poNo: po.poNo,
        lines: [
          {
            poLineId: line!.id,
            quantity: 2950,
            markComplete: true,
            pallets: [{ quantity: 1480 }, { quantity: 1470 }],
          },
        ],
      });
      expect(grn.lines[0]!.palletIds).toHaveLength(2);

      const part = yield* stock.getPart({ id: roll.id });
      expect(part.physical).toBe(2950);
      expect(part.free).toBe(2950);
      expect(part.onOrder).toBe(0);
      // Each roll is costed per lb: $800/t ÷ 2,000.
      expect(part.pallets.map((p) => [p.quantity, p.unitCost, p.worksOrderNo])).toEqual([
        [1480, 0.4, null],
        [1470, 0.4, null],
      ]);
      const valuation = yield* stock.stockValuation({ partId: roll.id });
      expect(valuation.totalValue).toBe(1180);
    }),
  );

  it.effect("takes whole rolls in beyond the 10% tolerance once confirmed, but not sheets", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(PurchasingRpcs);
      const stock = yield* RpcTest.makeClient(StockRpcs);
      const supplierCode = yield* fixtures.supplier();
      const roll = yield* stock.createPart({
        kind: "roll",
        grade: `ZZ chip ${zz()}`,
        rollWidthIn: 42,
        lbPerMsf: 100,
      });
      const { partId: sheet, materialId: sheetGrade } = yield* fixtures.boardPart();
      yield* fixtures.supplies(supplierCode, sheetGrade);
      const po = yield* client.createPurchaseOrder({
        type: "board",
        supplierCode,
        lines: [
          // A part roll's weight, as a PO raised from a quote orders it.
          { partId: roll.id, quantity: 2000, price: 800 },
          { partId: sheet, quantity: 100, price: 100 },
        ],
      });
      const [rollLine, sheetLine] = po.lines;
      expect(rollLine!.priceBasis).toBe("per_ton");
      expect(sheetLine!.priceBasis).toBe("per_msf");

      // Two whole rolls: 2,950 lb, 47.5% over. Unconfirmed, it is not booked.
      const rollReceipt = {
        poLineId: rollLine!.id,
        quantity: 2950,
        pallets: [{ quantity: 1480 }, { quantity: 1470 }],
      };
      const unconfirmed = yield* client
        .receiveGoods({ poNo: po.poNo, lines: [rollReceipt] })
        .pipe(Effect.flip);
      expect(unconfirmed._tag).toBe("ValidationFailed");
      expect((yield* client.getPurchaseOrder({ poNo: po.poNo })).receipts).toEqual([]);

      // Sheet board 20% over is still refused, confirmed or not.
      const sheets = yield* client
        .receiveGoods({
          poNo: po.poNo,
          lines: [{ poLineId: sheetLine!.id, quantity: 120, acceptOverReceipt: true }],
        })
        .pipe(Effect.flip);
      expect(sheets._tag).toBe("OverReceiptRefused");

      // Confirmed, the rolls are received and the extra is flagged on the line and receipt.
      const grn = yield* client.receiveGoods({
        poNo: po.poNo,
        lines: [{ ...rollReceipt, acceptOverReceipt: true }],
      });
      expect(grn.lines[0]!.quantity).toBe(2950);
      expect(grn.lines[0]!.palletIds).toHaveLength(2);

      const order = yield* client.getPurchaseOrder({ poNo: po.poNo });
      expect(order.lines[0]!.receivedQty).toBe(2950);
      expect(order.lines[0]!.outstandingQty).toBe(0);
      expect(order.lines[1]!.receivedQty).toBe(0);
      expect(order.followUps).toHaveLength(1);
      const [over] = order.followUps;
      expect([over!.lineNo, over!.reason, over!.action, over!.quantity, over!.grnNo]).toEqual([
        1,
        "over_received",
        "ask_for_credit",
        950,
        grn.grnNo,
      ]);
      expect(over!.note).toBe(
        "2950 received against 2000 ordered, more than the 10% tolerance (whole rolls)",
      );
    }),
  );

  it.effect("lists a won partition's rolls and raises their PO in one action", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(PurchasingRpcs);
      const stock = yield* RpcTest.makeClient(StockRpcs);
      const supplierCode = yield* fixtures.supplier();
      const quote = yield* wonPartitionQuote;

      const needs = yield* client.rollNeeds({ quoteNo: quote.quoteNo });
      expect(needs.quoteReference).toBe(quote.reference);
      expect(needs.breakSeq).toBe(1);
      expect(needs.breaks.length).toBeGreaterThan(1);
      expect(needs.rolls.length).toBeGreaterThan(0);
      for (const roll of needs.rolls) {
        expect([36, 42, 48]).toContain(roll.rollWidthIn);
        expect(roll.lbs).toBe(Math.ceil(roll.msf * roll.lbPerMsf));
        expect(Math.abs(roll.tons - roll.lbs / 2000)).toBeLessThanOrEqual(0.0005 + 1e-9);
      }
      // A bigger break needs more chipboard.
      const bigger = yield* client.rollNeeds({ quoteNo: quote.quoteNo, breakSeq: 2 });
      const msf = (n: typeof needs) => n.rolls.reduce((s, r) => s + r.msf, 0);
      expect(msf(bigger)).toBeGreaterThan(msf(needs));

      const po = yield* client.raiseRollPurchaseOrder({
        quoteNo: quote.quoteNo,
        supplierCode,
        pricePerTon: 1000,
      });
      expect(po.type).toBe("board");
      expect(po.notes).toContain(`quote ${quote.reference}`);
      expect(po.lines).toHaveLength(needs.rolls.length);
      for (const [i, roll] of needs.rolls.entries()) {
        const line = po.lines[i]!;
        expect(line.priceBasis).toBe("per_ton");
        expect(line.quantity).toBe(roll.lbs);
        expect(line.price).toBe(1000);
        expect(line.worksOrderNo).toBeNull();
        expect(line.value).toBeCloseTo((roll.lbs / 2000) * 1000, 2);
        expect(line.rollWidthIn).toBe(roll.rollWidthIn);
      }

      // The roll parts now exist: the next look finds them and what is on order.
      const again = yield* client.rollNeeds({ quoteNo: quote.quoteNo });
      for (const roll of again.rolls) {
        expect(roll.partId).not.toBeNull();
        const part = yield* stock.getPart({ id: roll.partId! });
        expect(part.kind).toBe("roll");
        expect(roll.onOrderLbs).toBe(part.onOrder);
        expect(roll.onOrderLbs).toBeGreaterThanOrEqual(roll.lbs);
      }
    }),
  );

  it.effect("finds the rolls from the item a quote was converted to", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(PurchasingRpcs);
      const quotes = yield* RpcTest.makeClient(QuoteRpcs);
      const quote = yield* wonPartitionQuote;
      const converted = yield* quotes.convertQuote({ quoteNo: quote.quoteNo });
      const bySpec = yield* client.rollNeeds({ specNo: converted.specNo });
      expect(bySpec.quoteNo).toBe(quote.quoteNo);
      expect(bySpec.specNo).toBe(converted.specNo);
      expect(bySpec.rolls.length).toBeGreaterThan(0);
    }),
  );

  it.effect("refuses quotes that are not won or need no rolls", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(PurchasingRpcs);
      const quotes = yield* RpcTest.makeClient(QuoteRpcs);
      const customerCode = yield* fixtures.customer();
      const draft = yield* quotes.createQuote({ quoteType: "partition", customerCode });
      const notWon = yield* client.rollNeeds({ quoteNo: draft.quoteNo }).pipe(Effect.flip);
      expect(notWon._tag).toBe("InvalidState");

      const box = yield* quotes.createQuote({ quoteType: "slotted", customerCode });
      yield* win(box.quoteNo);
      const noRolls = yield* client.rollNeeds({ quoteNo: box.quoteNo }).pipe(Effect.flip);
      expect(noRolls._tag).toBe("InvalidState");

      const neither = yield* client.rollNeeds({}).pipe(Effect.flip);
      expect(neither._tag).toBe("ValidationFailed");
    }),
  );
});
