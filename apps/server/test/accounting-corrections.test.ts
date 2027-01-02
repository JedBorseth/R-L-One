import { expect } from "@effect/vitest";
import type { CreateCreditNotePayload } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { FinanceHandlers } from "../src/finance/handlers.ts";
import { InvoiceHandlers } from "../src/invoicing/handlers.ts";
import { asRoles, fixtures, layer, refusedAs, rpc, testLayer, zz } from "./support.ts";

/**
 * What accounting corrects by hand: a credit on account, a credit of tax alone, a posting taken
 * back, what changed after it was exported, and the void numbers.
 */

/** A customer taxed GST 5% and PST 7%, and an invoice of 100.00 and 50.00 issued to it. */
const taxedInvoice = Effect.gen(function* () {
  const taxCode = yield* fixtures.referenceCode("tax_code", zz("GP"), {
    ratePct: 12,
    components: [
      { name: "GST", ratePct: 5 },
      { name: "PST", ratePct: 7 },
    ],
  });
  const customerCode = yield* fixtures.customer(zz("C"), { taxCode });
  const created = yield* rpc.createManualInvoice({
    customerCode,
    lines: [
      { description: "ZZ boxes", quantity: 100, price: 1 },
      { description: "ZZ plates", quantity: 1, price: 50 },
    ],
  });
  yield* rpc.issueInvoices({ invoiceNos: [created.invoiceNo] });
  return created;
});

const credit = (invoiceNo: number, lines: CreateCreditNotePayload["lines"]) =>
  rpc.createCreditNote({
    invoiceNo,
    narrative: "ZZ credit",
    goodsBack: "not_returned",
    lines,
  });

const taxes = (invoice: {
  readonly taxes: ReadonlyArray<{ readonly name: string; readonly taxValue: number | null }>;
}) => invoice.taxes.map((t) => [t.name, t.taxValue]);

layer(testLayer(Layer.mergeAll(FinanceHandlers, InvoiceHandlers)))(
  "accounting corrections",
  (it) => {
    it("raises a credit on account through issue, export and posting", function* () {
      const taxCode = yield* fixtures.referenceCode("tax_code", zz("TX"), { ratePct: 5 });
      const customerCode = yield* fixtures.customer(zz("C"), { taxCode });
      const raised = yield* rpc.createCreditOnAccount({
        customerCode,
        narrative: "ZZ short count on an old invoice",
        oldInvoiceNo: " ZZ-88120 ",
        lines: [{ description: "ZZ trays", quantity: 1500, price: 40, priceUnitCode: "THO" }],
      });
      expect(raised).toMatchObject({
        type: "credit_note",
        status: "pending",
        onAccount: true,
        oldInvoiceNo: "ZZ-88120",
        creditedInvoiceNo: null,
        goodsTotal: 60,
        taxTotal: 3,
        total: 63,
      });

      yield* rpc.issueInvoices({ invoiceNos: [raised.invoiceNo] });
      const [row] = yield* rpc.exportInvoiceLines({ invoiceNos: [raised.invoiceNo] });
      expect(row).toMatchObject({
        onAccount: true,
        oldInvoiceNo: "ZZ-88120",
        goodsValue: -60,
        invoiceTotal: -63,
      });
      // Typed, so it is amended as typed: nothing limits it, but it can't come to nothing.
      const nothing = yield* rpc
        .amendIssuedInvoice({
          invoiceNo: raised.invoiceNo,
          reason: "ZZ",
          lines: [{ invoiceLineId: raised.lines[0]!.id, quantity: 0 }],
        })
        .pipe(Effect.flip);
      expect(nothing.message).toContain("void the credit note");
      const amended = yield* rpc.amendIssuedInvoice({
        invoiceNo: raised.invoiceNo,
        reason: "ZZ recount",
        lines: [{ invoiceLineId: raised.lines[0]!.id, quantity: 2000 }],
      });
      expect(amended.total).toBe(84);
      const [posted] = yield* rpc.markInvoicesPosted({
        invoiceNos: [raised.invoiceNo],
        postingRef: "ZZ",
      });
      expect(posted!.status).toBe("posted");
    });

    it("keeps a credit on account off an invoice RL One has, and to who may credit", function* () {
      const invoice = yield* taxedInvoice;
      const input = {
        customerCode: invoice.customerCode,
        narrative: "ZZ",
        lines: [{ description: "ZZ", quantity: 1, price: 1 }],
      };
      const known = yield* rpc
        .createCreditOnAccount({ ...input, oldInvoiceNo: String(invoice.invoiceNo) })
        .pipe(Effect.flip);
      expect(known.message).toContain("raise the credit note from that invoice");
      const nil = yield* rpc
        .createCreditOnAccount({
          ...input,
          lines: [{ description: "ZZ", quantity: 0.01, price: 0.01 }],
        })
        .pipe(Effect.flip);
      expect(nil.message).toContain("comes to 0.00");
      yield* rpc
        .createCreditOnAccount(input)
        .pipe(asRoles(["readonly"]), refusedAs("Forbidden", { permission: "invoices.credit" }));
    });

    it("credits one tax alone, and later credits take only the tax left", function* () {
      const invoice = yield* taxedInvoice;
      const [boxes, plates] = invoice.lines;
      // PST charged by mistake on the boxes, found after it was posted.
      yield* rpc.markInvoicesPosted({ invoiceNos: [invoice.invoiceNo], postingRef: "ZZ" });
      const tooMuch = yield* credit(invoice.invoiceNo, [
        { invoiceLineId: boxes!.id, taxValue: 7.01, taxName: "PST" },
      ]).pipe(Effect.flip);
      expect(tooMuch.message).toContain("more than the 7 left to credit");
      const pst = yield* credit(invoice.invoiceNo, [
        { invoiceLineId: boxes!.id, taxValue: 7, taxName: "PST" },
      ]);
      expect(pst).toMatchObject({ goodsTotal: 0, taxTotal: 7, total: 7 });
      expect(pst.lines[0]).toMatchObject({ taxCredit: true, quantity: 0, goodsValue: 0 });
      expect(taxes(pst)).toEqual([["PST", 7]]);

      yield* rpc.issueInvoices({ invoiceNos: [pst.invoiceNo] });
      const [row] = yield* rpc.exportInvoiceLines({ invoiceNos: [pst.invoiceNo] });
      expect(row).toMatchObject({
        taxCredit: true,
        goodsValue: 0,
        taxValue: -7,
        invoiceTaxes: [{ name: "PST", taxValue: -7 }],
      });
      // On the tax return it comes off the PST, not off both by rate.
      const filed = yield* rpc.getSalesTaxSummary({
        from: pst.invoiceDate,
        to: pst.invoiceDate,
      });
      const onCode = filed.lines.filter((l) => l.taxCode === boxes!.taxCode);
      expect(onCode.map((l) => [l.name, l.invoicedTax, l.creditedTax])).toEqual([
        ["GST", 7.5, 0],
        ["PST", 10.5, 7],
      ]);

      // Goods back: none of the PST is left, so only GST comes off with them.
      const goods = yield* credit(invoice.invoiceNo, [
        { invoiceLineId: boxes!.id, quantity: 40 },
        { invoiceLineId: plates!.id, quantity: 1 },
      ]);
      expect(goods.lines.map((l) => [l.goodsValue, l.taxValue])).toEqual([
        [40, 2],
        [50, 6],
      ]);
      expect(taxes(goods)).toEqual([
        ["GST", 4.5],
        ["PST", 3.5],
      ]);
      // PST prints on the goods it comes to at its rate; GST on all of them, as charged.
      expect(goods.taxes.map((t) => [t.name, t.goodsValue])).toEqual([
        ["GST", 90],
        ["PST", 50],
      ]);
      const rest = yield* credit(invoice.invoiceNo, [{ invoiceLineId: boxes!.id, quantity: 60 }]);
      expect(rest.total).toBe(63);
      const gone = yield* credit(invoice.invoiceNo, [
        { invoiceLineId: boxes!.id, taxValue: 0.01 },
      ]).pipe(Effect.flip);
      expect(gone.message).toContain("left to credit");

      // Its amount rests on the invoice line's tax, so it is voided and raised again instead.
      const locked = yield* rpc
        .amendIssuedInvoice({
          invoiceNo: pst.invoiceNo,
          reason: "ZZ",
          lines: [{ invoiceLineId: pst.lines[0]!.id, quantity: 1 }],
        })
        .pipe(Effect.flip);
      expect(locked.message).toContain("credits tax alone");
    });

    it("undoes a posting with a reason, all or none", function* () {
      const posted = yield* taxedInvoice;
      const issued = yield* taxedInvoice;
      const invoiceNo = posted.invoiceNo;
      yield* rpc.markInvoicesPosted({ invoiceNos: [invoiceNo], postingRef: "ZZ-1" });
      yield* rpc
        .undoInvoicesPosted({ invoiceNos: [invoiceNo, issued.invoiceNo], reason: "ZZ" })
        .pipe(refusedAs("InvalidState", { key: String(issued.invoiceNo) }));
      expect((yield* rpc.getInvoice({ invoiceNo })).status).toBe("posted");

      const [undone] = yield* rpc.undoInvoicesPosted({
        invoiceNos: [invoiceNo],
        reason: "ZZ wrong batch",
      });
      // What QuickBooks was given has not changed, so there is nothing to correct there.
      expect(undone).toMatchObject({
        status: "issued",
        postedAt: null,
        postingRef: "",
        changedSinceExport: false,
      });
      expect(yield* rpc.listInvoiceAmendments({ invoiceNo })).toMatchObject([
        { field: "status", oldValue: "posted", newValue: "issued", reason: "ZZ wrong batch" },
      ]);
    });

    it("marks what changed after accounting was given it, until it is corrected there", function* () {
      const { invoiceNo } = yield* taxedInvoice;
      const changed = Effect.map(
        rpc.getInvoice({ invoiceNo }),
        (invoice) => invoice.changedSinceExport,
      );
      const amend = (customerPo: string) =>
        rpc.amendIssuedInvoice({ invoiceNo, reason: "ZZ PO", customerPo });
      /** This invoice in the control totals and in each file it was in, newest first. */
      const flagged = Effect.gen(function* () {
        const totals = yield* rpc.getPostingTotals({ invoiceNos: [invoiceNo] });
        const files = yield* rpc.listAccountingExports({ limit: 200 });
        return {
          totals: totals.exceptions
            .filter((e) => e.problem === "changed_since_export")
            .map((e) => e.id),
          files: files.map((f) =>
            f.changed.some((d) => d.id === invoiceNo && f.kind === "invoices"),
          ),
        };
      });
      // Changed before any file had it: every file has it as it is.
      yield* amend("ZZ-A");
      expect(yield* changed).toBe(false);
      yield* rpc.markInvoicesExported({ invoiceNos: [invoiceNo] });
      expect(yield* changed).toBe(false);
      expect((yield* flagged).totals).toEqual([]);
      yield* amend("ZZ-B");
      expect(yield* changed).toBe(true);
      const after = yield* flagged;
      expect(after.totals).toEqual([invoiceNo]);
      expect(after.files.filter(Boolean)).toHaveLength(1);
      // Another file of the same month doesn't correct QuickBooks.
      yield* rpc.markInvoicesExported({ invoiceNos: [invoiceNo] });
      expect(yield* changed).toBe(true);
      yield* rpc.markInvoicesExported({ invoiceNos: [invoiceNo], corrected: true });
      expect(yield* changed).toBe(false);

      // A credit note voided after it was exported has to come out of QuickBooks.
      const [line] = (yield* rpc.getInvoice({ invoiceNo })).lines;
      const note = yield* credit(invoiceNo, [{ invoiceLineId: line!.id, quantity: 1 }]);
      yield* rpc
        .markInvoicesExported({ invoiceNos: [note.invoiceNo] })
        .pipe(refusedAs("InvalidState"));
      yield* rpc.issueInvoices({ invoiceNos: [note.invoiceNo] });
      yield* rpc.markInvoicesExported({ invoiceNos: [note.invoiceNo] });
      const voided = yield* rpc.voidInvoice({
        invoiceNo: note.invoiceNo,
        reason: "ZZ wrong line",
      });
      expect(voided.changedSinceExport).toBe(true);
    });

    it("lists void numbers with who voided them and why", function* () {
      const customerCode = yield* fixtures.customer(zz("C"));
      const { invoiceNo } = yield* rpc.createManualInvoice({
        customerCode,
        invoiceDate: "2025-03-04" as never,
        lines: [{ description: "ZZ", quantity: 1, price: 10 }],
      });
      yield* rpc.voidInvoice({ invoiceNo, reason: "ZZ raised twice" });
      const range = { from: "2025-03-04" as never, to: "2025-03-04" as never };
      const found = (yield* rpc.listVoidInvoices(range)).find((row) => row.invoiceNo === invoiceNo);
      expect(found).toMatchObject({
        customerCode,
        total: 10,
        issued: false,
        reason: "ZZ raised twice",
        voidedBy: "ZZ Test",
      });
      expect(found!.voidedAt).toBeInstanceOf(Date);
      const blind = yield* rpc.listVoidInvoices(range).pipe(asRoles(["readonly"]));
      expect(blind.find((row) => row.invoiceNo === invoiceNo)!.total).toBeNull();
    });
  },
);
