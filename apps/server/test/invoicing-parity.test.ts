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
    it.effect("defaults a manual invoice line from the item break or the customer price", () =>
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

    it.effect("shows the despatch on its invoice and finds invoices by part and number", () =>
      Effect.gen(function* () {
        const client = yield* RpcTest.makeClient(InvoiceRpcs);
        const { customerCode } = yield* customer();
        const { partId, lineId } = yield* order(customerCode);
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

        const invoice = yield* client.getInvoice({ invoiceNo: despatch.invoiceNo! });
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

        const byPart = yield* client.listInvoices({ partId });
        expect(byPart.map((i) => i.invoiceNo)).toEqual([despatch.invoiceNo]);
        const range = yield* client.listInvoices({
          customerCode,
          fromInvoiceNo: manual.invoiceNo,
          toInvoiceNo: manual.invoiceNo,
        });
        expect(range.map((i) => i.invoiceNo)).toEqual([manual.invoiceNo]);
        const byNumber = yield* client.listInvoices({ customerCode, order: "invoiceNo" });
        expect(byNumber.map((i) => i.invoiceNo)).toEqual([despatch.invoiceNo, manual.invoiceNo]);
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
        const both = yield* client.getInvoice({ invoiceNo: despatch.invoiceNo! });
        expect(both.salesOrderNo).toBeNull();
        // Linked to the first order on its header only, with no order lines.
        const manual = yield* client.createManualInvoice({
          customerCode,
          salesOrderNo: first.orderNo,
          lines: [{ description: "ZZ plates", quantity: 1, price: 75, costPrice: 10 }],
        });

        const byFirst = yield* client.listInvoices({ salesOrderNo: first.orderNo });
        expect(byFirst.map((i) => i.invoiceNo).sort((a, b) => a - b)).toEqual([
          despatch.invoiceNo,
          manual.invoiceNo,
        ]);
        const bySecond = yield* client.listInvoices({ salesOrderNo: second.orderNo });
        expect(bySecond.map((i) => i.invoiceNo)).toEqual([despatch.invoiceNo]);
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
          goodsBack: "not_returned",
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
            goodsBack: "not_returned",
            lines: [{ invoiceLineId: lineId, quantity: 400, price: 2.1 }],
          })
          .pipe(Effect.flip);
        expect(tooMuch._tag).toBe("ValidationFailed");

        // The quantity is still all there to credit, for the value that is left.
        const rest = yield* client.createCreditNote({
          invoiceNo: invoice.invoiceNo,
          narrative: "ZZ returned",
          goodsBack: "not_returned",
          lines: [{ invoiceLineId: lineId, quantity: 400 }],
        });
        expect(rest).toMatchObject({ goodsTotal: 800, taxTotal: 104, customerPo: "PO-ZZ1" });

        // Two price credits that take the whole value take the whole tax: 13% of 10.10 is 1.31,
        // and of 5.05 is 0.66.
        const odd = yield* client.createManualInvoice({
          customerCode,
          lines: [{ description: "ZZ boxes", quantity: 2, price: 5.05 }],
        });
        yield* client.issueInvoices({ invoiceNos: [odd.invoiceNo] });
        const half = client.createCreditNote({
          invoiceNo: odd.invoiceNo,
          narrative: "ZZ overcharge",
          goodsBack: "not_returned",
          lines: [{ invoiceLineId: odd.lines[0]!.id, quantity: 1, price: 5.05 }],
        });
        expect([odd.taxTotal, (yield* half).taxTotal, (yield* half).taxTotal]).toEqual([
          1.31, 0.66, 0.65,
        ]);
      }),
    );

    it.effect(
      "a manual invoice that is not invoice-only issues stock, and a void puts it back",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const client = yield* RpcTest.makeClient(InvoiceRpcs);
          const ledger = yield* StockLedger;
          const { customerCode } = yield* customer();
          const { partId } = yield* order(customerCode);
          const stockOf = (palletId: number) =>
            sql<{ quantity: number }>`
            SELECT quantity::float8 AS quantity FROM pallets WHERE id = ${palletId}
          `.pipe(Effect.map((rows) => rows[0]!.quantity));
          const receive = (quantity: number) =>
            ledger
              .receive({
                type: "production_receipt",
                partId,
                quantity,
                unitCost: 1,
                reference: "ZZ",
              })
              .pipe(Effect.orDie);
          const older = yield* receive(300);
          const newer = yield* receive(300);

          // Invoice-only (the default) leaves stock alone.
          const billOnly = yield* client.createManualInvoice({
            customerCode,
            lines: [{ description: "", partId, quantity: 500 }],
          });
          expect(billOnly.invoiceOnly).toBe(true);
          expect(billOnly.lines[0]!.pallets).toEqual([]);
          expect(yield* stockOf(older)).toBe(300);

          // Not invoice-only: 500 comes off the oldest pallets first.
          const shipped = yield* client.createManualInvoice({
            customerCode,
            invoiceOnly: false,
            lines: [{ description: "", partId, quantity: 500 }],
          });
          expect(shipped.invoiceOnly).toBe(false);
          expect(shipped.lines[0]!.pallets).toEqual([
            { palletId: older, quantity: 300 },
            { palletId: newer, quantity: 200 },
          ]);
          expect(yield* stockOf(older)).toBe(0);
          expect(yield* stockOf(newer)).toBe(100);
          const [movement] = yield* sql<{ type: string; reference: string }>`
          SELECT type, reference FROM stock_movements
          WHERE pallet_id = ${newer} ORDER BY id DESC LIMIT 1
        `;
          expect(movement).toEqual({
            type: "despatch_issue",
            reference: `Manual invoice ${shipped.invoiceNo}`,
          });

          // More than the free stock is refused, and so is a pallet given for a job.
          const short = yield* client
            .createManualInvoice({
              customerCode,
              invoiceOnly: false,
              lines: [{ description: "", partId, quantity: 500, price: 1 }],
            })
            .pipe(Effect.flip);
          expect(short).toMatchObject({
            _tag: "InsufficientStock",
            requested: 500,
            available: 100,
          });
          const wrongSum = yield* client
            .createManualInvoice({
              customerCode,
              invoiceOnly: false,
              lines: [
                {
                  description: "",
                  partId,
                  quantity: 50,
                  price: 1,
                  costPrice: 1,
                  pallets: [{ palletId: newer, quantity: 40 }],
                },
              ],
            })
            .pipe(Effect.flip);
          expect(wrongSum._tag).toBe("ValidationFailed");

          // Named pallets: 40 off the newer one.
          const named = yield* client.createManualInvoice({
            customerCode,
            invoiceOnly: false,
            lines: [
              {
                description: "",
                partId,
                quantity: 40,
                price: 1,
                costPrice: 1,
                pallets: [{ palletId: newer, quantity: 40 }],
              },
            ],
          });
          expect(named.lines[0]!.pallets).toEqual([{ palletId: newer, quantity: 40 }]);
          expect(yield* stockOf(newer)).toBe(60);

          // Voiding the pending invoice puts the stock back on its pallets.
          yield* client.voidInvoice({ invoiceNo: shipped.invoiceNo, reason: "ZZ test" });
          expect(yield* stockOf(older)).toBe(300);
          expect(yield* stockOf(newer)).toBe(260);
        }),
    );

    it.effect("a credit note that returns goods puts them on a new pallet", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const client = yield* RpcTest.makeClient(InvoiceRpcs);
        const { customerCode } = yield* customer();
        const { partId } = yield* order(customerCode);
        const invoice = yield* client.createManualInvoice({
          customerCode,
          lines: [
            { description: "", partId, quantity: 500 },
            { description: "ZZ setup", quantity: 1, price: 50 },
          ],
        });
        yield* client.issueInvoices({ invoiceNos: [invoice.invoiceNo] });
        const [partLine, setupLine] = invoice.lines;

        // Without 'Return Goods' nothing comes back, and a location needs it.
        const kept = yield* client.createCreditNote({
          invoiceNo: invoice.invoiceNo,
          narrative: "ZZ damaged, scrapped",
          goodsBack: "not_returned",
          lines: [{ invoiceLineId: partLine!.id, quantity: 10 }],
        });
        expect(kept.lines[0]!.pallets).toEqual([]);
        const noReturn = yield* client
          .createCreditNote({
            invoiceNo: invoice.invoiceNo,
            narrative: "ZZ",
            goodsBack: "not_returned",
            returnLocationCode: "WHSE",
            lines: [{ invoiceLineId: partLine!.id, quantity: 10 }],
          })
          .pipe(Effect.flip);
        expect(noReturn._tag).toBe("ValidationFailed");

        // Returned: 100 back on a new pallet at the line's cost; the setup line returns nothing.
        const credit = yield* client.createCreditNote({
          invoiceNo: invoice.invoiceNo,
          narrative: "ZZ returned",
          goodsBack: "restocked",
          lines: [
            { invoiceLineId: partLine!.id, quantity: 100 },
            { invoiceLineId: setupLine!.id, quantity: 1 },
          ],
        });
        expect(credit.goodsBack).toBe("restocked");
        const [returned] = credit.lines[0]!.pallets;
        expect(returned).toMatchObject({ quantity: 100 });
        expect(credit.lines[1]!.pallets).toEqual([]);
        const [pallet] = yield* sql<{
          partId: number;
          quantity: number;
          unitCost: number;
          locationCode: string;
        }>`
          SELECT part_id AS "partId", quantity::float8 AS quantity,
                 unit_cost::float8 AS "unitCost", location_code AS "locationCode"
          FROM pallets WHERE id = ${returned!.palletId}
        `;
        expect(pallet).toEqual({ partId, quantity: 100, unitCost: 1.3, locationCode: "WHSE" });

        // Some of it has gone again: the credit note cannot be voided until it is back.
        yield* (yield* StockLedger)
          .take({
            type: "adjustment",
            palletId: returned!.palletId,
            quantity: 30,
            reference: "ZZ",
          })
          .pipe(Effect.orDie);
        const gone = yield* client
          .voidInvoice({ invoiceNo: credit.invoiceNo, reason: "ZZ" })
          .pipe(Effect.flip);
        expect(gone._tag).toBe("InvalidState");
        yield* (yield* StockLedger)
          .addToPallet({
            type: "adjustment",
            palletId: returned!.palletId,
            quantity: 30,
            reference: "ZZ",
          })
          .pipe(Effect.orDie);
        yield* client.voidInvoice({ invoiceNo: credit.invoiceNo, reason: "ZZ" });
        const [after] = yield* sql<{ quantity: number }>`
          SELECT quantity::float8 AS quantity FROM pallets WHERE id = ${returned!.palletId}
        `;
        expect(after!.quantity).toBe(0);
      }),
    );

    it.effect("keeps the company details printed on invoices", () =>
      Effect.gen(function* () {
        const client = yield* RpcTest.makeClient(CompanyRpcs);
        const before = yield* client.getCompanySettings();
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
