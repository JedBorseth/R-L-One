import { expect, layer } from "@effect/vitest";
import {
  EstimatingRpcs,
  type IsoDate,
  KitRpcs,
  PurchaseInvoiceRpcs,
  type PurchaseOrder,
  PurchasingRpcs,
  QuoteRpcs,
  RollStockRpcs,
  SalesOrderRpcs,
  StockBoardRpcs,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { EstimatingHandlers } from "../src/estimating/handlers.ts";
import { KitHandlers } from "../src/kits/handlers.ts";
import { PurchasingHandlers } from "../src/purchasing/handlers.ts";
import { PurchaseInvoiceHandlers } from "../src/purchasing/invoiceHandlers.ts";
import { StockBoardHandlers } from "../src/purchasing/stockBoardHandlers.ts";
import { QuoteHandlers } from "../src/quoting/handlers.ts";
import { SalesOrderHandlers } from "../src/sales/handlers.ts";
import { RollStockHandlers } from "../src/stock/rollStockHandlers.ts";
import { fixtures, freeEct, rolledBack, testLayer, zz } from "./support.ts";

/**
 * Buying in US and Canadian dollars (docs/departures.md, "Buying in US dollars"), at C$1.38 to
 * the US dollar: a PO costs what its price comes to in Canadian dollars, whichever currency the
 * price or the PO is in. Made-up ZZ data and prices.
 */

const RATE = 1.38;

/** The bank's rate, until the transaction is rolled back. */
const exchangeRate = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* fixtures.referenceCode("currency", "USD");
  yield* fixtures.referenceCode("location", "WHSE");
  yield* sql`
    INSERT INTO fx_rates (rate_date, rate) VALUES (current_date, ${RATE})
    ON CONFLICT (rate_date) DO UPDATE SET rate = ${RATE}
  `.pipe(Effect.orDie);
});

const supplierIn = (currency: "CAD" | "USD") =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const code = yield* fixtures.supplier();
    yield* sql`UPDATE suppliers SET currency_code = ${currency} WHERE code = ${code}`.pipe(
      Effect.orDie,
    );
    return code;
  });

/** One price per MSF for a grade, any area; with no currency, in the supplier's own. */
const priceOnFile = (
  supplierCode: string,
  materialId: number,
  pricePerMsf: number,
  currencyCode?: "CAD" | "USD",
) =>
  Effect.gen(function* () {
    const estimating = yield* RpcTest.makeClient(EstimatingRpcs);
    return yield* estimating.upsertSupplierMaterial({
      supplierCode,
      materialId,
      bands: [{ fromFt2: 0, toFt2: 999_999, pricePerMsf }],
      ...(currencyCode === undefined ? {} : { currencyCode }),
    });
  });

/** An open job for `boxes` boxes cut two from a 40" x 48" sheet (13 1/3 ft2) of the grade. */
const jobOn = (supplierMaterialId: number, boxes: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const customer = yield* fixtures.customer();
    const { specVersionId } = yield* fixtures.spec(customer);
    yield* sql`
      UPDATE spec_versions
      SET supplier_material_id = ${supplierMaterialId}, number_out_deckle = 2,
          trim_deckle_16ths = 16, blank_width_16ths = 312, blank_length_16ths = 768
      WHERE id = ${specVersionId}
    `;
    const partId = yield* fixtures.finishedPart(specVersionId, customer);
    const [job] = yield* sql<{ woNo: number }>`
      INSERT INTO works_orders (wo_no, part_id, quantity, due_on)
      VALUES (next_number('sales_order'), ${partId}, ${boxes}, current_date + 14)
      RETURNING wo_no AS "woNo"
    `;
    return job!.woNo;
  }).pipe(Effect.orDie);

/** Canadian dollars for one unit of a PO's money, and what the whole PO comes to in them. */
const rateOf = (po: PurchaseOrder) => (po.currencyCode === "CAD" ? 1 : (po.exchangeRate ?? RATE));
const inCad = (po: PurchaseOrder) => po.totalValue! * rateOf(po);

const TestLive = testLayer(
  Layer.mergeAll(
    EstimatingHandlers,
    KitHandlers,
    PurchaseInvoiceHandlers,
    PurchasingHandlers,
    QuoteHandlers,
    RollStockHandlers,
    SalesOrderHandlers,
    StockBoardHandlers,
  ),
);

layer(TestLive)("board POs in the price's own money", (it) => {
  it.effect("a US supplier's board for a job costs what its price on file says", () =>
    rolledBack(
      Effect.gen(function* () {
        const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
        const invoices = yield* RpcTest.makeClient(PurchaseInvoiceRpcs);
        yield* exchangeRate;
        const supplierCode = yield* supplierIn("USD");
        const { materialId } = yield* fixtures.boardPart(zz("G"));
        // No currency given: the price is in the supplier's own.
        const price = yield* priceOnFile(supplierCode, materialId, 80);
        expect(price.currencyCode).toBe("USD");
        const worksOrderNo = yield* jobOn(price.id, 1500);

        // 750 sheets of 13 1/3 ft2 = 10 MSF.
        const [po] = yield* purchasing.raiseJobBoardPurchaseOrders({
          lines: [{ worksOrderNo, supplierCode, quantity: 750 }],
        });
        expect(inCad(po!)).toBeCloseTo(10 * 80 * RATE, 0);
        // And goes into stock at that.
        yield* purchasing.receiveGoods({
          poNo: po!.poNo,
          lines: [{ poLineId: po!.lines[0]!.id, quantity: 750 }],
        });
        const [received] = yield* invoices.listUnallocatedReceipts({ poNo: po!.poNo });
        expect(received!.homeValue).toBeCloseTo(10 * 80 * RATE, 0);
      }),
    ),
  );

  it.effect("a US$ price from a Canadian supplier is not ordered as Canadian dollars", () =>
    rolledBack(
      Effect.gen(function* () {
        const stockBoard = yield* RpcTest.makeClient(StockBoardRpcs);
        yield* exchangeRate;
        const { materialId, partId } = yield* fixtures.boardPart(zz("G"), 768, 1536);
        // 48" x 96" = 32 ft2: 1,000 sheets are 32 MSF. A price in the supplier's own currency.
        const own = yield* supplierIn("CAD");
        yield* priceOnFile(own, materialId, 100, "CAD");
        const [ownPo] = yield* stockBoard.raiseStockBoardPurchaseOrders({
          lines: [{ partId, supplierCode: own, quantity: 1000 }],
        });
        expect(inCad(ownPo!)).toBe(3200);

        // US$100 is C$138.
        const mixed = yield* supplierIn("CAD");
        yield* priceOnFile(mixed, materialId, 100, "USD");
        const [mixedPo] = yield* stockBoard.raiseStockBoardPurchaseOrders({
          lines: [{ partId, supplierCode: mixed, quantity: 1000 }],
        });
        expect(inCad(mixedPo!)).toBeCloseTo(4416, 0);
      }),
    ),
  );

  it.effect("a hand-raised line with no price typed takes the price on file in its own money", () =>
    rolledBack(
      Effect.gen(function* () {
        const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
        yield* exchangeRate;
        const { materialId, partId } = yield* fixtures.boardPart(zz("G"), 768, 1536);
        const supplierCode = yield* supplierIn("USD");
        yield* priceOnFile(supplierCode, materialId, 110.4, "CAD");
        const po = yield* purchasing.createPurchaseOrder({
          type: "board",
          supplierCode,
          lines: [{ partId, quantity: 1000 }],
        });
        // C$110.40 a thousand ft2 (US$80), 32 MSF.
        expect(po).toMatchObject({ currencyCode: "USD", totalValue: 2560 });

        // At the PO's own rate when the buyer typed one: US$92 at 1.20.
        const typed = yield* purchasing.createPurchaseOrder({
          type: "board",
          supplierCode,
          exchangeRate: 1.2,
          lines: [{ partId, quantity: 1000 }],
        });
        expect(typed).toMatchObject({ exchangeRate: 1.2, totalValue: 2944 });
      }),
    ),
  );

  it.effect("a US supplier priced from its US$ price book is ordered at the book's price", () =>
    rolledBack(
      Effect.gen(function* () {
        const quotes = yield* RpcTest.makeClient(QuoteRpcs);
        const estimating = yield* RpcTest.makeClient(EstimatingRpcs);
        const stockBoard = yield* RpcTest.makeClient(StockBoardRpcs);
        yield* exchangeRate;
        const ect = yield* freeEct;
        const { materialId, partId } = yield* fixtures.boardPart(`ECT ${ect} C`, 768, 1536);
        const supplierCode = yield* supplierIn("USD");
        yield* estimating.upsertSupplierMaterial({ supplierCode, materialId });
        const code = zz("PB");
        yield* quotes.upsertPriceBook({
          code,
          name: `ZZ mill ${code}`,
          supplierCode,
          currency: "USD",
          body: {
            notes: "ZZ test list",
            tiers: [{ key: "t1", label: "Any", minMsf: 0 }],
            grades: [
              {
                id: "g1",
                key: `ECT${ect}`,
                label: `ZZ ${ect}`,
                wall: "SW",
                flutes: ["C"],
                liner: "kraft",
                top: "35",
                mediums: 1,
                prices: [100],
              },
            ],
            adders: [],
            surcharges: [],
            sizeAdders: [],
            setup: [],
          },
        });
        const [po] = yield* stockBoard.raiseStockBoardPurchaseOrders({
          lines: [{ partId, supplierCode, quantity: 1000 }],
        });
        // US$100/MSF for 32 MSF.
        expect(inCad(po!) / RATE).toBeCloseTo(3200, 0);
      }),
    ),
  );
});

layer(TestLive)("the cheapest board supplier across currencies", (it) => {
  it.effect(
    "stock sheets are proposed from the supplier that is cheapest in Canadian dollars",
    () =>
      rolledBack(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const stockBoard = yield* RpcTest.makeClient(StockBoardRpcs);
          yield* exchangeRate;
          const american = yield* supplierIn("USD");
          const canadian = yield* supplierIn("CAD");
          /** A size never ordered before, 1,000 short of its minimum, US$60 against C$`cad`. */
          const proposedFrom = (cad: number) =>
            Effect.gen(function* () {
              const { materialId, partId } = yield* fixtures.boardPart(zz("G"));
              yield* sql`UPDATE parts SET min_stock = 1000 WHERE id = ${partId}`;
              yield* priceOnFile(american, materialId, 60, "USD");
              yield* priceOnFile(canadian, materialId, cad, "CAD");
              const line = (yield* stockBoard.listStockBoard({})).find((l) => l.partId === partId);
              return line!.supplierCode;
            });
          // US$60 is C$82.80: dearer than C$75, cheaper than C$90.
          expect(yield* proposedFrom(90)).toBe(american);
          expect(yield* proposedFrom(75)).toBe(canadian);
        }),
      ),
  );

  it.effect("Board to order does not call a dearer US supplier the cheaper one", () =>
    rolledBack(
      Effect.gen(function* () {
        const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
        yield* exchangeRate;
        const american = yield* supplierIn("USD");
        const canadian = yield* supplierIn("CAD");
        /** The cheaper supplier named for a 10 MSF job at C$75, against US$`usd`. */
        const cheaper = (usd: number) =>
          Effect.gen(function* () {
            const { materialId } = yield* fixtures.boardPart(zz("G"));
            yield* priceOnFile(american, materialId, usd, "USD");
            const price = yield* priceOnFile(canadian, materialId, 75, "CAD");
            const woNo = yield* jobOn(price.id, 1500);
            const proposal = (yield* purchasing.listJobBoardProposals({})).find(
              (p) => p.worksOrderNo === woNo,
            )!;
            expect(proposal).toMatchObject({ supplierCode: canadian, value: 750 });
            return proposal.hints.find((h) => h.kind === "cheaper_supplier") ?? null;
          });
        // US$60 is C$82.80, so C$828 against C$750.
        expect(yield* cheaper(60)).toBeNull();
        // US$50 is C$69: C$690, C$60 less.
        const hint = yield* cheaper(50);
        expect(hint?.supplierCode).toBe(american);
        expect(hint?.saving).toBeCloseTo(60, 1);
      }),
    ),
  );
});

layer(TestLive)("Canadian costs on a US supplier's PO", (it) => {
  it.effect("a kit's bought-in part is ordered at what the kit is costed at", () =>
    rolledBack(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const kits = yield* RpcTest.makeClient(KitRpcs);
        const orders = yield* RpcTest.makeClient(SalesOrderRpcs);
        const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
        yield* exchangeRate;
        /** A kit of one $1.38 part, 1,000 ordered: what the kits are costed at, and the PO. */
        const buy = (supplierCode: string) =>
          Effect.gen(function* () {
            const kit = yield* fixtures.spec(yield* fixtures.customer(), { status: "pending" });
            const [part] = yield* sql<{ id: number }>`
              INSERT INTO parts (part_no, kind, description)
              VALUES (${zz("P")}, 'other', 'ZZ foam insert') RETURNING id
            `;
            const costed = yield* kits.setSpecComponents({
              specNo: kit.specNo,
              components: [
                { componentPartId: part!.id, qtyPerKit: 1, supplierCode, unitCost: 1.38 },
              ],
            });
            const each = costed.costs.find((c) => c.quantity === 1000)!.componentsEach;
            yield* sql`
              UPDATE spec_versions SET status = 'approved' WHERE id = ${kit.specVersionId}
            `;
            const { line } = yield* orders.createOrderFromSpec({
              specNo: kit.specNo,
              quantity: 1000,
              price: 9,
              dueOn: "2033-04-01" as IsoDate,
            });
            const [po] = yield* purchasing.raiseKitPartPurchaseOrders({
              lines: [
                { kitWoNo: line.worksOrderNo!, partId: part!.id, supplierCode, quantity: 1000 },
              ],
            });
            return { kitCost: 1000 * each, poCost: po!.totalValue! * rateOf(po!) };
          });
        const canadian = yield* buy(yield* supplierIn("CAD"));
        expect(canadian).toEqual({ kitCost: 1380, poCost: 1380 });
        const american = yield* buy(yield* supplierIn("USD"));
        expect(american.poCost).toBeCloseTo(american.kitCost, 0);
      }),
    ),
  );

  it.effect("a won partition's chipboard rolls are ordered at the quote's price a ton", () =>
    rolledBack(
      Effect.gen(function* () {
        const quotes = yield* RpcTest.makeClient(QuoteRpcs);
        const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
        yield* exchangeRate;
        yield* quotes.updateQuotingSettings({
          settings: {
            approval: { required: "off", approvers: [], autoApproveUnder: 0, minMarginPct: 0 },
          },
        });
        yield* quotes.setQuotingRates({
          ratesKey: "partition",
          value: { chipRoll: { perTon: 690 } },
        });
        const quote = yield* quotes.createQuote({
          quoteType: "partition",
          customerCode: yield* fixtures.customer(),
          title: `ZZ ${zz()}`,
        });
        yield* quotes.setQuoteStatus({ quoteNo: quote.quoteNo, status: "won" });
        const perTonFrom = (supplierCode: string) =>
          purchasing
            .raiseRollPurchaseOrder({ quoteNo: quote.quoteNo, supplierCode })
            .pipe(Effect.map((po) => po.lines[0]!.price! * rateOf(po)));
        expect(yield* perTonFrom(yield* supplierIn("CAD"))).toBe(690);
        // US$500 a ton, not US$690.
        expect(yield* perTonFrom(yield* supplierIn("USD"))).toBeCloseTo(690, 0);
      }),
    ),
  );

  it.effect("a truck of rolls takes the last price paid in the money it was paid in", () =>
    rolledBack(
      Effect.gen(function* () {
        const rolls = yield* RpcTest.makeClient(RollStockRpcs);
        const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
        yield* exchangeRate;
        const canadian = yield* supplierIn("CAD");
        const grade = zz("G");
        yield* rolls.upsertRollGrade({
          code: grade,
          lbPerMsf: 125,
          supplierCode: canadian,
          widths: [{ widthIn: 42, minRolls: 0, rollLbs: 2000 }],
        });
        const truck = (pricePerTon?: number) =>
          rolls.raiseRollStockOrder({
            supplierCode: canadian,
            lines: [{ grade, widthIn: 42, rolls: 1 }],
            ...(pricePerTon === undefined ? {} : { pricePerTon }),
          });
        const first = yield* truck(800);
        const again = yield* truck();
        expect(again.lines[0]!.price).toBe(800);

        // A roll bought from a US mill at US$600 a ton: C$828.
        const american = yield* purchasing.createPurchaseOrder({
          type: "board",
          supplierCode: yield* supplierIn("USD"),
          lines: [{ partId: first.lines[0]!.partId!, quantity: 2000, price: 600 }],
        });
        expect(american).toMatchObject({ currencyCode: "USD", totalValue: 600 });
        const po = yield* truck();
        expect(po.lines[0]!.price! * rateOf(po)).toBeCloseTo(828, 0);
      }),
    ),
  );
});
