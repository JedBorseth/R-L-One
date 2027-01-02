import { expect } from "@effect/vitest";
import type { IsoDate } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { DespatchHandlers } from "../src/despatch/handlers.ts";
import { InvoiceHandlers } from "../src/invoicing/handlers.ts";
import { Sequences, StockLedger } from "../src/shared/index.ts";
import { asRoles, fixtures, layer, refusedAs, rpc, sql, testLayer, zz } from "./support.ts";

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
    const despatch = yield* rpc.createDespatch({
      customerCode,
      lines: [{ salesOrderLineId: line!.id, quantity: 400 }],
    });
    return despatch.invoiceNo!;
  }).pipe(Effect.orDie);

layer(testLayer(Layer.mergeAll(DespatchHandlers, InvoiceHandlers)))("invoice RPCs", (it) => {
  it("returns what the printed invoice shows: addresses, terms and GST and PST apart", function* () {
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
    const created = yield* rpc.createManualInvoice({
      customerCode,
      deliveryAddressId: site!.id,
      lines: [
        { description: "Boxes", quantity: 2500, price: 400.01, priceUnitCode: "THO" },
        { description: "Plates", quantity: 1, price: 99.99 },
      ],
    });
    const invoice = yield* rpc.getInvoice({ invoiceNo: created.invoiceNo });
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
    // 1000.03 + 99.99 = 1100.02 of goods, taxed under each name.
    const [gst, pst] = invoice.taxes;
    expect(invoice.taxes).toHaveLength(2);
    expect(gst).toMatchObject({ name: "GST", ratePct: 5, goodsValue: 1100.02 });
    expect(pst).toMatchObject({ name: "PST", ratePct: 7, registrationNo: "ZZ PST 1" });
    expect(invoice.priceUnits.find((u) => u.code === "THO")?.perValue).toBe(1000);
    // Reading it for printing leaves it pending.
    expect(invoice.status).toBe("pending");
  });

  it("creates a manual invoice with the customer's tax code by default", function* () {
    const { customerCode, taxCode } = yield* customer();
    const zeroRated = yield* fixtures.referenceCode("tax_code", zz("TX"), { ratePct: 0 });
    const invoice = yield* rpc.createManualInvoice({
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

    yield* rpc
      .createManualInvoice({
        customerCode,
        lines: [{ description: "x", quantity: 1, price: 1, priceUnitCode: "NOPE" }],
      })
      .pipe(refusedAs("UnknownReference", { field: "lines[0].priceUnitCode" }));

    const listed = yield* rpc.listInvoices({ customerCode, type: "manual_invoice" });
    expect(listed.map((i) => i.invoiceNo)).toEqual([invoice.invoiceNo]);

    const voided = yield* rpc.voidInvoice({
      invoiceNo: invoice.invoiceNo,
      reason: "Keyed twice",
    });
    expect(voided.status).toBe("void");
    expect(voided.narrative).toContain("Keyed twice");
  });

  it("says what decides the tax while an invoice to another province is pending", function* () {
    const { customerCode, taxCode } = yield* customer();
    const hst = yield* fixtures.referenceCode("tax_code", zz("TX"), { ratePct: 15 });
    yield* sql`UPDATE customers SET region = 'AB' WHERE code = ${customerCode}`;
    const sites = yield* sql`
        INSERT INTO delivery_addresses (customer_code, number, name, region)
        VALUES (${customerCode}, 1, 'ZZ Near', 'AB'), (${customerCode}, 2, 'ZZ Far', 'NS')
        RETURNING id
      `.pipe(Effect.flatMap(decodeIds));
    const raise = (deliveryAddressId?: number) =>
      rpc.createManualInvoice({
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
      addsPst: false,
      lineTaxCodes: [taxCode],
    };
    expect(far.taxCheck).toEqual(check);
    // Setup has no code for Nova Scotia: it is taxed at the customer's, with a warning.
    expect(far.taxTotal).toBe(13);

    const changed = yield* rpc.updatePendingInvoice({
      invoiceNo: far.invoiceNo,
      lines: [{ invoiceLineId: far.lines[0]!.id, taxCode: hst }],
    });
    expect(changed.taxCheck).toEqual({ ...check, lineTaxCodes: [hst] });

    yield* rpc.issueInvoices({ invoiceNos: [far.invoiceNo] });
    const issued = yield* rpc.getInvoice({ invoiceNo: far.invoiceNo });
    expect(issued).toMatchObject({ status: "issued", taxCheck: null });
  });

  it("moves invoices to issued and posted all-or-nothing", function* () {
    const { customerCode } = yield* customer();
    const a = yield* despatchInvoice(customerCode);
    const b = yield* despatchInvoice(customerCode);

    yield* rpc
      .markInvoicesPosted({ invoiceNos: [a], postingRef: "BATCH-ZZ" })
      .pipe(refusedAs("InvalidState", { key: String(a) }));

    yield* rpc.issueInvoices({ invoiceNos: [a] });
    yield* rpc
      .issueInvoices({ invoiceNos: [a, b] })
      .pipe(refusedAs("InvalidState", { key: String(a) }));
    const untouched = yield* rpc.getInvoice({ invoiceNo: b });
    expect(untouched.status).toBe("pending");

    const issued = yield* rpc.issueInvoices({ invoiceNos: [b] });
    expect(issued[0]!.issuedAt).toBeInstanceOf(Date);
    const posted = yield* rpc.markInvoicesPosted({
      invoiceNos: [a, b],
      postingRef: "BATCH-ZZ",
    });
    expect(posted.map((i) => [i.status, i.postingRef])).toEqual([
      ["posted", "BATCH-ZZ"],
      ["posted", "BATCH-ZZ"],
    ]);

    yield* rpc.voidInvoice({ invoiceNo: a, reason: "no" }).pipe(refusedAs("InvalidState"));
    yield* rpc.issueInvoices({ invoiceNos: [1] }).pipe(refusedAs("NotFound"));
  });

  it("holds a shipment's invoice until its signed BOL is in, for customers who want it", function* () {
    const { customerCode } = yield* customer();
    const other = yield* customer();
    const waiting = yield* despatchInvoice(customerCode);
    const free = yield* despatchInvoice(other.customerCode);
    expect((yield* rpc.getInvoice({ invoiceNo: waiting })).signedBol).toBeNull();
    yield* sql`UPDATE customers SET signed_bol_required = true WHERE code = ${customerCode}`;
    const pending = yield* rpc.getInvoice({ invoiceNo: waiting });
    expect(pending.signedBol).toBe("required");

    // The batch is all or nothing, as for any other reason.
    const refused = yield* rpc
      .issueInvoices({ invoiceNos: [free, waiting] })
      .pipe(refusedAs("InvalidState", { key: String(waiting) }));
    expect(refused.message).toContain(`BOL ${pending.despatchNo}`);
    expect((yield* rpc.getInvoice({ invoiceNo: free })).status).toBe("pending");

    // A manual invoice ships nothing, so there is no BOL to wait for.
    const manual = yield* rpc.createManualInvoice({
      customerCode,
      lines: [{ description: "ZZ tooling", quantity: 1, price: 10 }],
    });
    expect(manual.signedBol).toBeNull();
    yield* rpc.issueInvoices({ invoiceNos: [manual.invoiceNo] });

    yield* rpc.uploadProofOfDelivery({
      despatchNo: pending.despatchNo!,
      fileName: "zz-signed.pdf",
      contentType: "application/pdf",
      data: new TextEncoder().encode("%PDF-1.4 ZZ test"),
    });
    const issued = yield* rpc.issueInvoices({ invoiceNos: [free, waiting] });
    expect(issued.map((i) => [i.status, i.signedBol])).toEqual(
      expect.arrayContaining([
        ["issued", "kept"],
        ["issued", null],
      ]),
    );
  });

  it("won't issue an invoice with no tax code until the customer has one", function* () {
    const customerCode = yield* fixtures.customer(zz("C"));
    const invoiceNo = yield* despatchInvoice(customerCode);
    const raised = yield* rpc.getInvoice({ invoiceNo });
    expect(raised.lines.map((l) => [l.taxCode, l.taxValue])).toEqual([[null, 0]]);

    const refused = yield* rpc
      .issueInvoices({ invoiceNos: [invoiceNo] })
      .pipe(refusedAs("InvalidState", { key: String(invoiceNo) }));
    expect(refused.message).toContain(`customer ${customerCode} has none set`);
    expect((yield* rpc.getInvoice({ invoiceNo })).status).toBe("pending");

    // Setting the customer's code puts it, and its tax, on the pending invoice at issue.
    const taxCode = yield* fixtures.referenceCode("tax_code", zz("TX"), { ratePct: 5 });
    yield* sql`UPDATE customers SET tax_code = ${taxCode} WHERE code = ${customerCode}`;
    yield* rpc.issueInvoices({ invoiceNos: [invoiceNo] });
    const issued = yield* rpc.getInvoice({ invoiceNo });
    expect(issued.status).toBe("issued");
    expect(issued.lines.map((l) => [l.taxCode, l.taxRatePct, l.taxValue])).toEqual([
      [taxCode, 5, 50],
    ]);
    expect([issued.goodsTotal, issued.taxTotal, issued.total]).toEqual([1000, 50, 1050]);
  });

  it("won't issue at 0% on a tax code with no rate, and charges it once there is one", function* () {
    // A code with no rate, as the OrderlineBOX import can leave a customer's code.
    const unrated = yield* fixtures.referenceCode("tax_code", zz("TX"), {});
    const customerCode = yield* fixtures.customer(zz("C"), { taxCode: unrated });
    const invoiceNo = yield* despatchInvoice(customerCode);
    const raised = yield* rpc.getInvoice({ invoiceNo });
    expect(raised.lines.map((l) => [l.taxCode, l.taxValue])).toEqual([[unrated, 0]]);

    const refused = yield* rpc
      .issueInvoices({ invoiceNos: [invoiceNo] })
      .pipe(refusedAs("InvalidState", { key: String(invoiceNo) }));
    expect(refused.message).toContain(`${unrated} (line 1)`);
    expect((yield* rpc.getInvoice({ invoiceNo })).status).toBe("pending");

    // Once the code has its rate, issuing charges it on the line raised at 0%.
    yield* sql`
        UPDATE reference_codes SET attributes = '{"ratePct": 13}'
        WHERE kind = 'tax_code' AND code = ${unrated}
      `;
    yield* rpc.issueInvoices({ invoiceNos: [invoiceNo] });
    const issued = yield* rpc.getInvoice({ invoiceNo });
    expect(issued.lines.map((l) => [l.taxRatePct, l.taxValue])).toEqual([[13, 130]]);
    expect([issued.goodsTotal, issued.taxTotal, issued.total]).toEqual([1000, 130, 1130]);
  });

  it("keeps a pending line's goods when only its PO or gap changes", function* () {
    const { customerCode } = yield* customer();
    const invoiceNo = yield* despatchInvoice(customerCode);
    const line = (yield* rpc.getInvoice({ invoiceNo })).lines[0]!;
    expect(line.customerRef).toBe("");
    // The line carries what the customer calls the item, from its spec.
    yield* sql`
        UPDATE spec_versions SET customer_ref = 'ZZBOX32'
        WHERE id = (SELECT spec_version_id FROM parts WHERE id = ${line.partId})
      `;
    expect((yield* rpc.getInvoice({ invoiceNo })).lines[0]!.customerRef).toBe("ZZBOX32");
    // Goods that don't come from price x unit, as an imported line's can be.
    yield* sql`UPDATE invoice_lines SET goods_value = 600, tax_value = 78 WHERE id = ${line.id}`;
    yield* sql`
        UPDATE invoices SET goods_total = 600, tax_total = 78, total = 678
        WHERE invoice_no = ${invoiceNo}
      `;
    const edited = yield* rpc.updatePendingInvoice({
      invoiceNo,
      lines: [{ invoiceLineId: line.id, customerPo: "ZZ-PO-8", spaceBefore: true, price: 2.5 }],
    });
    expect(edited.lines[0]).toMatchObject({ customerPo: "ZZ-PO-8", goodsValue: 600 });
    expect(edited).toMatchObject({ goodsTotal: 600, taxTotal: 78, total: 678 });
    // A new price works the goods out again.
    const repriced = yield* rpc.updatePendingInvoice({
      invoiceNo,
      lines: [{ invoiceLineId: line.id, price: 2 }],
    });
    expect(repriced).toMatchObject({ goodsTotal: 800, taxTotal: 104, total: 904 });
  });

  it("bills goods at the quantity and price as stored, to 2 and 3 decimals", function* () {
    const { customerCode } = yield* customer();
    const invoice = yield* rpc.createManualInvoice({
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
  });

  it("won't ship stock on a manual invoice to an account on stop without an override", function* () {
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

    yield* rpc
      .createManualInvoice({ customerCode, invoiceOnly: false, lines: [line] })
      .pipe(refusedAs("InvalidState", { key: customerCode }));
    // Billing alone takes no stock, so it needs no override.
    const billOnly = yield* rpc.createManualInvoice({ customerCode, lines: [line] });
    expect(billOnly.invoiceOnly).toBe(true);

    // A despatch override lets one through, and is used up by it.
    yield* sql`
        INSERT INTO credit_overrides (customer_code, kind, reason)
        VALUES (${customerCode}, 'despatch', 'ZZ approved')
      `;
    const shipped = yield* rpc.createManualInvoice({
      customerCode,
      invoiceOnly: false,
      lines: [line],
    });
    const [used] = yield* sql<{ usedRef: number | null }>`
        SELECT used_ref AS "usedRef" FROM credit_overrides WHERE customer_code = ${customerCode}
      `;
    expect(used?.usedRef).toBe(shipped.invoiceNo);
    yield* rpc
      .createManualInvoice({ customerCode, invoiceOnly: false, lines: [line] })
      .pipe(refusedAs("InvalidState"));
  });

  it("credits what was invoiced, pro rata, and never more", function* () {
    const { customerCode } = yield* customer();
    const invoiceNo = yield* despatchInvoice(customerCode);
    const invoice = yield* rpc.getInvoice({ invoiceNo });
    const lineId = invoice.lines[0]!.id;

    yield* rpc
      .createCreditNote({
        invoiceNo,
        narrative: "Damaged",
        goodsBack: "not_returned",
        lines: [{ invoiceLineId: lineId, quantity: 1 }],
      })
      .pipe(refusedAs("InvalidState"));
    yield* rpc.issueInvoices({ invoiceNos: [invoiceNo] });

    const credit = yield* rpc.createCreditNote({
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

    yield* rpc
      .createCreditNote({
        invoiceNo,
        narrative: "More",
        goodsBack: "not_returned",
        lines: [{ invoiceLineId: lineId, quantity: 301 }],
      })
      .pipe(refusedAs("ValidationFailed"));
    yield* rpc
      .createCreditNote({
        invoiceNo,
        narrative: "x",
        goodsBack: "not_returned",
        lines: [{ invoiceLineId: 1, quantity: 1 }],
      })
      .pipe(refusedAs("ValidationFailed"));

    // A voided credit note frees its quantity again.
    yield* rpc.voidInvoice({ invoiceNo: credit.invoiceNo, reason: "Wrong invoice" });
    const rest = yield* rpc.createCreditNote({
      invoiceNo,
      narrative: "All of it",
      goodsBack: "not_returned",
      lines: [{ invoiceLineId: lineId, quantity: 400 }],
    });
    expect(rest.total).toBe(1130);

    const withCredits = yield* rpc.getInvoice({ invoiceNo });
    expect(withCredits.creditNotes.map((c) => [c.invoiceNo, c.status])).toEqual([
      [credit.invoiceNo, "void"],
      [rest.invoiceNo, "pending"],
    ]);
    const ofCustomer = yield* rpc.listInvoices({ customerCode, type: "credit_note" });
    expect(ofCustomer.map((c) => c.invoiceNo)).toEqual([rest.invoiceNo, credit.invoiceNo]);

    yield* rpc
      .createCreditNote({
        invoiceNo: rest.invoiceNo,
        narrative: "x",
        goodsBack: "not_returned",
        lines: [{ invoiceLineId: rest.lines[0]!.id, quantity: 1 }],
      })
      .pipe(refusedAs("InvalidState"));
  });

  it("blanks invoice amounts without prices.view and costs without costs.view", function* () {
    const { customerCode } = yield* customer();
    const invoiceNo = yield* despatchInvoice(customerCode);

    const viewer = yield* rpc.getInvoice({ invoiceNo }).pipe(asRoles(["readonly"]));
    expect(viewer).toMatchObject({ goodsTotal: null, taxTotal: null, total: null });
    expect(viewer.lines[0]).toMatchObject({
      quantity: 400,
      price: null,
      goodsValue: null,
      taxValue: null,
      costPrice: null,
    });
    expect(viewer.taxes[0]).toMatchObject({ ratePct: 13, goodsValue: null, taxValue: null });
    const [listed] = yield* rpc.listInvoices({ customerCode }).pipe(asRoles(["production"]));
    expect(listed).toMatchObject({ invoiceNo, total: null });

    // Purchasing sees costs but no selling values; accounts everything.
    const buyer = yield* rpc.getInvoice({ invoiceNo }).pipe(asRoles(["purchasing"]));
    expect(buyer.total).toBeNull();
    expect(buyer.lines[0]?.costPrice).toEqual(expect.any(Number));
    const office = yield* rpc.getInvoice({ invoiceNo }).pipe(asRoles(["accounts"]));
    expect(office).toMatchObject({ goodsTotal: 1000, taxTotal: 130, total: 1130 });
    expect(office.lines[0]).toMatchObject({ price: 2.5, goodsValue: 1000 });
  });

  it("corrects a pending invoice's prices, tax, PO and notes, and refuses once issued", function* () {
    const { customerCode } = yield* customer();
    const gst5 = yield* fixtures.referenceCode("tax_code", zz("TX"), { ratePct: 5 });
    const invoiceNo = yield* despatchInvoice(customerCode);
    const before = yield* rpc.getInvoice({ invoiceNo });
    expect(before).toMatchObject({ goodsTotal: 1000, taxTotal: 130, total: 1130 });
    const line = before.lines[0]!;
    expect(line).toMatchObject({ orderNo: before.salesOrderNo, customerPo: "" });

    // 400 at 2.25 = 900, now taxed at 5% = 45.
    const after = yield* rpc.updatePendingInvoice({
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
    const kept = yield* rpc.updatePendingInvoice({ invoiceNo, lines: [] });
    expect(kept).toMatchObject({ customerPo: "ZZ-PO-7", total: 945 });
    // A gap above a line is layout only: price, tax and totals stay as they were.
    const spaced = yield* rpc.updatePendingInvoice({
      invoiceNo,
      lines: [{ invoiceLineId: line.id, spaceBefore: true }],
    });
    expect(spaced).toMatchObject({ goodsTotal: 900, taxTotal: 45, total: 945 });
    expect(spaced.lines[0]).toMatchObject({ spaceBefore: true, price: 2.25, taxValue: 45 });

    yield* rpc
      .updatePendingInvoice({
        invoiceNo,
        lines: [{ invoiceLineId: line.id, taxCode: "ZZNOPE" as never }],
      })
      .pipe(refusedAs("UnknownReference"));
    yield* rpc
      .updatePendingInvoice({ invoiceNo, lines: [{ invoiceLineId: 1, price: 1 }] })
      .pipe(refusedAs("ValidationFailed"));
    yield* rpc
      .updatePendingInvoice({ invoiceNo, narrative: "x" })
      .pipe(asRoles(["shopfloor"]), refusedAs("Forbidden", { permission: "invoicing.edit" }));

    yield* rpc.issueInvoices({ invoiceNos: [invoiceNo] });
    const issued = yield* rpc
      .updatePendingInvoice({ invoiceNo, lines: [{ invoiceLineId: line.id, price: 1 }] })
      .pipe(refusedAs("InvalidState"));
    expect((issued as { message: string }).message).toContain("amend it instead");

    // A credit note is voided and raised again, not changed.
    const note = yield* rpc.createCreditNote({
      invoiceNo,
      narrative: "ZZ test",
      goodsBack: "not_returned",
      lines: [{ invoiceLineId: line.id, quantity: 10 }],
    });
    yield* rpc
      .updatePendingInvoice({ invoiceNo: note.invoiceNo, narrative: "x" })
      .pipe(refusedAs("InvalidState"));
    expect((yield* rpc.getInvoice({ invoiceNo: note.invoiceNo })).lines[0]).toMatchObject({
      orderNo: before.salesOrderNo,
      customerPo: "ZZ-PO-7",
    });
  });

  it("adds a forgotten charge to a pending shipment invoice, and takes it off again", function* () {
    const { customerCode, taxCode } = yield* customer();
    const zeroRated = yield* fixtures.referenceCode("tax_code", zz("TX"), { ratePct: 0 });
    const rush = yield* fixtures.referenceCode("charge_type", zz("CH"), { price: 45 });
    const invoiceNo = yield* despatchInvoice(customerCode);
    const goods = (yield* rpc.getInvoice({ invoiceNo })).lines[0]!;

    // Two of a 45.00 charge item at the customer's 13%, and one typed at a code of its own.
    const added = yield* rpc.updatePendingInvoice({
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

    yield* rpc
      .updatePendingInvoice({ invoiceNo, removeLineIds: [goods.id] })
      .pipe(refusedAs("ValidationFailed"));
    const unpriced = yield* rpc
      .updatePendingInvoice({ invoiceNo, addLines: [{ description: "ZZ", quantity: 1 }] })
      .pipe(Effect.flip);
    expect(unpriced).toMatchObject({ message: "New line 1 needs a price" });
    const removed = yield* rpc.updatePendingInvoice({
      invoiceNo,
      removeLineIds: [added.lines[2]!.id],
    });
    expect(removed).toMatchObject({ goodsTotal: 1090, taxTotal: 141.7 });

    yield* rpc.issueInvoices({ invoiceNos: [invoiceNo] });
    yield* rpc
      .updatePendingInvoice({ invoiceNo, addLines: [{ chargeType: rush, quantity: 1 }] })
      .pipe(refusedAs("InvalidState"));
  });

  it("keeps issuing, crediting and manual invoices to the roles that hold them", function* () {
    const { customerCode } = yield* customer();
    const invoiceNo = yield* despatchInvoice(customerCode);

    yield* rpc
      .issueInvoices({ invoiceNos: [invoiceNo] })
      .pipe(asRoles(["readonly"]), refusedAs("Forbidden", { permission: "invoices.issue" }));
    yield* rpc
      .voidInvoice({ invoiceNo, reason: "ZZ test" })
      .pipe(asRoles(["sales"]), refusedAs("Forbidden", { permission: "invoices.credit" }));
    yield* rpc
      .createManualInvoice({
        customerCode,
        lines: [{ description: "ZZ sundry", quantity: 1, price: 10 }],
      })
      .pipe(asRoles(["readonly"]), refusedAs("Forbidden", { permission: "invoicing.edit" }));
  });
});
