import { expect, layer } from "@effect/vitest";
import {
  DespatchRpcs,
  InvoiceRpcs,
  type IsoDate,
  QuoteRpcs,
  type QuoteTypeId,
  SalesOrderRpcs,
  SpecRpcs,
  STANDARD_PALLET,
} from "@rl-one/domain";
import { DEFAULT_SETTINGS } from "@rl-one/domain/quoting";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { DespatchHandlers } from "../src/despatch/handlers.ts";
import { InvoiceHandlers } from "../src/invoicing/handlers.ts";
import { QuoteHandlers } from "../src/quoting/handlers.ts";
import { SalesOrderHandlers } from "../src/sales/handlers.ts";
import { StockLedger } from "../src/shared/index.ts";
import { SpecHandlers } from "../src/specs/handlers.ts";
import { asRoles, fixtures, rolledBack, testLayer, zz } from "./support.ts";

/**
 * The pallet charge from quote to invoice (docs/quoting.md, "The pallet charge"), and the
 * one-time charges quoted to be confirmed. Made-up ZZ data and amounts.
 *
 * `quoting-quotes.test.ts` runs these after its own, as it does the conversions: both depend on
 * the shared quoting settings. Only the tests that change the pallet prices roll back, so no
 * other file sees them; the long ones commit, as a transaction held open would keep every other
 * file waiting for the next order, BOL or invoice number.
 */

const TestLive = testLayer(
  Layer.mergeAll(
    QuoteHandlers,
    SpecHandlers,
    SalesOrderHandlers,
    DespatchHandlers,
    InvoiceHandlers,
  ),
);

const dueOn = "2027-02-01" as IsoDate;

const clients = Effect.gen(function* () {
  return {
    quotes: yield* RpcTest.makeClient(QuoteRpcs),
    specs: yield* RpcTest.makeClient(SpecRpcs),
    orders: yield* RpcTest.makeClient(SalesOrderRpcs),
    despatches: yield* RpcTest.makeClient(DespatchRpcs),
    invoices: yield* RpcTest.makeClient(InvoiceRpcs),
  };
});

/** No approval, and the pallet prices given, inside the caller's rolled-back transaction. */
const settings = (
  palletPrices: ReadonlyArray<{
    name: string;
    size?: string;
    price: number | null;
    isDefault: boolean;
  }>,
) =>
  Effect.gen(function* () {
    const quotes = yield* RpcTest.makeClient(QuoteRpcs);
    yield* quotes.updateQuotingSettings({
      settings: { palletPrices, approval: { required: "off" } },
    });
  });

const STANDARD = { name: "Standard", price: 11, isDefault: true };
const OVERSIZE = { name: "Oversize", price: 30, isDefault: false };

/** A taxed customer, so its invoices can issue. */
const customer = Effect.gen(function* () {
  const taxCode = yield* fixtures.referenceCode("tax_code", zz("TX"), { ratePct: 5 });
  return yield* fixtures.customer(zz("C"), { taxCode });
});

/** An approved item of `customerCode`: `palletQty` a pallet at `palletPrice`. */
const item = (customerCode: string, palletPrice: number | null, palletQty = 100) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const spec = yield* fixtures.spec(customerCode);
    yield* sql`
      UPDATE spec_versions SET pallet_qty = ${palletQty}, pallet_price = ${palletPrice}::numeric
      WHERE id = ${spec.specVersionId}
    `.pipe(Effect.orDie);
    return { ...spec, specNo: spec.specNo as never };
  });

/** Stock pallets of `quantity` each for a part, free to ship. */
const stock = (partId: number, quantities: ReadonlyArray<number>) =>
  Effect.gen(function* () {
    const ledger = yield* StockLedger;
    const ids: Array<number> = [];
    for (const quantity of quantities) {
      ids.push(
        yield* ledger.receive({
          type: "production_receipt",
          partId,
          quantity,
          unitCost: 0.4,
          reference: "ZZ stock",
        }),
      );
    }
    return ids;
  });

const slotted: QuoteTypeId = "slotted";

/**
 * Holds the quoting settings and every item's versions until the caller's transaction ends, for
 * a test that changes all items at once: a row of another test file's it had to wait for, while
 * that file waited for one of these, would be a deadlock. It holds nothing while it waits, so
 * take it before anything else in the transaction, and make records before the transaction. It
 * waits in line for the versions, half a second at a time: with other files busy there may be no
 * moment when nobody is writing one, and those who come after it wait their turn.
 */
const holdItems = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* Effect.gen(function* () {
    yield* sql`SET LOCAL lock_timeout = '500ms'`;
    yield* sql`LOCK TABLE spec_versions IN EXCLUSIVE MODE`;
    yield* sql`SELECT id FROM quoting_settings WHERE id = 1 FOR UPDATE NOWAIT`;
    yield* sql`SET LOCAL lock_timeout TO DEFAULT`;
  }).pipe(
    sql.withTransaction,
    // Postgres does the waiting: the tests' own clock stands still.
    Effect.tapError(() => sql`SELECT pg_sleep(0.01)`),
    Effect.retry({ times: 200 }),
  );
});

export const palletChargeSuite = () =>
  layer(TestLive)("the pallet charge", (it) => {
    it.effect("starts a new quote at the default price, and leaves older quotes without one", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const { quotes } = yield* clients;
        const customerCode = (yield* customer) as never;

        // Shipped with no amounts: a new quote has no pallet charge until someone types one.
        yield* settings([{ ...STANDARD, price: null }]);
        const before = yield* quotes.createQuote({ quoteType: slotted, customerCode });
        expect(before.copy.palletPrice).toBeNull();

        // The shipped default is the standard pallet: 40 × 48 at $12 (Trello card 57).
        expect(DEFAULT_SETTINGS.palletPrices.find((p) => p.isDefault)).toMatchObject({
          size: STANDARD_PALLET.size,
          price: STANDARD_PALLET.price,
        });

        yield* settings([{ ...STANDARD, size: "40 × 48" }, OVERSIZE]);
        const created = yield* quotes.createQuote({ quoteType: slotted, customerCode });
        expect(created.copy.palletPrice).toBe(11);
        expect(created.copy.palletSize).toBe("40 × 48");
        // Its board is priced by hand: left to the price books, the workings name every book on
        // file, and other test files add some while this runs.
        const quote = yield* quotes.saveQuote({
          quoteNo: created.quoteNo,
          inputs: { ...(created.inputs as object), msfOverride: 100 },
        });
        // Every quote type takes it: it sits on the quote, not in the engine.
        const partition = yield* quotes.createQuote({ quoteType: "partition", customerCode });
        expect([partition.copy.palletPrice, partition.copy.palletSize]).toEqual([11, "40 × 48"]);
        const free = yield* quotes.saveQuote({ quoteNo: quote.quoteNo, copy: { palletPrice: 0 } });
        expect(free.copy.palletPrice).toBe(0);
        // A custom pallet: its own size and price.
        const typed = yield* quotes.saveQuote({
          quoteNo: quote.quoteNo,
          copy: { palletPrice: 17.5, palletSize: " 48 × 48 " },
        });
        expect(typed.copy.palletPrice).toBe(17.5);
        expect(typed.copy.palletSize).toBe("48 × 48");
        // Never in the price: the breaks are what they were.
        expect(typed.breaks).toEqual(quote.breaks);
        expect(typed.results).toEqual(quote.results);

        // A quote from before the charge: reopened, saved, sent and requoted, it gains none.
        const old = yield* quotes.saveQuote({ quoteNo: before.quoteNo, title: "ZZ old" });
        expect(old.copy.palletPrice).toBeNull();
        expect(old.copy.palletSize).toBe("");
        expect(old.breaks).toEqual(before.breaks);
        yield* sql`UPDATE quotes SET status = 'sent', sent_at = now() WHERE quote_no = ${old.quoteNo}`;
        const requoted = yield* quotes.requoteQuote({
          quoteNo: old.quoteNo,
          reason: "pricing",
          prices: "as_sent",
        });
        expect(requoted.copy.palletPrice).toBeNull();
        expect(requoted.breaks.map((b) => b.unitPrice)).toEqual(old.breaks.map((b) => b.unitPrice));

        // A copy and a requote of one that has it start at its own price.
        const copy = yield* quotes.duplicateQuote({ quoteNo: typed.quoteNo });
        expect(copy.copy.palletPrice).toBe(17.5);
        expect(copy.copy.palletSize).toBe("48 × 48");

        // It is a price: staff without prices.view get neither it nor the list.
        const hidden = yield* quotes
          .getQuote({ quoteNo: typed.quoteNo })
          .pipe(asRoles(["production"]));
        expect(hidden.copy.palletPrice).toBeNull();
        const setup = yield* quotes.getQuotingSetup().pipe(asRoles(["production"]));
        expect(setup.settings.palletPrices.map((p) => [p.name, p.price])).toEqual([
          ["Standard", null],
          ["Oversize", null],
        ]);
      }).pipe(rolledBack),
    );

    it.effect("refuses two defaults and two prices of one name", () =>
      Effect.gen(function* () {
        const quotes = yield* RpcTest.makeClient(QuoteRpcs);
        for (const palletPrices of [
          [STANDARD, { ...OVERSIZE, isDefault: true }],
          [STANDARD, { ...OVERSIZE, name: "standard" }],
        ]) {
          const error = yield* Effect.flip(
            quotes.updateQuotingSettings({ settings: { palletPrices } }),
          );
          expect(error._tag).toBe("ValidationFailed");
        }
      }).pipe(rolledBack),
    );

    it.effect(
      "applies the default pallet price to existing items (Trello card 123)",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const customerCode = yield* customer;

          // None, with a dead older version; free; another price, with a newer version with none;
          // and an archived item with none.
          const none = yield* item(customerCode, null);
          const free = yield* item(customerCode, 0);
          const other = yield* item(customerCode, 30);
          const archived = yield* item(customerCode, null);
          yield* sql`UPDATE specs SET archived = true WHERE id = ${archived.specId}`;
          const version = (specId: number, versionNo: number, status: string) =>
            sql<{ id: number }>`
            INSERT INTO spec_versions (spec_id, version_no, status, description)
            VALUES (${specId}, ${versionNo}, ${status}, 'ZZ version')
            RETURNING id
          `.pipe(Effect.map((rows) => rows[0]!.id));
          const dead = yield* version(none.specId, 2, "dead");
          const newer = yield* version(other.specId, 2, "pending");

          yield* Effect.gen(function* () {
            yield* holdItems;
            const { quotes } = yield* clients;
            yield* settings([STANDARD, OVERSIZE]);
            const priceOf = (versionId: number) =>
              sql<{ price: number | null }>`
            SELECT pallet_price::float8 AS price FROM spec_versions WHERE id = ${versionId}
          `.pipe(Effect.map((rows) => rows[0]!.price));

            // Other test files make items meanwhile: the counts include at least these.
            const counts = yield* quotes.countItemPalletCharges();
            expect([counts.price, counts.size]).toEqual([11, ""]);
            expect(counts.noCharge).toBeGreaterThanOrEqual(2);
            expect(counts.other).toBeGreaterThanOrEqual(1);

            // A price that is not the default's is refused, changing nothing.
            const stale = yield* Effect.flip(
              quotes.applyItemPalletCharge({ scope: "no_charge", price: 12 }),
            );
            expect(stale._tag).toBe("InvalidState");
            expect(yield* priceOf(none.specVersionId)).toBeNull();

            // Only items with no pallet charge: free and other prices stay.
            const some = yield* quotes.applyItemPalletCharge({ scope: "no_charge", price: 11 });
            expect(some.price).toBe(11);
            expect(some.items).toBeGreaterThanOrEqual(2);
            expect(some.versions).toBeGreaterThanOrEqual(2);
            expect(yield* priceOf(none.specVersionId)).toBe(11);
            expect(yield* priceOf(newer)).toBe(11);
            expect(yield* priceOf(free.specVersionId)).toBe(0);
            expect(yield* priceOf(other.specVersionId)).toBe(30);
            expect(yield* priceOf(dead)).toBeNull();
            expect(yield* priceOf(archived.specVersionId)).toBeNull();
            // The item's History records it.
            const [history] = yield* sql<{ changes: unknown }>`
          SELECT changes FROM change_history
          WHERE table_name = 'spec_versions' AND record_id = ${String(none.specVersionId)}
            AND action = 'update'
          ORDER BY id DESC LIMIT 1
        `;
            expect(history?.changes).toMatchObject({ pallet_price: [null, 11] });

            // All items: free and other prices take it too.
            yield* quotes.applyItemPalletCharge({ scope: "all", price: 11 });
            expect(yield* priceOf(free.specVersionId)).toBe(11);
            expect(yield* priceOf(other.specVersionId)).toBe(11);
            expect(yield* priceOf(dead)).toBeNull();
            expect(yield* priceOf(archived.specVersionId)).toBeNull();
            const after = yield* quotes.countItemPalletCharges();
            expect(after.standard).toBeGreaterThanOrEqual(3);

            // A default with no price has nothing to apply.
            yield* settings([{ ...STANDARD, price: null }]);
            const unpriced = yield* Effect.flip(
              quotes.applyItemPalletCharge({ scope: "all", price: 11 }),
            );
            expect(unpriced._tag).toBe("InvalidState");
            // Changing items is for managers and admins.
            const refused = yield* Effect.flip(
              quotes
                .applyItemPalletCharge({ scope: "all", price: 11 })
                .pipe(asRoles(["estimating"])),
            );
            expect(refused._tag).toBe("Forbidden");
          }).pipe(rolledBack);
        }),
      30_000,
    );

    it.effect(
      "goes from the quote to the item, the order and each despatch's invoice",
      () =>
        Effect.gen(function* () {
          const { quotes, specs, orders, despatches, invoices } = yield* clients;
          const customerCode = (yield* customer) as never;
          const created = yield* quotes.createQuote({ quoteType: slotted, customerCode });
          yield* quotes.saveQuote({
            quoteNo: created.quoteNo,
            inputs: {
              ...(created.inputs as object),
              msfOverride: 100,
              print: { colours: 1, coverage: 20, plateCost: 80, toConfirm: true },
              oneTimeCharges: [
                { label: "ZZ tooling", amount: 0, toConfirm: true },
                { label: "Cutting die", amount: 45 },
              ],
              columns: { mode: "qty", values: [1000, 2000] },
            },
            copy: { palletPrice: 30 },
          });

          const preview = yield* quotes.previewQuoteConversion({ quoteNo: created.quoteNo });
          expect(preview.unconfirmedCharges).toEqual([
            { key: "plates", label: "Printing plates" },
            { key: "extra0", label: "ZZ tooling" },
          ]);
          const won = yield* quotes.convertQuote({
            quoteNo: created.quoteNo,
            boughtIn: "receive_to_stock",
            palletQty: 300,
            confirmedCharges: { plates: 95 },
            order: { breakSeq: 1, quantity: 1000, requiredDate: dueOn },
          });
          const spec = yield* specs.getSpec({ specNo: won.specNo });
          expect(spec.palletPrice).toBe(30);
          expect(spec.palletQty).toBe(300);
          // The plates were priced on converting; the tooling nobody priced is not charged.
          expect(spec.charges.map((c) => [c.description, c.price])).toEqual([
            ["Printing plates", 95],
            ["Cutting die", 45],
          ]);
          expect(spec.internalNotes).toContain(
            "Quoted to be confirmed, not charged yet: ZZ tooling",
          );

          const order = yield* orders.getSalesOrder({ orderNo: won.salesOrderNo! });
          expect(order.lines[0]).toMatchObject({ palletPrice: 30, palletQty: 300 });
          // Its own line on the invoice: never a one-time order charge too, which would bill twice.
          expect(order.charges.map((c) => c.description)).toEqual([
            "Printing plates",
            "Cutting die",
          ]);
          const ack = yield* orders.getOrderAcknowledgement({ orderNo: order.orderNo });
          expect(ack.lines[0]).toMatchObject({ palletPrice: 30, palletQty: 300, quantity: 1000 });
          // An estimate: the total is the goods and the one-time charges.
          expect(ack.total).toBeCloseTo((ack.lines[0]!.lineValue ?? 0) + 140, 2);

          // The item's price changes for later orders; this one keeps its own.
          yield* specs.setSpecPalletPrice({ specNo: won.specNo, palletPrice: 40 });
          const line = order.lines[0]!;
          const same = yield* orders.getSalesOrder({ orderNo: order.orderNo });
          expect(same.lines[0]?.palletPrice).toBe(30);

          // Two part shipments, each billed its own pallets.
          yield* stock(line.partId, [400, 400, 400]);
          const shipment = {
            customerCode,
            lines: [{ salesOrderLineId: line.id, quantity: 600 }],
          };
          // It gives up when another file's test holds the BOL number for a while: ask again.
          const foreseen = yield* despatches
            .previewDespatchInvoice(shipment)
            .pipe(Effect.repeat({ until: (shown) => shown.goodsTotal !== null, times: 10 }));
          const first = yield* despatches.createDespatch(shipment);
          const firstInvoice = yield* invoices.getInvoice({ invoiceNo: first.invoiceNo! });
          // Create BOL shows the invoice's own figure before it ships, pallets and charges in it.
          expect(foreseen).toMatchObject({
            goodsTotal: firstInvoice.goodsTotal,
            palletTotal: 60,
            currencyCode: "CAD",
          });
          // More than the order may ship: there is no invoice to tell of.
          expect(
            yield* despatches.previewDespatchInvoice({
              customerCode,
              lines: [{ salesOrderLineId: line.id, quantity: 90_000 }],
            }),
          ).toMatchObject({ goodsTotal: null });
          const palletLines = (i: typeof firstInvoice) =>
            i.lines.filter((l) => l.description === "Pallets");
          expect(palletLines(firstInvoice)).toMatchObject([
            {
              quantity: 2,
              price: 30,
              goodsValue: 60,
              taxValue: 3,
              isCharge: true,
              orderNo: order.orderNo,
              salesOrderChargeId: null,
            },
          ]);
          expect(firstInvoice.chargesTotal).toBe(60 + 140);

          const second = yield* despatches.createDespatch({
            customerCode,
            lines: [{ salesOrderLineId: line.id, quantity: 400, palletCount: 3 }],
          });
          const secondInvoice = yield* invoices.getInvoice({ invoiceNo: second.invoiceNo! });
          expect(palletLines(secondInvoice)).toMatchObject([{ quantity: 3, goodsValue: 90 }]);
          expect(secondInvoice.chargesTotal).toBe(90);

          // Staff correct the count while it is pending; a goods line's quantity stays shipped.
          const pallets = palletLines(secondInvoice)[0]!;
          const corrected = yield* invoices.updatePendingInvoice({
            invoiceNo: secondInvoice.invoiceNo,
            lines: [{ invoiceLineId: pallets.id, quantity: 1 }],
          });
          expect(palletLines(corrected)).toMatchObject([
            { quantity: 1, price: 30, goodsValue: 30, taxValue: 1.5 },
          ]);
          expect(corrected.chargesTotal).toBe(30);
          expect(corrected.goodsTotal).toBeCloseTo(secondInvoice.goodsTotal! - 60, 2);
          const refused = yield* Effect.flip(
            invoices.updatePendingInvoice({
              invoiceNo: secondInvoice.invoiceNo,
              lines: [{ invoiceLineId: secondInvoice.lines[0]!.id, quantity: 1 }],
            }),
          );
          expect(refused._tag).toBe("ValidationFailed");

          // Cancelled, its invoice is void and the next despatch bills the pallets it uses.
          yield* despatches.cancelDespatch({ despatchNo: second.despatchNo, reason: "ZZ wrong" });
          const voided = yield* invoices.getInvoice({ invoiceNo: secondInvoice.invoiceNo });
          expect(voided.status).toBe("void");
          const again = yield* despatches.createDespatch({
            customerCode,
            lines: [{ salesOrderLineId: line.id, quantity: 400, palletCount: 2 }],
          });
          const againInvoice = yield* invoices.getInvoice({ invoiceNo: again.invoiceNo! });
          expect(palletLines(againInvoice)).toMatchObject([{ quantity: 2, goodsValue: 60 }]);

          // Credited like any charge.
          yield* invoices.issueInvoices({ invoiceNos: [againInvoice.invoiceNo] });
          const credit = yield* invoices.createCreditNote({
            invoiceNo: againInvoice.invoiceNo,
            narrative: "ZZ one pallet back",
            goodsBack: "not_returned",
            lines: [{ invoiceLineId: palletLines(againInvoice)[0]!.id, quantity: 1 }],
          });
          expect(credit.lines).toMatchObject([
            { description: "Pallets", quantity: 1, goodsValue: 30, isCharge: true },
          ]);
        }),
      60_000,
    );

    it.effect("is kept by new versions and copies, and by a requote that says nothing of it", () =>
      Effect.gen(function* () {
        const { quotes, specs } = yield* clients;
        const customerCode = yield* customer;
        const { specNo } = yield* item(customerCode, 25);
        const next = yield* specs.raiseSpecVersion({ specNo, versionReason: "ZZ" });
        expect(next.palletPrice).toBe(25);
        const copy = yield* specs.cloneSpec({ specNo });
        expect(copy.palletPrice).toBe(25);
        // An edit of the design leaves it alone.
        const edited = yield* specs.updateSpecVersion({ specNo: copy.specNo, description: "ZZ" });
        expect(edited.palletPrice).toBe(25);

        const hidden = yield* specs.getSpec({ specNo }).pipe(asRoles(["production"]));
        expect(hidden.palletPrice).toBeNull();
        const refused = yield* Effect.flip(
          specs.setSpecPalletPrice({ specNo, palletPrice: 1 }).pipe(asRoles(["production"])),
        );
        expect(refused._tag).toBe("Forbidden");

        // Quoted with no charge, then the item was given one: its requote keeps the item's.
        const quote = yield* quotes.createQuote({
          quoteType: slotted,
          customerCode: customerCode as never,
        });
        yield* quotes.saveQuote({
          quoteNo: quote.quoteNo,
          inputs: { ...(quote.inputs as object), msfOverride: 100 },
          copy: { palletPrice: null },
        });
        const won = yield* quotes.convertQuote({
          quoteNo: quote.quoteNo,
          boughtIn: "receive_to_stock",
        });
        yield* specs.setSpecPalletPrice({ specNo: won.specNo, palletPrice: 14 });
        const requote = yield* quotes.requoteQuote({
          quoteNo: quote.quoteNo,
          reason: "pricing",
          prices: "today",
        });
        expect(requote.copy.palletPrice).toBeNull();
        const again = yield* quotes.convertQuote({
          quoteNo: requote.quoteNo,
          boughtIn: "receive_to_stock",
        });
        expect(again.specNo).toBe(won.specNo);
        expect((yield* specs.getSpec({ specNo: won.specNo })).palletPrice).toBe(14);
      }),
    );

    it.effect("bills no charge for items without one, free pallets, or lines not invoiced", () =>
      Effect.gen(function* () {
        const { orders, despatches, invoices } = yield* clients;
        const customerCode = yield* customer;
        for (const palletPrice of [null, 0]) {
          const { specNo } = yield* item(customerCode, palletPrice);
          const { line } = yield* orders.createOrderFromSpec({ specNo, quantity: 500, dueOn });
          expect(line.palletPrice).toBe(palletPrice);
          yield* stock(line.partId, [500]);
          const despatch = yield* despatches.createDespatch({
            customerCode: customerCode as never,
            lines: [{ salesOrderLineId: line.id, quantity: 500, palletCount: 5 }],
          });
          const invoice = yield* invoices.getInvoice({ invoiceNo: despatch.invoiceNo! });
          expect(invoice.lines).toHaveLength(1);
        }
        const { specNo } = yield* item(customerCode, 11);
        const { line } = yield* orders.createOrderFromSpec({
          specNo,
          quantity: 500,
          dueOn,
          orderType: "works_only",
        });
        yield* stock(line.partId, [500]);
        const despatch = yield* despatches.createDespatch({
          customerCode: customerCode as never,
          lines: [{ salesOrderLineId: line.id, quantity: 500, palletCount: 5 }],
        });
        expect(despatch.invoiceNo).toBeNull();
      }),
    );

    it.effect("bills a pallet several lines share once, and each order's pallets on its own", () =>
      Effect.gen(function* () {
        const { orders, despatches, invoices } = yield* clients;
        const customerCode = yield* customer;
        const small = yield* item(customerCode, 11);
        const large = yield* item(customerCode, 30);
        const one = yield* orders.createOrderFromSpec({
          specNo: small.specNo,
          quantity: 500,
          dueOn,
        });
        const two = yield* orders.createOrderFromSpec({
          specNo: large.specNo,
          quantity: 500,
          dueOn,
          orderNo: one.order.orderNo,
        });
        // Another order at the first item's price.
        const three = yield* orders.createOrderFromSpec({
          specNo: small.specNo,
          quantity: 500,
          dueOn,
        });
        yield* stock(one.line.partId, [1000]);
        yield* stock(two.line.partId, [500]);
        // 2 + 2 + 1 pallets by line, but the load went on 4: two lines share one.
        const despatch = yield* despatches.createDespatch({
          customerCode: customerCode as never,
          palletCount: 4,
          lines: [
            { salesOrderLineId: one.line.id, quantity: 500, palletCount: 2 },
            { salesOrderLineId: two.line.id, quantity: 500, palletCount: 2 },
            { salesOrderLineId: three.line.id, quantity: 500, palletCount: 1 },
          ],
        });
        const invoice = yield* invoices.getInvoice({ invoiceNo: despatch.invoiceNo! });
        const pallets = invoice.lines.filter((l) => l.isCharge);
        expect(pallets.reduce((n, l) => n + l.quantity, 0)).toBe(4);
        expect(pallets.map((l) => [l.orderNo, l.quantity, l.price])).toEqual([
          [one.order.orderNo, 2, 11],
          [one.order.orderNo, 2, 30],
        ]);
        // The charges stand apart from the goods, with one gap above the first.
        expect(pallets.map((l) => l.spaceBefore)).toEqual([true, false]);
      }),
    );

    it.effect("counts a line's stock pallets where the shipper typed only the others'", () =>
      Effect.gen(function* () {
        const { orders, despatches, invoices } = yield* clients;
        const customerCode = yield* customer;
        const small = yield* item(customerCode, 12);
        const large = yield* item(customerCode, 30);
        const one = yield* orders.createOrderFromSpec({
          specNo: small.specNo,
          quantity: 1000,
          dueOn,
        });
        const two = yield* orders.createOrderFromSpec({
          specNo: large.specNo,
          quantity: 1000,
          dueOn,
          orderNo: one.order.orderNo,
        });
        const lines = [one.line, two.line];
        // Each shipment takes two stock pallets of each item; one line's count is left blank.
        for (const typed of [0, 1]) {
          for (const line of lines) yield* stock(line.partId, [250, 250]);
          const despatch = yield* despatches.createDespatch({
            customerCode: customerCode as never,
            lines: lines.map((line, i) => ({
              salesOrderLineId: line.id,
              quantity: 500,
              ...(i === typed ? { palletCount: 3 } : {}),
            })),
          });
          expect(despatch.palletCount).toBe(5);
          const invoice = yield* invoices.getInvoice({ invoiceNo: despatch.invoiceNo! });
          expect(invoice.lines.filter((l) => l.isCharge).map((l) => [l.quantity, l.price])).toEqual(
            [
              [typed === 0 ? 3 : 2, 12],
              [typed === 1 ? 3 : 2, 30],
            ],
          );
        }
      }),
    );

    it.effect("can be changed on the line, which marks a sent acknowledgement out of date", () =>
      Effect.gen(function* () {
        const { orders } = yield* clients;
        const customerCode = yield* customer;
        const { specNo } = yield* item(customerCode, 11);
        const { order, line } = yield* orders.createOrderFromSpec({ specNo, quantity: 500, dueOn });
        yield* orders.markOrderAcknowledgementSent({ orderNo: order.orderNo });
        expect((yield* orders.getSalesOrder({ orderNo: order.orderNo })).ackChangedSinceSent).toBe(
          false,
        );
        const changed = yield* orders.updateOrderLine({ lineId: line.id, palletPrice: 18 });
        expect(changed.palletPrice).toBe(18);
        expect((yield* orders.getSalesOrder({ orderNo: order.orderNo })).ackChangedSinceSent).toBe(
          true,
        );
        const refused = yield* Effect.flip(
          orders.updateOrderLine({ lineId: line.id, palletPrice: 1 }).pipe(asRoles(["production"])),
        );
        expect(refused._tag).toBe("Forbidden");
      }),
    );
  });
