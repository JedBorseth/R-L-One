import { expect, layer } from "@effect/vitest";
import type { IsoDate } from "@rl-one/domain";
import { DespatchRpcs, InvoiceRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { DespatchHandlers } from "../src/despatch/handlers.ts";
import { InvoiceHandlers } from "../src/invoicing/handlers.ts";
import { Sequences, StockLedger } from "../src/shared/index.ts";
import { asRoles, fixtures, testLayer, zz } from "./support.ts";

const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));

/** A customer on a 13% tax code. */
const customer = () =>
  Effect.gen(function* () {
    const taxCode = yield* fixtures.referenceCode("tax_code", zz("TX"), { ratePct: 13 });
    const customerCode = yield* fixtures.customer(zz("C"), { taxCode });
    return { customerCode, taxCode };
  });

/** A despatch invoice for 400 boxes at 2.50 each (goods 1000, tax 130). */
const despatchInvoice = (customerCode: string) =>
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
    yield* (yield* StockLedger).receive({
      type: "production_receipt",
      partId,
      quantity: 400,
      unitCost: 1,
      reference: "test stock",
    });
    const despatch = yield* (yield* RpcTest.makeClient(DespatchRpcs)).createDespatch({
      customerCode,
      lines: [{ salesOrderLineId: line!.id, quantity: 400 }],
    });
    return despatch.invoiceNo!;
  }).pipe(Effect.orDie);

layer(testLayer(Layer.mergeAll(DespatchHandlers, InvoiceHandlers)))("invoice RPCs", (it) => {
  it.effect("returns what the printed invoice shows: addresses, terms and GST and PST apart", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const client = yield* RpcTest.makeClient(InvoiceRpcs);
      const gstPst = yield* fixtures.referenceCode("tax_code", zz("TX"), {
        ratePct: 12,
        components: [
          { name: "GST", ratePct: 5, registrationNo: "ZZ GST 1" },
          { name: "PST", ratePct: 7, registrationNo: "ZZ PST 1" },
        ],
      });
      const customerCode = yield* fixtures.customer(zz("C"), { taxCode: gstPst });
      yield* sql`
        UPDATE customers SET address_lines = ${["1 ZZ Street"]}, city = 'Testville',
                             region = 'BC', postcode = 'V0V 0V0', payment_terms = 'Net 30',
                             tax_number = 'ZZ-PST-9'
        WHERE code = ${customerCode}
      `;
      const [site] = yield* sql`
        INSERT INTO delivery_addresses (customer_code, number, name, address_lines, city, region)
        VALUES (${customerCode}, 1, 'ZZ Yard', ${["9 ZZ Yard"]}, 'Othertown', 'BC')
        RETURNING id
      `.pipe(Effect.flatMap(decodeIds));
      const created = yield* client.createManualInvoice({
        customerCode,
        deliveryAddressId: site!.id,
        lines: [
          { description: "Boxes", quantity: 2500, price: 400.01, priceUnitCode: "THO" },
          { description: "Plates", quantity: 1, price: 99.99 },
        ],
      });
      const invoice = yield* client.getInvoice({ invoiceNo: created.invoiceNo });
      expect(invoice.invoiceAddress).toMatchObject({
        lines: ["1 ZZ Street"],
        city: "Testville",
        region: "BC",
      });
      expect(invoice.deliveryAddress).toMatchObject({ name: "ZZ Yard", city: "Othertown" });
      expect(invoice).toMatchObject({ paymentTerms: "Net 30", customerTaxNumber: "ZZ-PST-9" });
      // Due 30 days after the invoice date.
      const due = new Date(`${invoice.invoiceDate}T00:00:00Z`);
      due.setUTCDate(due.getUTCDate() + 30);
      expect(invoice.dueOn).toBe(due.toISOString().slice(0, 10));
      // 1000.03 + 99.99 = 1100.02 of goods; the 12% split 5:7 and adds up to the tax charged.
      const [gst, pst] = invoice.taxes;
      expect(invoice.taxes).toHaveLength(2);
      expect(gst).toMatchObject({ name: "GST", ratePct: 5, goodsValue: 1100.02 });
      expect(pst).toMatchObject({ name: "PST", ratePct: 7, registrationNo: "ZZ PST 1" });
      expect(Math.round((gst!.taxValue! + pst!.taxValue!) * 100)).toBe(
        Math.round(invoice.taxTotal! * 100),
      );
      expect(gst!.taxValue).toBeCloseTo(55, 1);
      expect(invoice.priceUnits.find((u) => u.code === "THO")?.perValue).toBe(1000);
      // Reading it for printing leaves it pending.
      expect(invoice.status).toBe("pending");
    }),
  );

  it.effect("creates a manual invoice with the customer's tax code by default", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(InvoiceRpcs);
      const { customerCode, taxCode } = yield* customer();
      const zeroRated = yield* fixtures.referenceCode("tax_code", zz("TX"), { ratePct: 0 });
      const invoice = yield* client.createManualInvoice({
        customerCode,
        invoiceDate: "2026-12-05" as IsoDate,
        customerPo: "PO-ZZ9",
        lines: [
          { description: "Plates", quantity: 2, price: 150 },
          { description: "Boxes", quantity: 2500, price: 400, priceUnitCode: "THO" },
          { description: "Samples", quantity: 1, price: 30, taxCode: zeroRated },
        ],
      });
      expect(invoice.invoiceNo).toBeGreaterThanOrEqual(700000);
      expect(invoice).toMatchObject({
        type: "manual_invoice",
        status: "pending",
        invoiceDate: "2026-12-05",
        customerPo: "PO-ZZ9",
        goodsTotal: 1330,
        taxTotal: 169,
        total: 1499,
      });
      expect(invoice.lines.map((l) => [l.goodsValue, l.taxCode, l.taxValue])).toEqual([
        [300, taxCode, 39],
        [1000, taxCode, 130],
        [30, zeroRated, 0],
      ]);

      const unknownUnit = yield* client
        .createManualInvoice({
          customerCode,
          lines: [{ description: "x", quantity: 1, price: 1, priceUnitCode: "NOPE" }],
        })
        .pipe(Effect.flip);
      expect(unknownUnit).toMatchObject({
        _tag: "UnknownReference",
        field: "lines[0].priceUnitCode",
      });

      const listed = yield* client.listInvoices({ customerCode, type: "manual_invoice" });
      expect(listed.map((i) => i.invoiceNo)).toEqual([invoice.invoiceNo]);

      const voided = yield* client.voidInvoice({
        invoiceNo: invoice.invoiceNo,
        reason: "Keyed twice",
      });
      expect(voided.status).toBe("void");
      expect(voided.narrative).toContain("Keyed twice");
    }),
  );

  it.effect("says what decides the tax while an invoice to another province is pending", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const client = yield* RpcTest.makeClient(InvoiceRpcs);
      const { customerCode, taxCode } = yield* customer();
      const hst = yield* fixtures.referenceCode("tax_code", zz("TX"), { ratePct: 15 });
      yield* sql`UPDATE customers SET region = 'AB' WHERE code = ${customerCode}`;
      const sites = yield* sql`
        INSERT INTO delivery_addresses (customer_code, number, name, region)
        VALUES (${customerCode}, 1, 'ZZ Near', 'AB'), (${customerCode}, 2, 'ZZ Far', 'NS')
        RETURNING id
      `.pipe(Effect.flatMap(decodeIds));
      const raise = (deliveryAddressId?: number) =>
        client.createManualInvoice({
          customerCode,
          ...(deliveryAddressId === undefined ? {} : { deliveryAddressId }),
          lines: [{ description: "Boxes", quantity: 1, price: 100 }],
        });
      expect((yield* raise()).taxCheck).toBeNull();
      expect((yield* raise(sites[0]!.id)).taxCheck).toBeNull();

      const far = yield* raise(sites[1]!.id);
      const check = {
        customer: { region: "AB", country: "CA" },
        customerTaxCode: taxCode,
        address: { region: "NS", country: "CA" },
        addressNumber: 2,
        addressTaxCode: null,
        ownTaxCode: false,
        lineTaxCodes: [taxCode],
      };
      expect(far.taxCheck).toEqual(check);
      // Setup has no code for Nova Scotia: it is taxed at the customer's, with a warning.
      expect(far.taxTotal).toBe(13);

      const changed = yield* client.updatePendingInvoice({
        invoiceNo: far.invoiceNo,
        lines: [{ invoiceLineId: far.lines[0]!.id, taxCode: hst }],
      });
      expect(changed.taxCheck).toEqual({ ...check, lineTaxCodes: [hst] });

      yield* client.issueInvoices({ invoiceNos: [far.invoiceNo] });
      const issued = yield* client.getInvoice({ invoiceNo: far.invoiceNo });
      expect(issued).toMatchObject({ status: "issued", taxCheck: null });
    }),
  );

  it.effect("moves invoices to issued and posted all-or-nothing", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(InvoiceRpcs);
      const { customerCode } = yield* customer();
      const a = yield* despatchInvoice(customerCode);
      const b = yield* despatchInvoice(customerCode);

      const early = yield* client
        .markInvoicesPosted({ invoiceNos: [a], postingRef: "BATCH-ZZ" })
        .pipe(Effect.flip);
      expect(early).toMatchObject({ _tag: "InvalidState", key: String(a) });

      yield* client.issueInvoices({ invoiceNos: [a] });
      const mixed = yield* client.issueInvoices({ invoiceNos: [a, b] }).pipe(Effect.flip);
      expect(mixed).toMatchObject({ _tag: "InvalidState", key: String(a) });
      const untouched = yield* client.getInvoice({ invoiceNo: b });
      expect(untouched.status).toBe("pending");

      const issued = yield* client.issueInvoices({ invoiceNos: [b] });
      expect(issued[0]!.issuedAt).toBeInstanceOf(Date);
      const posted = yield* client.markInvoicesPosted({
        invoiceNos: [a, b],
        postingRef: "BATCH-ZZ",
      });
      expect(posted.map((i) => [i.status, i.postingRef])).toEqual([
        ["posted", "BATCH-ZZ"],
        ["posted", "BATCH-ZZ"],
      ]);

      const voidDespatchInvoice = yield* client
        .voidInvoice({ invoiceNo: a, reason: "no" })
        .pipe(Effect.flip);
      expect(voidDespatchInvoice._tag).toBe("InvalidState");
      const missing = yield* client.issueInvoices({ invoiceNos: [1] }).pipe(Effect.flip);
      expect(missing._tag).toBe("NotFound");
    }),
  );

  it.effect(
    "holds a shipment's invoice until its signed BOL is in, for customers who want it",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const client = yield* RpcTest.makeClient(InvoiceRpcs);
        const { customerCode } = yield* customer();
        const other = yield* customer();
        const waiting = yield* despatchInvoice(customerCode);
        const free = yield* despatchInvoice(other.customerCode);
        expect((yield* client.getInvoice({ invoiceNo: waiting })).signedBol).toBeNull();
        yield* sql`UPDATE customers SET signed_bol_required = true WHERE code = ${customerCode}`;
        const pending = yield* client.getInvoice({ invoiceNo: waiting });
        expect(pending.signedBol).toBe("required");

        // The batch is all or nothing, as for any other reason.
        const refused = yield* client
          .issueInvoices({ invoiceNos: [free, waiting] })
          .pipe(Effect.flip);
        expect(refused).toMatchObject({ _tag: "InvalidState", key: String(waiting) });
        expect(refused.message).toContain(`BOL ${pending.despatchNo}`);
        expect((yield* client.getInvoice({ invoiceNo: free })).status).toBe("pending");

        // A manual invoice ships nothing, so there is no BOL to wait for.
        const manual = yield* client.createManualInvoice({
          customerCode,
          lines: [{ description: "ZZ tooling", quantity: 1, price: 10 }],
        });
        expect(manual.signedBol).toBeNull();
        yield* client.issueInvoices({ invoiceNos: [manual.invoiceNo] });

        yield* (yield* RpcTest.makeClient(DespatchRpcs)).uploadProofOfDelivery({
          despatchNo: pending.despatchNo!,
          fileName: "zz-signed.pdf",
          contentType: "application/pdf",
          data: new TextEncoder().encode("%PDF-1.4 ZZ test"),
        });
        const issued = yield* client.issueInvoices({ invoiceNos: [free, waiting] });
        expect(issued.map((i) => [i.status, i.signedBol])).toEqual(
          expect.arrayContaining([
            ["issued", "kept"],
            ["issued", null],
          ]),
        );
      }),
  );

  it.effect("won't issue an invoice with no tax code until the customer has one", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const client = yield* RpcTest.makeClient(InvoiceRpcs);
      const customerCode = yield* fixtures.customer(zz("C"));
      const invoiceNo = yield* despatchInvoice(customerCode);
      const raised = yield* client.getInvoice({ invoiceNo });
      expect(raised.lines.map((l) => [l.taxCode, l.taxValue])).toEqual([[null, 0]]);

      const refused = yield* client.issueInvoices({ invoiceNos: [invoiceNo] }).pipe(Effect.flip);
      expect(refused).toMatchObject({ _tag: "InvalidState", key: String(invoiceNo) });
      expect(refused.message).toContain(`customer ${customerCode} has none set`);
      expect((yield* client.getInvoice({ invoiceNo })).status).toBe("pending");

      // Setting the customer's code puts it, and its tax, on the pending invoice at issue.
      const taxCode = yield* fixtures.referenceCode("tax_code", zz("TX"), { ratePct: 5 });
      yield* sql`UPDATE customers SET tax_code = ${taxCode} WHERE code = ${customerCode}`;
      yield* client.issueInvoices({ invoiceNos: [invoiceNo] });
      const issued = yield* client.getInvoice({ invoiceNo });
      expect(issued.status).toBe("issued");
      expect(issued.lines.map((l) => [l.taxCode, l.taxRatePct, l.taxValue])).toEqual([
        [taxCode, 5, 50],
      ]);
      expect([issued.goodsTotal, issued.taxTotal, issued.total]).toEqual([1000, 50, 1050]);
    }),
  );

  it.effect("won't issue at 0% on a tax code with no rate, and charges it once there is one", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const client = yield* RpcTest.makeClient(InvoiceRpcs);
      // A code with no rate, as the OrderlineBOX import can leave a customer's code.
      const unrated = yield* fixtures.referenceCode("tax_code", zz("TX"), {});
      const customerCode = yield* fixtures.customer(zz("C"), { taxCode: unrated });
      const invoiceNo = yield* despatchInvoice(customerCode);
      const raised = yield* client.getInvoice({ invoiceNo });
      expect(raised.lines.map((l) => [l.taxCode, l.taxValue])).toEqual([[unrated, 0]]);

      const refused = yield* client.issueInvoices({ invoiceNos: [invoiceNo] }).pipe(Effect.flip);
      expect(refused).toMatchObject({ _tag: "InvalidState", key: String(invoiceNo) });
      expect(refused.message).toContain(`${unrated} (line 1)`);
      expect((yield* client.getInvoice({ invoiceNo })).status).toBe("pending");

      // Once the code has its rate, issuing charges it on the line raised at 0%.
      yield* sql`
        UPDATE reference_codes SET attributes = '{"ratePct": 13}'
        WHERE kind = 'tax_code' AND code = ${unrated}
      `;
      yield* client.issueInvoices({ invoiceNos: [invoiceNo] });
      const issued = yield* client.getInvoice({ invoiceNo });
      expect(issued.lines.map((l) => [l.taxRatePct, l.taxValue])).toEqual([[13, 130]]);
      expect([issued.goodsTotal, issued.taxTotal, issued.total]).toEqual([1000, 130, 1130]);
    }),
  );

  it.effect("keeps a pending line's goods when only its PO or gap changes", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const client = yield* RpcTest.makeClient(InvoiceRpcs);
      const { customerCode } = yield* customer();
      const invoiceNo = yield* despatchInvoice(customerCode);
      const line = (yield* client.getInvoice({ invoiceNo })).lines[0]!;
      expect(line.customerRef).toBe("");
      // The line carries what the customer calls the item, from its spec.
      yield* sql`
        UPDATE spec_versions SET customer_ref = 'ZZBOX32'
        WHERE id = (SELECT spec_version_id FROM parts WHERE id = ${line.partId})
      `;
      expect((yield* client.getInvoice({ invoiceNo })).lines[0]!.customerRef).toBe("ZZBOX32");
      // Goods that don't come from price x unit, as an imported line's can be.
      yield* sql`UPDATE invoice_lines SET goods_value = 600, tax_value = 78 WHERE id = ${line.id}`;
      yield* sql`
        UPDATE invoices SET goods_total = 600, tax_total = 78, total = 678
        WHERE invoice_no = ${invoiceNo}
      `;
      const edited = yield* client.updatePendingInvoice({
        invoiceNo,
        lines: [{ invoiceLineId: line.id, customerPo: "ZZ-PO-8", spaceBefore: true, price: 2.5 }],
      });
      expect(edited.lines[0]).toMatchObject({ customerPo: "ZZ-PO-8", goodsValue: 600 });
      expect(edited).toMatchObject({ goodsTotal: 600, taxTotal: 78, total: 678 });
      // A new price works the goods out again.
      const repriced = yield* client.updatePendingInvoice({
        invoiceNo,
        lines: [{ invoiceLineId: line.id, price: 2 }],
      });
      expect(repriced).toMatchObject({ goodsTotal: 800, taxTotal: 104, total: 904 });
    }),
  );

  it.effect("bills goods at the quantity and price as stored, to 2 and 3 decimals", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(InvoiceRpcs);
      const { customerCode } = yield* customer();
      const invoice = yield* client.createManualInvoice({
        customerCode,
        lines: [
          { description: "Boxes", quantity: 10000, price: 0.12345 },
          { description: "Ink", quantity: 1.234, price: 100 },
        ],
      });
      // 0.123 (as printed) x 10,000 = 1,230.00, not 1,234.50.
      expect(invoice.lines[0]).toMatchObject({ price: 0.123, goodsValue: 1230 });
      // The quantity too: 1.23 (as printed) x 100 = 123.00, not 123.40.
      expect(invoice.lines[1]).toMatchObject({ quantity: 1.23, goodsValue: 123 });
    }),
  );

  it.effect("won't ship stock on a manual invoice to an account on stop without an override", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const client = yield* RpcTest.makeClient(InvoiceRpcs);
      const { customerCode } = yield* customer();
      const { specVersionId } = yield* fixtures.spec(customerCode);
      const partId = yield* fixtures.finishedPart(specVersionId, customerCode);
      yield* (yield* StockLedger)
        .receive({
          type: "production_receipt",
          partId,
          quantity: 100,
          unitCost: 1,
          reference: "ZZ",
        })
        .pipe(Effect.orDie);
      yield* sql`UPDATE customers SET credit_status = 'on_stop' WHERE code = ${customerCode}`;
      const line = { description: "", partId, quantity: 10, price: 1, costPrice: 1 };

      const refused = yield* client
        .createManualInvoice({ customerCode, invoiceOnly: false, lines: [line] })
        .pipe(Effect.flip);
      expect(refused).toMatchObject({ _tag: "InvalidState", key: customerCode });
      // Billing alone takes no stock, so it needs no override.
      const billOnly = yield* client.createManualInvoice({ customerCode, lines: [line] });
      expect(billOnly.invoiceOnly).toBe(true);

      // A despatch override lets one through, and is used up by it.
      yield* sql`
        INSERT INTO credit_overrides (customer_code, kind, reason)
        VALUES (${customerCode}, 'despatch', 'ZZ approved')
      `;
      const shipped = yield* client.createManualInvoice({
        customerCode,
        invoiceOnly: false,
        lines: [line],
      });
      const [used] = yield* sql<{ usedRef: number | null }>`
        SELECT used_ref AS "usedRef" FROM credit_overrides WHERE customer_code = ${customerCode}
      `;
      expect(used?.usedRef).toBe(shipped.invoiceNo);
      const again = yield* client
        .createManualInvoice({ customerCode, invoiceOnly: false, lines: [line] })
        .pipe(Effect.flip);
      expect(again._tag).toBe("InvalidState");
    }),
  );

  it.effect("issues an exempt customer's invoice at 0% on its zero-rated code", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(InvoiceRpcs);
      const exempt = yield* fixtures.referenceCode("tax_code", zz("TX"), { ratePct: 0 });
      const customerCode = yield* fixtures.customer(zz("C"), { taxCode: exempt });
      const invoiceNo = yield* despatchInvoice(customerCode);
      const [issued] = yield* client.issueInvoices({ invoiceNos: [invoiceNo] });
      expect([issued!.status, issued!.taxTotal]).toEqual(["issued", 0]);
      const detail = yield* client.getInvoice({ invoiceNo });
      expect(detail.lines.map((l) => l.taxCode)).toEqual([exempt]);
    }),
  );

  it.effect("credits what was invoiced, pro rata, and never more", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(InvoiceRpcs);
      const { customerCode } = yield* customer();
      const invoiceNo = yield* despatchInvoice(customerCode);
      const invoice = yield* client.getInvoice({ invoiceNo });
      const lineId = invoice.lines[0]!.id;

      const unissued = yield* client
        .createCreditNote({
          invoiceNo,
          narrative: "Damaged",
          goodsBack: "not_returned",
          lines: [{ invoiceLineId: lineId, quantity: 1 }],
        })
        .pipe(Effect.flip);
      expect(unissued._tag).toBe("InvalidState");
      yield* client.issueInvoices({ invoiceNos: [invoiceNo] });

      const credit = yield* client.createCreditNote({
        invoiceNo,
        narrative: "Damaged",
        goodsBack: "restocked",
        lines: [{ invoiceLineId: lineId, quantity: 100 }],
      });
      expect(credit.invoiceNo).toBeGreaterThanOrEqual(900000);
      expect(credit).toMatchObject({
        type: "credit_note",
        creditedInvoiceNo: invoiceNo,
        goodsBack: "restocked",
        goodsTotal: 250,
        taxTotal: 32.5,
        total: 282.5,
      });
      expect(credit.lines[0]!.creditedLineId).toBe(lineId);

      const tooMuch = yield* client
        .createCreditNote({
          invoiceNo,
          narrative: "More",
          goodsBack: "not_returned",
          lines: [{ invoiceLineId: lineId, quantity: 301 }],
        })
        .pipe(Effect.flip);
      expect(tooMuch._tag).toBe("ValidationFailed");
      const foreignLine = yield* client
        .createCreditNote({
          invoiceNo,
          narrative: "x",
          goodsBack: "not_returned",
          lines: [{ invoiceLineId: 1, quantity: 1 }],
        })
        .pipe(Effect.flip);
      expect(foreignLine._tag).toBe("ValidationFailed");

      // A voided credit note frees its quantity again.
      yield* client.voidInvoice({ invoiceNo: credit.invoiceNo, reason: "Wrong invoice" });
      const rest = yield* client.createCreditNote({
        invoiceNo,
        narrative: "All of it",
        goodsBack: "not_returned",
        lines: [{ invoiceLineId: lineId, quantity: 400 }],
      });
      expect(rest.total).toBe(1130);

      const withCredits = yield* client.getInvoice({ invoiceNo });
      expect(withCredits.creditNotes.map((c) => [c.invoiceNo, c.status])).toEqual([
        [credit.invoiceNo, "void"],
        [rest.invoiceNo, "pending"],
      ]);
      const ofCustomer = yield* client.listInvoices({ customerCode, type: "credit_note" });
      expect(ofCustomer.map((c) => c.invoiceNo)).toEqual([rest.invoiceNo, credit.invoiceNo]);

      const creditACredit = yield* client
        .createCreditNote({
          invoiceNo: rest.invoiceNo,
          narrative: "x",
          goodsBack: "not_returned",
          lines: [{ invoiceLineId: rest.lines[0]!.id, quantity: 1 }],
        })
        .pipe(Effect.flip);
      expect(creditACredit._tag).toBe("InvalidState");
    }),
  );

  it.effect("blanks invoice amounts without prices.view and costs without costs.view", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(InvoiceRpcs);
      const { customerCode } = yield* customer();
      const invoiceNo = yield* despatchInvoice(customerCode);

      const viewer = yield* client.getInvoice({ invoiceNo }).pipe(asRoles(["readonly"]));
      expect(viewer).toMatchObject({ goodsTotal: null, taxTotal: null, total: null });
      expect(viewer.lines[0]).toMatchObject({
        quantity: 400,
        price: null,
        goodsValue: null,
        taxValue: null,
        costPrice: null,
      });
      expect(viewer.taxes[0]).toMatchObject({ ratePct: 13, goodsValue: null, taxValue: null });
      const [listed] = yield* client.listInvoices({ customerCode }).pipe(asRoles(["production"]));
      expect(listed).toMatchObject({ invoiceNo, total: null });

      // Purchasing sees costs but no selling values; accounts everything.
      const buyer = yield* client.getInvoice({ invoiceNo }).pipe(asRoles(["purchasing"]));
      expect(buyer.total).toBeNull();
      expect(buyer.lines[0]?.costPrice).toEqual(expect.any(Number));
      const office = yield* client.getInvoice({ invoiceNo }).pipe(asRoles(["accounts"]));
      expect(office).toMatchObject({ goodsTotal: 1000, taxTotal: 130, total: 1130 });
      expect(office.lines[0]).toMatchObject({ price: 2.5, goodsValue: 1000 });
    }),
  );

  it.effect("corrects a pending invoice's prices, tax, PO and notes, and refuses once issued", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(InvoiceRpcs);
      const { customerCode } = yield* customer();
      const gst5 = yield* fixtures.referenceCode("tax_code", zz("TX"), { ratePct: 5 });
      const invoiceNo = yield* despatchInvoice(customerCode);
      const before = yield* client.getInvoice({ invoiceNo });
      expect(before).toMatchObject({ goodsTotal: 1000, taxTotal: 130, total: 1130 });
      const line = before.lines[0]!;
      expect(line).toMatchObject({ orderNo: before.salesOrderNo, customerPo: "" });

      // 400 at 2.25 = 900, now taxed at 5% = 45.
      const after = yield* client.updatePendingInvoice({
        invoiceNo,
        customerPo: " ZZ-PO-7 ",
        narrative: "Price agreed by phone",
        lines: [{ invoiceLineId: line.id, price: 2.25, taxCode: gst5, customerPo: "ZZ-PO-7" }],
      });
      expect(after).toMatchObject({
        status: "pending",
        customerPo: "ZZ-PO-7",
        narrative: "Price agreed by phone",
        goodsTotal: 900,
        taxTotal: 45,
        total: 945,
      });
      expect(after.lines[0]).toMatchObject({
        price: 2.25,
        goodsValue: 900,
        taxCode: gst5,
        taxRatePct: 5,
        taxValue: 45,
        customerPo: "ZZ-PO-7",
      });
      expect(after.lines[0]?.spaceBefore).toBe(false);
      // Leaving a field out keeps it.
      const kept = yield* client.updatePendingInvoice({ invoiceNo, lines: [] });
      expect(kept).toMatchObject({ customerPo: "ZZ-PO-7", total: 945 });
      // A gap above a line is layout only: price, tax and totals stay as they were.
      const spaced = yield* client.updatePendingInvoice({
        invoiceNo,
        lines: [{ invoiceLineId: line.id, spaceBefore: true }],
      });
      expect(spaced).toMatchObject({ goodsTotal: 900, taxTotal: 45, total: 945 });
      expect(spaced.lines[0]).toMatchObject({ spaceBefore: true, price: 2.25, taxValue: 45 });

      const unknown = yield* client
        .updatePendingInvoice({
          invoiceNo,
          lines: [{ invoiceLineId: line.id, taxCode: "ZZNOPE" as never }],
        })
        .pipe(Effect.flip);
      expect(unknown._tag).toBe("UnknownReference");
      const foreign = yield* client
        .updatePendingInvoice({ invoiceNo, lines: [{ invoiceLineId: 1, price: 1 }] })
        .pipe(Effect.flip);
      expect(foreign._tag).toBe("ValidationFailed");
      const floor = yield* client
        .updatePendingInvoice({ invoiceNo, narrative: "x" })
        .pipe(asRoles(["shopfloor"]), Effect.flip);
      expect(floor).toMatchObject({ _tag: "Forbidden", permission: "invoicing.edit" });

      yield* client.issueInvoices({ invoiceNos: [invoiceNo] });
      const issued = yield* client
        .updatePendingInvoice({ invoiceNo, lines: [{ invoiceLineId: line.id, price: 1 }] })
        .pipe(Effect.flip);
      expect(issued).toMatchObject({ _tag: "InvalidState" });
      expect((issued as { message: string }).message).toContain("amend it instead");

      // A credit note is voided and raised again, not changed.
      const note = yield* client.createCreditNote({
        invoiceNo,
        narrative: "ZZ test",
        goodsBack: "not_returned",
        lines: [{ invoiceLineId: line.id, quantity: 10 }],
      });
      const credit = yield* client
        .updatePendingInvoice({ invoiceNo: note.invoiceNo, narrative: "x" })
        .pipe(Effect.flip);
      expect(credit._tag).toBe("InvalidState");
      expect((yield* client.getInvoice({ invoiceNo: note.invoiceNo })).lines[0]).toMatchObject({
        orderNo: before.salesOrderNo,
        customerPo: "ZZ-PO-7",
      });
    }),
  );

  it.effect("adds a forgotten charge to a pending shipment invoice, and takes it off again", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(InvoiceRpcs);
      const { customerCode, taxCode } = yield* customer();
      const zeroRated = yield* fixtures.referenceCode("tax_code", zz("TX"), { ratePct: 0 });
      const rush = yield* fixtures.referenceCode("charge_type", zz("CH"), { price: 45 });
      const invoiceNo = yield* despatchInvoice(customerCode);
      const goods = (yield* client.getInvoice({ invoiceNo })).lines[0]!;

      // Two of a 45.00 charge item at the customer's 13%, and one typed at a code of its own.
      const added = yield* client.updatePendingInvoice({
        invoiceNo,
        addLines: [
          { chargeType: rush, quantity: 2 },
          { description: "ZZ die", quantity: 1, price: 100, taxCode: zeroRated },
        ],
      });
      expect(added).toMatchObject({ goodsTotal: 1190, taxTotal: 141.7, total: 1331.7 });
      expect(added.lines).toMatchObject([
        { lineNo: 1, addedByHand: false },
        {
          lineNo: 2,
          isCharge: true,
          addedByHand: true,
          goodsValue: 90,
          taxCode,
          spaceBefore: true,
        },
        { lineNo: 3, description: "ZZ die", goodsValue: 100, taxValue: 0 },
      ]);

      const goodsStay = yield* client
        .updatePendingInvoice({ invoiceNo, removeLineIds: [goods.id] })
        .pipe(Effect.flip);
      expect(goodsStay._tag).toBe("ValidationFailed");
      const unpriced = yield* client
        .updatePendingInvoice({ invoiceNo, addLines: [{ description: "ZZ", quantity: 1 }] })
        .pipe(Effect.flip);
      expect(unpriced).toMatchObject({ message: "New line 1 needs a price" });
      const removed = yield* client.updatePendingInvoice({
        invoiceNo,
        removeLineIds: [added.lines[2]!.id],
      });
      expect(removed).toMatchObject({ goodsTotal: 1090, taxTotal: 141.7 });

      yield* client.issueInvoices({ invoiceNos: [invoiceNo] });
      const late = yield* client
        .updatePendingInvoice({ invoiceNo, addLines: [{ chargeType: rush, quantity: 1 }] })
        .pipe(Effect.flip);
      expect(late._tag).toBe("InvalidState");
    }),
  );

  it.effect("keeps issuing, crediting and manual invoices to the roles that hold them", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(InvoiceRpcs);
      const { customerCode } = yield* customer();
      const invoiceNo = yield* despatchInvoice(customerCode);

      const issue = yield* client
        .issueInvoices({ invoiceNos: [invoiceNo] })
        .pipe(asRoles(["readonly"]), Effect.flip);
      expect(issue).toMatchObject({ _tag: "Forbidden", permission: "invoices.issue" });
      const voided = yield* client
        .voidInvoice({ invoiceNo, reason: "ZZ test" })
        .pipe(asRoles(["sales"]), Effect.flip);
      expect(voided).toMatchObject({ _tag: "Forbidden", permission: "invoices.credit" });
      const manual = yield* client
        .createManualInvoice({
          customerCode,
          lines: [{ description: "ZZ sundry", quantity: 1, price: 10 }],
        })
        .pipe(asRoles(["readonly"]), Effect.flip);
      expect(manual).toMatchObject({ _tag: "Forbidden", permission: "invoicing.edit" });
    }),
  );
});
