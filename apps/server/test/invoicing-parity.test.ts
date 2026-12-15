import { expect, layer } from "@effect/vitest";
import type { IsoDate } from "@rl-one/domain";
import { CompanyRpcs, DespatchRpcs, InvoiceRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { CompanyHandlers } from "../src/company/handlers.ts";
import { DespatchHandlers } from "../src/despatch/handlers.ts";
import { InvoiceHandlers } from "../src/invoicing/handlers.ts";
import { Sequences, StockLedger } from "../src/shared/index.ts";
import { fixtures, testLayer, zz } from "./support.ts";

const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));

/** A customer on a 13% tax code, with an email for invoices. */
const customer = () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const taxCode = yield* fixtures.referenceCode("tax_code", zz("TX"), { ratePct: 13 });
    const customerCode = yield* fixtures.customer(zz("C"), { taxCode });
    yield* sql`
      UPDATE customers SET email = 'ap@zz.example', email_invoices = true
      WHERE code = ${customerCode}
    `;
    return { customerCode, taxCode };
  });

/** A sales order of one line: 400 of a new spec part at 2.50 each. */
const order = (customerCode: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const { specVersionId } = yield* fixtures.spec(customerCode);
    const partId = yield* fixtures.finishedPart(specVersionId, customerCode);
    const orderNo = yield* (yield* Sequences).next("sales_order");
    yield* sql`INSERT INTO sales_orders (order_no, customer_code) VALUES (${orderNo}, ${customerCode})`;
    const [line] = yield* sql`
      INSERT INTO sales_order_lines (order_no, line_no, part_id, order_type, quantity, price, due_on)
      VALUES (${orderNo}, 1, ${partId}, 'sales_only', 400, 2.5, '2026-12-01')
      RETURNING id
    `.pipe(Effect.flatMap(decodeIds));
    return { orderNo, partId, specVersionId, lineId: line!.id };
  }).pipe(Effect.orDie);

layer(testLayer(Layer.mergeAll(DespatchHandlers, InvoiceHandlers, CompanyHandlers)))(
  "invoicing parity",
  (it) => {
    it.effect("defaults a manual invoice line from the spec break or the customer price", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const client = yield* RpcTest.makeClient(InvoiceRpcs);
        const { customerCode } = yield* customer();
        const { partId } = yield* order(customerCode);

        // The spec quotes 500 at 2.00 each (cost 1,300 per 1,000).
        const atBreak = yield* client.manualInvoiceLineDefaults({
          customerCode,
          partId,
          quantity: 500,
        });
        expect(atBreak).toMatchObject({
          partId,
          price: 2,
          priceSource: "break",
          priceUnitCode: "EAC",
          costPrice: 1.3,
          description: "Test RSC",
        });

        // No break for 700 and no price list: nothing to default.
        const none = yield* client.manualInvoiceLineDefaults({
          customerCode,
          partId,
          quantity: 700,
        });
        expect(none).toMatchObject({ price: null, priceSource: null, costPrice: 1.3 });

        // The customer's price list from 600 up.
        const [price] = yield* sql`
          INSERT INTO customer_prices (customer_code, part_id) VALUES (${customerCode}, ${partId})
          RETURNING id
        `.pipe(Effect.flatMap(decodeIds));
        yield* sql`
          INSERT INTO customer_price_bands (customer_price_id, from_qty, price_each)
          VALUES (${price!.id}, 600, 1.75)
        `;
        const atBand = yield* client.manualInvoiceLineDefaults({
          customerCode,
          partId,
          quantity: 700,
        });
        expect(atBand).toMatchObject({ price: 1.75, priceSource: "band" });

        // Another customer's part cannot be picked.
        const other = yield* customer();
        const foreign = yield* client
          .manualInvoiceLineDefaults({ customerCode: other.customerCode, partId, quantity: 500 })
          .pipe(Effect.flip);
        expect(foreign._tag).toBe("ValidationFailed");
      }),
    );

    it.effect("raises a manual invoice from a part, linked to our order", () =>
      Effect.gen(function* () {
        const client = yield* RpcTest.makeClient(InvoiceRpcs);
        const { customerCode } = yield* customer();
        const { orderNo, partId } = yield* order(customerCode);

        const invoice = yield* client.createManualInvoice({
          customerCode,
          salesOrderNo: orderNo,
          haulier: "ZZ Freight",
          noteNo: "DN-ZZ1",
          lines: [
            // Price, unit, description and cost from the part's 500 break.
            { description: "", partId, quantity: 500 },
            // Keyed price wins; 10% plussage then 5% off: 1,000 x 1.1 x 0.95 = 1,045.
            {
              description: "ZZ rush run",
              quantity: 100,
              price: 10,
              costPrice: 4,
              plussagePct: 10,
              discountPct: 5,
            },
          ],
        });
        expect(invoice).toMatchObject({
          salesOrderNo: orderNo,
          haulier: "ZZ Freight",
          noteNo: "DN-ZZ1",
          goodsTotal: 2045,
          itemCount: 2,
          chargesTotal: 0,
          customerEmail: "ap@zz.example",
          emailInvoices: true,
        });
        expect(invoice.lines[0]).toMatchObject({
          partId,
          description: "Test RSC",
          price: 2,
          costPrice: 1.3,
          goodsValue: 1000,
        });
        expect(invoice.lines[1]).toMatchObject({
          plussagePct: 10,
          discountPct: 5,
          goodsValue: 1045,
        });

        // Another customer's order is refused, and a missing one is not found.
        const other = yield* customer();
        const foreign = yield* client
          .createManualInvoice({
            customerCode: other.customerCode,
            salesOrderNo: orderNo,
            lines: [{ description: "x", quantity: 1, price: 1 }],
          })
          .pipe(Effect.flip);
        expect(foreign._tag).toBe("ValidationFailed");
        const missing = yield* client
          .createManualInvoice({
            customerCode,
            salesOrderNo: 1,
            lines: [{ description: "x", quantity: 1, price: 1 }],
          })
          .pipe(Effect.flip);
        expect(missing._tag).toBe("NotFound");

        // No price for 700 and none keyed: refused. A line without a part needs a price.
        const unpriced = yield* client
          .createManualInvoice({
            customerCode,
            lines: [{ description: "", partId, quantity: 700 }],
          })
          .pipe(Effect.flip);
        expect(unpriced).toMatchObject({ _tag: "ValidationFailed" });
        const noPrice = yield* client
          .createManualInvoice({ customerCode, lines: [{ description: "x", quantity: 1 }] })
          .pipe(Effect.flip);
        expect(noPrice._tag).toBe("ValidationFailed");
      }),
    );

    it.effect("needs a cost price for a part that has none", () =>
      Effect.gen(function* () {
        const client = yield* RpcTest.makeClient(InvoiceRpcs);
        const { customerCode } = yield* customer();
        const sql = yield* SqlClient.SqlClient;
        const board = yield* fixtures.boardPart();
        yield* sql`UPDATE parts SET sheet_cost = 0 WHERE id = ${board.partId}`;
        const defaults = yield* client.manualInvoiceLineDefaults({
          customerCode,
          partId: board.partId,
          quantity: 10,
        });
        expect(defaults.costPrice).toBeNull();
        const refused = yield* client
          .createManualInvoice({
            customerCode,
            lines: [{ description: "", partId: board.partId, quantity: 10, price: 5 }],
          })
          .pipe(Effect.flip);
        expect(refused).toMatchObject({ _tag: "ValidationFailed" });
        expect(String((refused as { message?: string }).message)).toContain("cost price");
        const ok = yield* client.createManualInvoice({
          customerCode,
          lines: [{ description: "", partId: board.partId, quantity: 10, price: 5, costPrice: 3 }],
        });
        expect(ok.lines[0]).toMatchObject({ costPrice: 3, goodsValue: 50 });
      }),
    );

    it.effect(
      "shows the despatch on its invoice and finds invoices by order, part and number",
      () =>
        Effect.gen(function* () {
          const client = yield* RpcTest.makeClient(InvoiceRpcs);
          const { customerCode } = yield* customer();
          const { orderNo, partId, lineId } = yield* order(customerCode);
          yield* (yield* StockLedger)
            .receive({
              type: "production_receipt",
              partId,
              quantity: 400,
              unitCost: 1,
              reference: "test stock",
            })
            .pipe(Effect.orDie);
          const despatch = yield* (yield* RpcTest.makeClient(DespatchRpcs)).createDespatch({
            customerCode,
            despatchDate: "2026-12-03" as IsoDate,
            haulier: "ZZ Haulage",
            grossWeight: 820.5,
            netWeight: 760,
            volume: 96.25,
            lines: [{ salesOrderLineId: lineId, quantity: 400 }],
          });
          expect(despatch).toMatchObject({ grossWeight: 820.5, netWeight: 760, volume: 96.25 });

          const invoice = yield* client.getInvoice({ invoiceNo: despatch.despatchNo });
          expect(invoice).toMatchObject({
            haulier: "ZZ Haulage",
            despatchedOn: "2026-12-03",
            grossWeight: 820.5,
            netWeight: 760,
            volume: 96.25,
            stillages: 1,
            itemCount: 1,
          });

          const manual = yield* client.createManualInvoice({
            customerCode,
            lines: [{ description: "ZZ plates", quantity: 1, price: 75 }],
          });
          expect(manual).toMatchObject({ despatchedOn: null, stillages: null, grossWeight: null });

          const byOrder = yield* client.listInvoices({ salesOrderNo: orderNo });
          expect(byOrder.map((i) => i.invoiceNo)).toEqual([despatch.despatchNo]);
          const byPart = yield* client.listInvoices({ partId });
          expect(byPart.map((i) => i.invoiceNo)).toEqual([despatch.despatchNo]);
          const range = yield* client.listInvoices({
            customerCode,
            fromInvoiceNo: manual.invoiceNo,
            toInvoiceNo: manual.invoiceNo,
          });
          expect(range.map((i) => i.invoiceNo)).toEqual([manual.invoiceNo]);
          const byNumber = yield* client.listInvoices({ customerCode, order: "invoiceNo" });
          expect(byNumber.map((i) => i.invoiceNo)).toEqual([despatch.despatchNo, manual.invoiceNo]);
        }),
    );

    it.effect("finds an invoice of several orders by either order, and by its header", () =>
      Effect.gen(function* () {
        const client = yield* RpcTest.makeClient(InvoiceRpcs);
        const ledger = yield* StockLedger;
        const { customerCode } = yield* customer();
        const first = yield* order(customerCode);
        const second = yield* order(customerCode);
        const untouched = yield* order(customerCode);
        for (const { partId } of [first, second]) {
          yield* ledger
            .receive({
              type: "production_receipt",
              partId,
              quantity: 400,
              unitCost: 1,
              reference: "test stock",
            })
            .pipe(Effect.orDie);
        }
        const despatch = yield* (yield* RpcTest.makeClient(DespatchRpcs)).createDespatch({
          customerCode,
          despatchDate: "2026-12-03" as IsoDate,
          lines: [
            { salesOrderLineId: first.lineId, quantity: 400 },
            { salesOrderLineId: second.lineId, quantity: 400 },
          ],
        });
        const both = yield* client.getInvoice({ invoiceNo: despatch.despatchNo });
        expect(both.salesOrderNo).toBeNull();
        // Linked to the first order on its header only, with no order lines.
        const manual = yield* client.createManualInvoice({
          customerCode,
          salesOrderNo: first.orderNo,
          lines: [{ description: "ZZ plates", quantity: 1, price: 75, costPrice: 10 }],
        });

        const byFirst = yield* client.listInvoices({ salesOrderNo: first.orderNo });
        expect(byFirst.map((i) => i.invoiceNo).sort((a, b) => a - b)).toEqual([
          despatch.despatchNo,
          manual.invoiceNo,
        ]);
        const bySecond = yield* client.listInvoices({ salesOrderNo: second.orderNo });
        expect(bySecond.map((i) => i.invoiceNo)).toEqual([despatch.despatchNo]);
        expect(yield* client.listInvoices({ salesOrderNo: untouched.orderNo })).toEqual([]);
      }),
    );

    it.effect("issues with an optional invoice date", () =>
      Effect.gen(function* () {
        const client = yield* RpcTest.makeClient(InvoiceRpcs);
        const { customerCode } = yield* customer();
        const line = { description: "ZZ", quantity: 1, price: 10 };
        const a = yield* client.createManualInvoice({
          customerCode,
          invoiceDate: "2026-12-01" as IsoDate,
          lines: [line],
        });
        const b = yield* client.createManualInvoice({
          customerCode,
          invoiceDate: "2026-12-01" as IsoDate,
          lines: [line],
        });
        const [kept] = yield* client.issueInvoices({ invoiceNos: [a.invoiceNo] });
        expect(kept!.invoiceDate).toBe("2026-12-01");
        const [dated] = yield* client.issueInvoices({
          invoiceNos: [b.invoiceNo],
          invoiceDate: "2026-12-10" as IsoDate,
        });
        expect(dated).toMatchObject({ status: "issued", invoiceDate: "2026-12-10" });
      }),
    );

    it.effect("credits an overcharge at its own price, with its own reference and PO", () =>
      Effect.gen(function* () {
        const client = yield* RpcTest.makeClient(InvoiceRpcs);
        const { customerCode } = yield* customer();
        const invoice = yield* client.createManualInvoice({
          customerCode,
          customerPo: "PO-ZZ1",
          lines: [{ description: "ZZ boxes", quantity: 400, price: 2.5 }],
        });
        yield* client.issueInvoices({ invoiceNos: [invoice.invoiceNo] });
        const lineId = invoice.lines[0]!.id;

        // Charged 2.50 where 2.00 was agreed: credit 400 at 0.50 = 200 + 26 tax.
        const overcharge = yield* client.createCreditNote({
          invoiceNo: invoice.invoiceNo,
          narrative: "ZZ overcharge",
          creditRef: "CR-ZZ1",
          customerPo: "PO-ZZ2",
          lines: [{ invoiceLineId: lineId, quantity: 400, price: 0.5 }],
        });
        expect(overcharge).toMatchObject({
          creditRef: "CR-ZZ1",
          customerPo: "PO-ZZ2",
          goodsTotal: 200,
          taxTotal: 26,
        });
        expect(overcharge.lines[0]).toMatchObject({ priceCredit: true, price: 0.5 });

        // More than the value left is refused.
        const tooMuch = yield* client
          .createCreditNote({
            invoiceNo: invoice.invoiceNo,
            narrative: "x",
            lines: [{ invoiceLineId: lineId, quantity: 400, price: 2.1 }],
          })
          .pipe(Effect.flip);
        expect(tooMuch._tag).toBe("ValidationFailed");

        // The quantity is still all there to credit, for the value that is left.
        const rest = yield* client.createCreditNote({
          invoiceNo: invoice.invoiceNo,
          narrative: "ZZ returned",
          lines: [{ invoiceLineId: lineId, quantity: 400 }],
        });
        expect(rest).toMatchObject({ goodsTotal: 800, taxTotal: 104, customerPo: "PO-ZZ1" });
      }),
    );

    it.effect("keeps the company details printed on invoices", () =>
      Effect.gen(function* () {
        const client = yield* RpcTest.makeClient(CompanyRpcs);
        const before = yield* client.getCompanySettings();
        expect(before.name).not.toBe("");
        const saved = yield* client.updateCompanySettings({
          name: "ZZ Packaging",
          addressLines: ["1 ZZ Way", " "],
          city: "Testville",
          region: "BC",
          postcode: "V0V 0V0",
          country: "Canada",
          phone: "555-0100",
          email: "ar@zz.example",
          taxRegistrations: [{ name: "GST", number: "ZZ123 RT0001" }],
          paymentInstructions: " Cheques payable to ZZ Packaging ",
        });
        expect(saved).toMatchObject({
          name: "ZZ Packaging",
          addressLines: ["1 ZZ Way"],
          taxRegistrations: [{ name: "GST", number: "ZZ123 RT0001" }],
          paymentInstructions: "Cheques payable to ZZ Packaging",
        });
        // Leaving the payment instructions out keeps them.
        const kept = yield* client.updateCompanySettings({
          name: saved.name,
          addressLines: saved.addressLines,
          city: saved.city,
          region: saved.region,
          postcode: saved.postcode,
          country: saved.country,
          phone: saved.phone,
          email: saved.email,
          taxRegistrations: saved.taxRegistrations,
        });
        expect(kept.paymentInstructions).toBe("Cheques payable to ZZ Packaging");
        const twice = yield* client
          .updateCompanySettings({
            name: saved.name,
            addressLines: saved.addressLines,
            city: saved.city,
            region: saved.region,
            postcode: saved.postcode,
            country: saved.country,
            phone: saved.phone,
            email: saved.email,
            taxRegistrations: [
              { name: "GST", number: "1" },
              { name: "gst", number: "2" },
            ],
          })
          .pipe(Effect.flip);
        expect(twice._tag).toBe("ValidationFailed");
        // Put the shared row back for other tests.
        yield* client.updateCompanySettings({
          name: before.name,
          addressLines: before.addressLines,
          city: before.city,
          region: before.region,
          postcode: before.postcode,
          country: before.country,
          phone: before.phone,
          email: before.email,
          taxRegistrations: before.taxRegistrations,
          paymentInstructions: before.paymentInstructions,
        });
      }),
    );
  },
);
