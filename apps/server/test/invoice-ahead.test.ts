import { expect, layer } from "@effect/vitest";
import { DespatchRpcs, FinanceRpcs, InvoiceRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { DespatchHandlers } from "../src/despatch/handlers.ts";
import { FinanceHandlers } from "../src/finance/handlers.ts";
import { InvoiceHandlers } from "../src/invoicing/handlers.ts";
import { Sequences, StockLedger } from "../src/shared/index.ts";
import { fixtures, testLayer, zz } from "./support.ts";

/**
 * Manual invoices that bill an open order's lines ahead of despatch: the order counts them
 * invoiced, and a despatch bills only what was not (docs/departures.md, "Manual
 * invoices from an open order").
 */

const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));
const decodeFlags = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ invoiced: Schema.Boolean })),
);

/** A ZZ customer with an order for 1000 boxes at 2.00 each, a 50.00 tooling charge and stock. */
const order = (options: { readonly stock?: number } = {}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const taxCode = yield* fixtures.referenceCode("tax_code", zz("TX"), { ratePct: 5 });
    const customerCode = yield* fixtures.customer(zz("C"), { taxCode });
    const { specVersionId } = yield* fixtures.spec(customerCode);
    const partId = yield* fixtures.finishedPart(specVersionId, customerCode);
    const orderNo = yield* (yield* Sequences).next("sales_order");
    yield* sql`
      INSERT INTO sales_orders (order_no, customer_code, customer_po)
      VALUES (${orderNo}, ${customerCode}, 'ZZ-PO-1')
    `;
    const [line] = yield* sql`
      INSERT INTO sales_order_lines (order_no, line_no, part_id, order_type, quantity, price,
                                     cost_price, due_on)
      VALUES (${orderNo}, 1, ${partId}, 'sales_only', 1000, 2, 1, '2026-12-01')
      RETURNING id
    `.pipe(Effect.flatMap(decodeIds));
    const [charge] = yield* sql`
      INSERT INTO sales_order_charges (order_no, description, value, recurring)
      VALUES (${orderNo}, 'ZZ tooling', 50, false)
      RETURNING id
    `.pipe(Effect.flatMap(decodeIds));
    yield* (yield* StockLedger).receive({
      type: "production_receipt",
      partId,
      quantity: options.stock ?? 2000,
      unitCost: 1,
      reference: "test stock",
    });
    return { customerCode, orderNo, partId, lineId: line!.id, chargeId: charge!.id };
  }).pipe(Effect.orDie);

const chargeInvoiced = (chargeId: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const [row] = yield* sql`
      SELECT invoiced FROM sales_order_charges WHERE id = ${chargeId}
    `.pipe(Effect.flatMap(decodeFlags));
    return row!.invoiced;
  }).pipe(Effect.orDie);

layer(testLayer(Layer.mergeAll(DespatchHandlers, InvoiceHandlers, FinanceHandlers)))(
  "manual invoices billing an order ahead of despatch",
  (it) => {
    it.effect("offers the open order with what is left, fills from it, and caps it", () =>
      Effect.gen(function* () {
        const invoices = yield* RpcTest.makeClient(InvoiceRpcs);
        const o = yield* order();

        const [offered] = yield* invoices.invoiceableOrders({ customerCode: o.customerCode });
        expect(offered).toMatchObject({
          orderNo: o.orderNo,
          customerPo: "ZZ-PO-1",
          outstandingValue: 2050,
          lines: [
            {
              salesOrderLineId: o.lineId,
              leftToInvoice: 1000,
              billedAheadQty: 0,
              price: 2,
              priceUnitCode: "EAC",
            },
          ],
          charges: [{ id: o.chargeId, description: "ZZ tooling", value: 50 }],
        });

        // Part, price, unit and PO come from the order line; the charge from the order.
        const invoice = yield* invoices.createManualInvoice({
          customerCode: o.customerCode,
          salesOrderNo: o.orderNo,
          customerPo: "ZZ-PO-1",
          lines: [
            {
              description: "",
              quantity: 600,
              salesOrderLineId: o.lineId,
              deliveryRef: " ZZ-SLIP-7 ",
            },
            { description: "", quantity: 1, salesOrderChargeId: o.chargeId },
          ],
        });
        expect(invoice.goodsTotal).toBe(1250);
        // The line's own slip number, else the order line's; a charge has none.
        expect(invoice.lines.map((l) => l.deliveryRef)).toEqual(["ZZ-SLIP-7", ""]);
        expect(invoice.lines).toMatchObject([
          {
            salesOrderLineId: o.lineId,
            partId: o.partId,
            quantity: 600,
            price: 2,
            billsAhead: true,
            orderNo: o.orderNo,
            customerPo: "ZZ-PO-1",
          },
          { salesOrderChargeId: o.chargeId, isCharge: true, goodsValue: 50, billsAhead: false },
        ]);
        expect(yield* chargeInvoiced(o.chargeId)).toBe(true);

        const [after] = yield* invoices.invoiceableOrders({ customerCode: o.customerCode });
        expect(after).toMatchObject({
          lines: [{ leftToInvoice: 400, billedAheadQty: 600 }],
          charges: [],
          outstandingValue: 800,
        });

        // No more than is left, and the charge only once.
        const over = yield* invoices
          .createManualInvoice({
            customerCode: o.customerCode,
            salesOrderNo: o.orderNo,
            lines: [{ description: "", quantity: 401, salesOrderLineId: o.lineId }],
          })
          .pipe(Effect.flip);
        expect(over).toMatchObject({ _tag: "OverInvoiced", requested: 401, left: 400 });
        const twice = yield* invoices
          .createManualInvoice({
            customerCode: o.customerCode,
            salesOrderNo: o.orderNo,
            lines: [{ description: "", quantity: 1, salesOrderChargeId: o.chargeId }],
          })
          .pipe(Effect.flip);
        expect(twice._tag).toBe("InvalidState");
      }),
    );

    it.effect("leaves a lot price already billed out of what is left to invoice", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const invoices = yield* RpcTest.makeClient(InvoiceRpcs);
        const o = yield* order();
        const [lot] = yield* sql`
          INSERT INTO sales_order_lines (order_no, line_no, part_id, order_type, quantity, price,
                                         price_unit_code, cost_price, due_on)
          VALUES (${o.orderNo}, 2, ${o.partId}, 'sales_only', 100, 500, 'LOT', 1, '2026-12-01')
          RETURNING id
        `.pipe(Effect.flatMap(decodeIds));
        const left = invoices
          .invoiceableOrders({ customerCode: o.customerCode })
          .pipe(Effect.map((orders) => orders.map((x) => x.outstandingValue)));
        expect(yield* left).toEqual([2550]);

        // Half the lot bills all of its price: the other half owes nothing.
        const invoice = yield* invoices.createManualInvoice({
          customerCode: o.customerCode,
          salesOrderNo: o.orderNo,
          lines: [{ description: "", quantity: 50, salesOrderLineId: lot!.id }],
        });
        expect(invoice.goodsTotal).toBe(500);
        expect(yield* left).toEqual([2050]);

        // Credited for goods never shipped, the lot is to be invoiced again.
        yield* invoices.issueInvoices({ invoiceNos: [invoice.invoiceNo] });
        yield* invoices.createCreditNote({
          invoiceNo: invoice.invoiceNo,
          narrative: "ZZ not going ahead",
          goodsBack: "not_returned",
          lines: [{ invoiceLineId: invoice.lines[0]!.id, quantity: 50 }],
        });
        expect(yield* left).toEqual([2550]);
      }),
    );

    it.effect("refuses lines of another customer's order, or goods shipped on the invoice", () =>
      Effect.gen(function* () {
        const invoices = yield* RpcTest.makeClient(InvoiceRpcs);
        const mine = yield* order();
        const theirs = yield* order();
        const foreign = yield* invoices
          .createManualInvoice({
            customerCode: mine.customerCode,
            salesOrderNo: mine.orderNo,
            lines: [{ description: "", quantity: 1, salesOrderLineId: theirs.lineId }],
          })
          .pipe(Effect.flip);
        expect(foreign._tag).toBe("ValidationFailed");
        const wrongOrder = yield* invoices
          .createManualInvoice({
            customerCode: mine.customerCode,
            salesOrderNo: theirs.orderNo,
            lines: [{ description: "", quantity: 1, salesOrderLineId: theirs.lineId }],
          })
          .pipe(Effect.flip);
        expect(wrongOrder._tag).toBe("ValidationFailed");
        const shipping = yield* invoices
          .createManualInvoice({
            customerCode: mine.customerCode,
            salesOrderNo: mine.orderNo,
            invoiceOnly: false,
            lines: [{ description: "", quantity: 1, salesOrderLineId: mine.lineId }],
          })
          .pipe(Effect.flip);
        expect(shipping).toMatchObject({ _tag: "ValidationFailed" });
        expect((shipping as { message: string }).message).toContain("Invoice only");
      }),
    );

    it.effect("bills on the despatch only what was not billed ahead, and never twice", () =>
      Effect.gen(function* () {
        const invoices = yield* RpcTest.makeClient(InvoiceRpcs);
        const despatches = yield* RpcTest.makeClient(DespatchRpcs);
        const o = yield* order();
        yield* invoices.createManualInvoice({
          customerCode: o.customerCode,
          salesOrderNo: o.orderNo,
          lines: [
            { description: "", quantity: 600, salesOrderLineId: o.lineId },
            { description: "", quantity: 1, salesOrderChargeId: o.chargeId },
          ],
        });

        // 400 ship: all of them billed ahead, and the charge too, so there is nothing to bill.
        const first = yield* despatches.createDespatch({
          customerCode: o.customerCode,
          lines: [{ salesOrderLineId: o.lineId, quantity: 400 }],
        });
        expect(first.invoiceNo).toBeNull();

        // 700 more (an over-shipment within the allowance): 200 billed ahead, 500 billed.
        const second = yield* despatches.createDespatch({
          customerCode: o.customerCode,
          lines: [{ salesOrderLineId: o.lineId, quantity: 700 }],
        });
        const bill = yield* invoices.getInvoice({ invoiceNo: second.invoiceNo! });
        expect(bill.lines).toHaveLength(1);
        expect(bill.lines[0]).toMatchObject({ quantity: 500, goodsValue: 1000 });
        expect(bill.lines[0]!.description).toContain("200 invoiced ahead");

        // Cancelling the first despatch gives its 400 back to the billed-ahead balance: shipped
        // again, they are still not billed twice.
        yield* despatches.cancelDespatch({ despatchNo: first.despatchNo, reason: "ZZ test" });
        const again = yield* despatches.createDespatch({
          customerCode: o.customerCode,
          lines: [{ salesOrderLineId: o.lineId, quantity: 400 }],
        });
        expect(again.invoiceNo).toBeNull();
        const billedTotal = (yield* invoices.listInvoices({ salesOrderNo: o.orderNo }))
          .filter((i) => i.status !== "void")
          .reduce((sum, i) => sum + (i.goodsTotal ?? 0), 0);
        // 1100 shipped at 2.00 plus the 50.00 charge, billed once.
        expect(billedTotal).toBe(2250);
      }),
    );

    it.effect("still bills the pallets a load went on when its goods were billed ahead", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const invoices = yield* RpcTest.makeClient(InvoiceRpcs);
        const despatches = yield* RpcTest.makeClient(DespatchRpcs);
        const o = yield* order();
        yield* sql`UPDATE sales_order_lines SET pallet_price = 12 WHERE id = ${o.lineId}`.pipe(
          Effect.orDie,
        );
        yield* invoices.createManualInvoice({
          customerCode: o.customerCode,
          salesOrderNo: o.orderNo,
          lines: [
            { description: "", quantity: 1000, salesOrderLineId: o.lineId },
            { description: "", quantity: 1, salesOrderChargeId: o.chargeId },
          ],
        });

        // The goods and the charge are billed; the pallets they ship on are not, until they do.
        const shipped = yield* despatches.createDespatch({
          customerCode: o.customerCode,
          lines: [{ salesOrderLineId: o.lineId, quantity: 1000, palletCount: 3 }],
        });
        const bill = yield* invoices.getInvoice({ invoiceNo: shipped.invoiceNo! });
        expect(bill.lines).toMatchObject([
          { description: "Pallets", quantity: 3, price: 12, goodsValue: 36, isCharge: true },
        ]);
      }),
    );

    it.effect("voids a manual invoice to release what it billed, but not once it shipped", () =>
      Effect.gen(function* () {
        const invoices = yield* RpcTest.makeClient(InvoiceRpcs);
        const despatches = yield* RpcTest.makeClient(DespatchRpcs);
        const o = yield* order();
        const ahead = yield* invoices.createManualInvoice({
          customerCode: o.customerCode,
          salesOrderNo: o.orderNo,
          lines: [
            { description: "", quantity: 300, salesOrderLineId: o.lineId },
            { description: "", quantity: 1, salesOrderChargeId: o.chargeId },
          ],
        });
        const shipped = yield* despatches.createDespatch({
          customerCode: o.customerCode,
          lines: [{ salesOrderLineId: o.lineId, quantity: 100 }],
        });
        expect(shipped.invoiceNo).toBeNull();

        // 100 of what it billed shipped: voiding would leave those goods unbilled.
        const refused = yield* invoices
          .voidInvoice({ invoiceNo: ahead.invoiceNo, reason: "ZZ wrong" })
          .pipe(Effect.flip);
        expect(refused._tag).toBe("InvalidState");

        // With the despatch cancelled, the void goes through and hands everything back.
        yield* despatches.cancelDespatch({ despatchNo: shipped.despatchNo, reason: "ZZ test" });
        yield* invoices.voidInvoice({ invoiceNo: ahead.invoiceNo, reason: "ZZ wrong" });
        expect(yield* chargeInvoiced(o.chargeId)).toBe(false);
        const [offered] = yield* invoices.invoiceableOrders({ customerCode: o.customerCode });
        expect(offered?.lines[0]).toMatchObject({ billedAheadQty: 0, leftToInvoice: 1000 });

        // The next despatch bills the goods and the charge.
        const next = yield* despatches.createDespatch({
          customerCode: o.customerCode,
          lines: [{ salesOrderLineId: o.lineId, quantity: 100 }],
        });
        const bill = yield* invoices.getInvoice({ invoiceNo: next.invoiceNo! });
        expect(bill.lines.map((l) => [l.quantity, l.goodsValue])).toEqual([
          [100, 200],
          [1, 50],
        ]);
      }),
    );

    it.effect("credits what was billed ahead and not shipped back to the despatch", () =>
      Effect.gen(function* () {
        const invoices = yield* RpcTest.makeClient(InvoiceRpcs);
        const despatches = yield* RpcTest.makeClient(DespatchRpcs);
        const o = yield* order();
        const ahead = yield* invoices.createManualInvoice({
          customerCode: o.customerCode,
          salesOrderNo: o.orderNo,
          lines: [{ description: "", quantity: 500, salesOrderLineId: o.lineId }],
        });
        yield* invoices.issueInvoices({ invoiceNos: [ahead.invoiceNo] });
        // Its quantity is what the order counts as billed: amending it is refused.
        const amended = yield* (yield* RpcTest.makeClient(FinanceRpcs))
          .amendIssuedInvoice({
            invoiceNo: ahead.invoiceNo,
            reason: "ZZ test",
            lines: [{ invoiceLineId: ahead.lines[0]!.id, quantity: 450 }],
          })
          .pipe(Effect.flip);
        expect(amended._tag).toBe("InvalidState");
        // 200 ship against it; then 400 of the 500 are credited: only the 300 not shipped
        // go back, since the 200 shipped stay shipped.
        yield* despatches.createDespatch({
          customerCode: o.customerCode,
          lines: [{ salesOrderLineId: o.lineId, quantity: 200 }],
        });
        const credit = yield* invoices.createCreditNote({
          invoiceNo: ahead.invoiceNo,
          narrative: "ZZ customer cancelled some",
          goodsBack: "not_returned",
          lines: [{ invoiceLineId: ahead.lines[0]!.id, quantity: 400 }],
        });
        const [offered] = yield* invoices.invoiceableOrders({ customerCode: o.customerCode });
        expect(offered?.lines[0]).toMatchObject({ billedAheadQty: 0, leftToInvoice: 800 });

        // Goods billed ahead did not go with the invoice, so none come back on its credit.
        const returned = yield* invoices
          .createCreditNote({
            invoiceNo: ahead.invoiceNo,
            narrative: "ZZ returned",
            goodsBack: "restocked",
            lines: [{ invoiceLineId: ahead.lines[0]!.id, quantity: 100 }],
          })
          .pipe(Effect.flip);
        expect(returned._tag).toBe("ValidationFailed");

        // The next despatch bills everything it ships.
        const next = yield* despatches.createDespatch({
          customerCode: o.customerCode,
          lines: [{ salesOrderLineId: o.lineId, quantity: 300 }],
        });
        const bill = yield* invoices.getInvoice({ invoiceNo: next.invoiceNo! });
        expect(bill.lines[0]).toMatchObject({ quantity: 300, goodsValue: 600 });

        // Voiding the credit now would bill those 300 twice.
        const refused = yield* invoices
          .voidInvoice({ invoiceNo: credit.invoiceNo, reason: "ZZ wrong" })
          .pipe(Effect.flip);
        expect(refused._tag).toBe("InvalidState");
      }),
    );
  },
);
