import { expect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { addDays } from "../src/production/Calendar.ts";
import { draftInvoice, shipped, taxedCustomer } from "./office-records.ts";
import { creditLines, deliveryAddress, intoStock, newItem } from "./records.ts";
import {
  asRoles,
  day,
  fixtures,
  insert,
  refusedAs,
  rpc,
  sql,
  suite,
  update,
  zz,
} from "./support.ts";

/** A despatch invoice for 400 boxes at 2.50 each: goods 1000, and 130 of tax at 13%. */
const despatchInvoice = (customerCode: string) =>
  shipped(customerCode, { quantity: 400, price: 2.5 }, { order: { customerPo: "" } }).pipe(
    Effect.map((made) => made.invoiceNo),
  );

suite("invoice RPCs", (it) => {
  it("returns what the printed invoice shows: addresses, terms and GST and PST apart", function* () {
    const gstPst = yield* fixtures.referenceCode("tax_code", zz("TX"), {
      ratePct: 12,
      components: [
        { name: "GST", ratePct: 5, registrationNo: "ZZ GST 1" },
        { name: "PST", ratePct: 7, registrationNo: "ZZ PST 1" },
      ],
    });
    const customerCode = yield* fixtures.customer(zz("C"), {
      taxCode: gstPst,
      addressLines: ["1 ZZ Street"],
      city: "Testville",
      region: "BC",
      postcode: "V0V 0V0",
      paymentTerms: "Net 30",
      taxNumber: "ZZ-PST-9",
    });
    const yard = { name: "ZZ Yard", addressLines: ["9 ZZ Yard"], city: "Othertown" };
    const deliveryAddressId = yield* deliveryAddress(customerCode, 1, yard);
    const created = yield* draftInvoice(
      customerCode,
      [
        { description: "Boxes", quantity: 2500, price: 400.01, priceUnitCode: "THO" },
        { description: "Plates", quantity: 1, price: 99.99 },
      ],
      { deliveryAddressId },
    );
    const invoice = yield* rpc.getInvoice({ invoiceNo: created.invoiceNo });
    expect(invoice.invoiceAddress).toMatchObject({
      lines: ["1 ZZ Street"],
      city: "Testville",
      region: "BC",
    });
    expect(invoice.deliveryAddress).toMatchObject({ name: "ZZ Yard", city: "Othertown" });
    expect(invoice).toMatchObject({ paymentTerms: "Net 30", customerTaxNumber: "ZZ-PST-9" });
    // Due 30 days after the invoice date.
    expect(invoice.dueOn).toBe(addDays(invoice.invoiceDate, 30));
    // 1000.03 + 99.99 = 1100.02 of goods, taxed under each name.
    expect(invoice.taxes).toMatchObject([
      { name: "GST", ratePct: 5, goodsValue: 1100.02 },
      { name: "PST", ratePct: 7, registrationNo: "ZZ PST 1" },
    ]);
    expect(invoice.priceUnits.find((u) => u.code === "THO")?.perValue).toBe(1000);
    // Reading it for printing leaves it pending.
    expect(invoice.status).toBe("pending");
  });

  it("creates a manual invoice with the customer's tax code by default", function* () {
    const { customerCode, taxCode } = yield* taxedCustomer(13);
    const zeroRated = yield* fixtures.referenceCode("tax_code", zz("TX"), { ratePct: 0 });
    const invoice = yield* draftInvoice(
      customerCode,
      [
        { description: "Plates", quantity: 2, price: 150 },
        { description: "Boxes", quantity: 2500, price: 400, priceUnitCode: "THO" },
        { description: "Samples", quantity: 1, price: 30, taxCode: zeroRated },
      ],
      { invoiceDate: day("2026-12-05"), customerPo: "PO-ZZ9" },
    );
    expect(invoice.invoiceNo).toBeGreaterThanOrEqual(700000);
    expect(invoice).toMatchObject({
      type: "manual_invoice",
      status: "pending",
      invoiceDate: "2026-12-05",
      customerPo: "PO-ZZ9",
      goodsTotal: 1330,
      taxTotal: 169,
      total: 1499,
      lines: [
        { goodsValue: 300, taxCode, taxValue: 39 },
        { goodsValue: 1000, taxCode, taxValue: 130 },
        { goodsValue: 30, taxCode: zeroRated, taxValue: 0 },
      ],
    });

    const unknown = { description: "x", quantity: 1, price: 1, priceUnitCode: "NOPE" };
    yield* draftInvoice(customerCode, [unknown]).pipe(
      refusedAs("UnknownReference", { field: "lines[0].priceUnitCode" }),
    );

    const listed = yield* rpc.listInvoices({ customerCode, type: "manual_invoice" });
    expect(listed.map((i) => i.invoiceNo)).toEqual([invoice.invoiceNo]);

    const voided = yield* rpc.voidInvoice({ invoiceNo: invoice.invoiceNo, reason: "Keyed twice" });
    expect(voided.status).toBe("void");
    expect(voided.narrative).toContain("Keyed twice");
  });

  it("says what decides the tax while an invoice to another province is pending", function* () {
    const { customerCode, taxCode } = yield* taxedCustomer(13, { region: "AB" });
    const hst = yield* fixtures.referenceCode("tax_code", zz("TX"), { ratePct: 15 });
    const near = yield* deliveryAddress(customerCode, 1, { region: "AB" });
    const away = yield* deliveryAddress(customerCode, 2, { region: "NS" });
    const raise = (to: { readonly deliveryAddressId?: number } = {}) =>
      draftInvoice(customerCode, [{ description: "Boxes", quantity: 1, price: 100 }], to);
    expect((yield* raise()).taxCheck).toBeNull();
    expect((yield* raise({ deliveryAddressId: near })).taxCheck).toBeNull();

    const far = yield* raise({ deliveryAddressId: away });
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
    const { customerCode } = yield* taxedCustomer(13);
    const a = yield* despatchInvoice(customerCode);
    const b = yield* despatchInvoice(customerCode);

    yield* rpc
      .markInvoicesPosted({ invoiceNos: [a], postingRef: "BATCH-ZZ" })
      .pipe(refusedAs("InvalidState", { key: String(a) }));

    yield* rpc.issueInvoices({ invoiceNos: [a] });
    yield* rpc
      .issueInvoices({ invoiceNos: [a, b] })
      .pipe(refusedAs("InvalidState", { key: String(a) }));
    expect((yield* rpc.getInvoice({ invoiceNo: b })).status).toBe("pending");

    expect((yield* rpc.issueInvoices({ invoiceNos: [b] }))[0]!.issuedAt).toBeInstanceOf(Date);
    const posted = yield* rpc.markInvoicesPosted({ invoiceNos: [a, b], postingRef: "BATCH-ZZ" });
    expect(posted.map((i) => [i.status, i.postingRef])).toEqual([
      ["posted", "BATCH-ZZ"],
      ["posted", "BATCH-ZZ"],
    ]);

    yield* rpc.voidInvoice({ invoiceNo: a, reason: "no" }).pipe(refusedAs("InvalidState"));
    yield* rpc.issueInvoices({ invoiceNos: [1] }).pipe(refusedAs("NotFound"));
  });

  it("holds a shipment's invoice until its signed BOL is in, for customers who want it", function* () {
    const { customerCode } = yield* taxedCustomer(13);
    const other = yield* taxedCustomer(13);
    const waiting = yield* despatchInvoice(customerCode);
    const free = yield* despatchInvoice(other.customerCode);
    expect((yield* rpc.getInvoice({ invoiceNo: waiting })).signedBol).toBeNull();
    yield* update("customers", { code: customerCode }, { signedBolRequired: true });
    const pending = yield* rpc.getInvoice({ invoiceNo: waiting });
    expect(pending.signedBol).toBe("required");

    // The batch is all or nothing, as for any other reason.
    yield* rpc.issueInvoices({ invoiceNos: [free, waiting] }).pipe(
      refusedAs("InvalidState", {
        key: String(waiting),
        message: expect.stringContaining(`BOL ${pending.despatchNo}`),
      }),
    );
    expect((yield* rpc.getInvoice({ invoiceNo: free })).status).toBe("pending");

    // A manual invoice ships nothing, so there is no BOL to wait for.
    const tooling = { description: "ZZ tooling", quantity: 1, price: 10 };
    const manual = yield* draftInvoice(customerCode, [tooling]);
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

    yield* rpc.issueInvoices({ invoiceNos: [invoiceNo] }).pipe(
      refusedAs("InvalidState", {
        key: String(invoiceNo),
        message: expect.stringContaining(`customer ${customerCode} has none set`),
      }),
    );
    expect((yield* rpc.getInvoice({ invoiceNo })).status).toBe("pending");

    // Setting the customer's code puts it, and its tax, on the pending invoice at issue.
    const taxCode = yield* fixtures.referenceCode("tax_code", zz("TX"), { ratePct: 5 });
    yield* update("customers", { code: customerCode }, { taxCode });
    yield* rpc.issueInvoices({ invoiceNos: [invoiceNo] });
    expect(yield* rpc.getInvoice({ invoiceNo })).toMatchObject({
      status: "issued",
      lines: [{ taxCode, taxRatePct: 5, taxValue: 50 }],
      goodsTotal: 1000,
      taxTotal: 50,
      total: 1050,
    });
  });

  it("won't issue at 0% on a tax code with no rate, and charges it once there is one", function* () {
    // A code with no rate, as the OrderlineBOX import can leave a customer's code.
    const unrated = yield* fixtures.referenceCode("tax_code", zz("TX"), {});
    const customerCode = yield* fixtures.customer(zz("C"), { taxCode: unrated });
    const invoiceNo = yield* despatchInvoice(customerCode);
    const raised = yield* rpc.getInvoice({ invoiceNo });
    expect(raised.lines.map((l) => [l.taxCode, l.taxValue])).toEqual([[unrated, 0]]);

    yield* rpc.issueInvoices({ invoiceNos: [invoiceNo] }).pipe(
      refusedAs("InvalidState", {
        key: String(invoiceNo),
        message: expect.stringContaining(`${unrated} (line 1)`),
      }),
    );
    expect((yield* rpc.getInvoice({ invoiceNo })).status).toBe("pending");

    // Once the code has its rate, issuing charges it on the line raised at 0%.
    yield* sql`
      UPDATE reference_codes SET attributes = '{"ratePct": 13}'
      WHERE kind = 'tax_code' AND code = ${unrated}
    `;
    yield* rpc.issueInvoices({ invoiceNos: [invoiceNo] });
    expect(yield* rpc.getInvoice({ invoiceNo })).toMatchObject({
      lines: [{ taxRatePct: 13, taxValue: 130 }],
      goodsTotal: 1000,
      taxTotal: 130,
      total: 1130,
    });
  });

  it("keeps a pending line's goods when only its PO or gap changes", function* () {
    const { customerCode } = yield* taxedCustomer(13);
    const { invoiceNo, specVersionId } = yield* shipped(customerCode, {
      quantity: 400,
      price: 2.5,
    });
    const line = (yield* rpc.getInvoice({ invoiceNo })).lines[0]!;
    expect(line.customerRef).toBe("");
    // The line carries what the customer calls the item, from its spec.
    yield* update("spec_versions", { id: specVersionId }, { customerRef: "ZZBOX32" });
    expect((yield* rpc.getInvoice({ invoiceNo })).lines[0]!.customerRef).toBe("ZZBOX32");
    // Goods that don't come from price x unit, as an imported line's can be.
    yield* update("invoice_lines", { id: line.id }, { goodsValue: 600, taxValue: 78 });
    yield* update("invoices", { invoiceNo }, { goodsTotal: 600, taxTotal: 78, total: 678 });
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
    const { customerCode } = yield* taxedCustomer(13);
    const invoice = yield* draftInvoice(customerCode, [
      { description: "Boxes", quantity: 10000, price: 0.12345 },
      { description: "Ink", quantity: 1.234, price: 100 },
    ]);
    expect(invoice.lines).toMatchObject([
      // 0.123 (as printed) x 10,000 = 1,230.00, not 1,234.50.
      { price: 0.123, goodsValue: 1230 },
      // The quantity too: 1.23 (as printed) x 100 = 123.00, not 123.40.
      { quantity: 1.23, goodsValue: 123 },
    ]);
  });

  it("won't ship stock on a manual invoice to an account on stop without an override", function* () {
    const { customerCode, partId } = yield* newItem({ customer: { creditStatus: "on_stop" } });
    yield* intoStock(partId, 100);
    const line = { description: "", partId, quantity: 10, price: 1, costPrice: 1 };
    const ship = draftInvoice(customerCode, [line], { invoiceOnly: false });

    yield* ship.pipe(refusedAs("InvalidState", { key: customerCode }));
    // Billing alone takes no stock, so it needs no override.
    expect((yield* draftInvoice(customerCode, [line])).invoiceOnly).toBe(true);

    // A despatch override lets one through, and is used up by it.
    yield* insert("credit_overrides", { customerCode, kind: "despatch", reason: "ZZ approved" });
    const { invoiceNo } = yield* ship;
    const [used] = yield* sql<{ usedRef: number | null }>`
      SELECT used_ref AS "usedRef" FROM credit_overrides WHERE customer_code = ${customerCode}
    `;
    expect(used?.usedRef).toBe(invoiceNo);
    yield* ship.pipe(refusedAs("InvalidState"));
  });

  it("credits what was invoiced, pro rata, and never more", function* () {
    const { customerCode } = yield* taxedCustomer(13);
    const invoiceNo = yield* despatchInvoice(customerCode);
    const invoice = yield* rpc.getInvoice({ invoiceNo });
    const lineId = invoice.lines[0]!.id;

    yield* creditLines(invoiceNo, [[lineId, 1]]).pipe(refusedAs("InvalidState"));
    yield* rpc.issueInvoices({ invoiceNos: [invoiceNo] });

    const credit = yield* creditLines(invoiceNo, [[lineId, 100]], { goodsBack: "restocked" });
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

    yield* creditLines(invoiceNo, [[lineId, 301]]).pipe(refusedAs("ValidationFailed"));
    yield* creditLines(invoiceNo, [[1, 1]]).pipe(refusedAs("ValidationFailed"));

    // A voided credit note frees its quantity again.
    yield* rpc.voidInvoice({ invoiceNo: credit.invoiceNo, reason: "Wrong invoice" });
    const rest = yield* creditLines(invoiceNo, [[lineId, 400]]);
    expect(rest.total).toBe(1130);

    const withCredits = yield* rpc.getInvoice({ invoiceNo });
    expect(withCredits.creditNotes.map((c) => [c.invoiceNo, c.status])).toEqual([
      [credit.invoiceNo, "void"],
      [rest.invoiceNo, "pending"],
    ]);
    const ofCustomer = yield* rpc.listInvoices({ customerCode, type: "credit_note" });
    expect(ofCustomer.map((c) => c.invoiceNo)).toEqual([rest.invoiceNo, credit.invoiceNo]);

    yield* creditLines(rest.invoiceNo, [[rest.lines[0]!.id, 1]]).pipe(refusedAs("InvalidState"));
  });

  it("blanks invoice amounts without prices.view and costs without costs.view", function* () {
    const { customerCode } = yield* taxedCustomer(13);
    const invoiceNo = yield* despatchInvoice(customerCode);

    const viewer = yield* rpc.getInvoice({ invoiceNo }).pipe(asRoles(["readonly"]));
    const hidden = { goodsValue: null, taxValue: null };
    expect(viewer).toMatchObject({
      goodsTotal: null,
      taxTotal: null,
      total: null,
      lines: [{ quantity: 400, price: null, costPrice: null, ...hidden }],
      taxes: [{ ratePct: 13, ...hidden }],
    });
    const [listed] = yield* rpc.listInvoices({ customerCode }).pipe(asRoles(["production"]));
    expect(listed).toMatchObject({ invoiceNo, total: null });

    // Purchasing sees costs but no selling values; accounts everything.
    const buyer = yield* rpc.getInvoice({ invoiceNo }).pipe(asRoles(["purchasing"]));
    expect(buyer.total).toBeNull();
    expect(buyer.lines[0]?.costPrice).toEqual(expect.any(Number));
    const office = yield* rpc.getInvoice({ invoiceNo }).pipe(asRoles(["accounts"]));
    expect(office).toMatchObject({
      goodsTotal: 1000,
      taxTotal: 130,
      total: 1130,
      lines: [{ price: 2.5, goodsValue: 1000 }],
    });
  });

  it("corrects a pending invoice's prices, tax, PO and notes, and refuses once issued", function* () {
    const { customerCode } = yield* taxedCustomer(13);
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
      lines: [
        {
          price: 2.25,
          goodsValue: 900,
          taxCode: gst5,
          taxRatePct: 5,
          taxValue: 45,
          customerPo: "ZZ-PO-7",
          spaceBefore: false,
        },
      ],
    });
    // Leaving a field out keeps it.
    const kept = yield* rpc.updatePendingInvoice({ invoiceNo, lines: [] });
    expect(kept).toMatchObject({ customerPo: "ZZ-PO-7", total: 945 });
    // A gap above a line is layout only: price, tax and totals stay as they were.
    const spaced = yield* rpc.updatePendingInvoice({
      invoiceNo,
      lines: [{ invoiceLineId: line.id, spaceBefore: true }],
    });
    expect(spaced).toMatchObject({
      goodsTotal: 900,
      taxTotal: 45,
      total: 945,
      lines: [{ spaceBefore: true, price: 2.25, taxValue: 45 }],
    });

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
    yield* rpc
      .updatePendingInvoice({ invoiceNo, lines: [{ invoiceLineId: line.id, price: 1 }] })
      .pipe(refusedAs("InvalidState", "amend it instead"));

    // A credit note is voided and raised again, not changed.
    const note = yield* creditLines(invoiceNo, [[line.id, 10]]);
    yield* rpc
      .updatePendingInvoice({ invoiceNo: note.invoiceNo, narrative: "x" })
      .pipe(refusedAs("InvalidState"));
    expect((yield* rpc.getInvoice({ invoiceNo: note.invoiceNo })).lines[0]).toMatchObject({
      orderNo: before.salesOrderNo,
      customerPo: "ZZ-PO-7",
    });
  });

  it("adds a forgotten charge to a pending shipment invoice, and takes it off again", function* () {
    const { customerCode, taxCode } = yield* taxedCustomer(13);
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
      { lineNo: 2, isCharge: true, addedByHand: true, goodsValue: 90, taxCode, spaceBefore: true },
      { lineNo: 3, description: "ZZ die", goodsValue: 100, taxValue: 0 },
    ]);

    yield* rpc
      .updatePendingInvoice({ invoiceNo, removeLineIds: [goods.id] })
      .pipe(refusedAs("ValidationFailed"));
    yield* rpc
      .updatePendingInvoice({ invoiceNo, addLines: [{ description: "ZZ", quantity: 1 }] })
      .pipe(refusedAs("ValidationFailed", { message: "New line 1 needs a price" }));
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
    const { customerCode } = yield* taxedCustomer(13);
    const invoiceNo = yield* despatchInvoice(customerCode);

    yield* rpc
      .issueInvoices({ invoiceNos: [invoiceNo] })
      .pipe(asRoles(["readonly"]), refusedAs("Forbidden", { permission: "invoices.issue" }));
    yield* rpc
      .voidInvoice({ invoiceNo, reason: "ZZ test" })
      .pipe(asRoles(["sales"]), refusedAs("Forbidden", { permission: "invoices.credit" }));
    yield* draftInvoice(customerCode, [{ description: "ZZ sundry", quantity: 1, price: 10 }]).pipe(
      asRoles(["readonly"]),
      refusedAs("Forbidden", { permission: "invoicing.edit" }),
    );
  });
});
