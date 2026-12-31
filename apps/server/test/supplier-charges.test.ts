import { expect, layer } from "@effect/vitest";
import { type IsoDate, RlOneRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { postingTotals } from "../src/finance/postingTotals.ts";
import { RpcHandlers } from "../src/handlers.ts";
import { asRoles, fixtures, rolledBack, testLayer, zz } from "./support.ts";

/**
 * Supplier tax, credit notes and charges (docs/departures.md, "Supplier invoices are matched in
 * RL One" and "Landed cost"): a PO's own charges, duty that names a PO or a job, the job's share
 * of both, and the totals accounting checks its keying against.
 */

const day = (s: string) => s as IsoDate;
const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));

/** A PO of two lines (10 at 2.50, 10 at 7.50) from a new supplier, not received yet. */
const newPo = Effect.gen(function* () {
  const client = yield* RpcTest.makeClient(RlOneRpcs);
  const supplierCode = yield* fixtures.supplier();
  const po = yield* client.createPurchaseOrder({
    type: "sundry",
    supplierCode,
    lines: [2.5, 7.5].map((price) => ({
      description: `ZZ glue at ${price}`,
      quantity: 10,
      unitCode: "EAC",
      price,
    })),
  });
  return { client, supplierCode, po, poNo: po.poNo };
});

const receive = (po: { readonly poNo: number; readonly lines: ReadonlyArray<{ id: number }> }) =>
  Effect.gen(function* () {
    const client = yield* RpcTest.makeClient(RlOneRpcs);
    return yield* client.receiveGoods({
      poNo: po.poNo,
      lines: po.lines.map((line) => ({ poLineId: line.id, quantity: 10 })),
    });
  });

/** A job with nothing recorded on it. */
const newJob = Effect.gen(function* () {
  const client = yield* RpcTest.makeClient(RlOneRpcs);
  const customerCode = yield* fixtures.customer();
  const { specNo } = yield* fixtures.spec(customerCode, { machines: [yield* fixtures.machine()] });
  const { line } = yield* client.createOrderFromSpec({
    specNo,
    quantity: 1000,
    dueOn: day("2034-03-01"),
  });
  return line.worksOrderNo!;
});

layer(testLayer(RpcHandlers), { timeout: 30_000 })("supplier charges, tax and credits", (it) => {
  it.effect("puts charges on a PO, bills each once, and keeps what is billed", () =>
    Effect.gen(function* () {
      const { client, supplierCode, po, poNo } = yield* newPo;
      const tariff = yield* fixtures.referenceCode("supplier_charge", zz("TF"), {
        nominal: "ZZ-5410",
      });
      const charged = yield* client.setPurchaseOrderCharges({
        poNo,
        charges: [
          { chargeType: tariff, description: "ZZ tariff", value: 20 },
          { description: "ZZ setup", value: 30, nominal: "ZZ-5420" },
        ],
      });
      expect(charged.totalValue).toBe(150);
      expect(charged.charges).toMatchObject([
        { chargeType: tariff, value: 20, nominal: "ZZ-5410", invoiceNo: null },
        { chargeType: null, value: 30, nominal: "ZZ-5420", invoiceNo: null },
      ]);
      const [first, second] = charged.charges;
      const hidden = yield* client.getPurchaseOrder({ poNo }).pipe(asRoles(["production"]));
      expect(hidden.charges.map((c) => c.value)).toEqual([null, null]);

      const grn = yield* receive(po);
      expect(
        (yield* client.listUnbilledPurchaseCharges({ supplierCode })).map((c) => c.id),
      ).toEqual([first!.id, second!.id]);

      // The office's own accounts role keys the bill: the goods, the tariff at more than the PO
      // says, and the tax.
      const bill = {
        supplierCode,
        invoiceNo: "ZZ-B1",
        invoiceDate: day("2034-02-10"),
        receipts: [{ grnLineId: grn.lines[0]!.id, quantity: 10, value: 25 }],
        charges: [{ description: "ZZ tariff", value: 22, poChargeId: first!.id }],
        taxes: [
          {
            taxCode: yield* fixtures.referenceCode("tax_code", zz("TX"), { ratePct: 5 }),
            value: 2.35,
          },
        ],
      };
      const asAccounts = asRoles(["accounts"]);
      const unaccepted = yield* client.allocatePurchaseInvoice(bill).pipe(asAccounts, Effect.flip);
      expect(JSON.stringify(unaccepted)).toContain("22.00 against 20.00");
      const invoice = yield* client
        .allocatePurchaseInvoice({ ...bill, acceptVariance: true })
        .pipe(asAccounts);
      expect(invoice).toMatchObject({
        type: "invoice",
        total: 47,
        tax: 2.35,
        payable: 49.35,
        variance: 2,
        poNos: [poNo],
      });
      expect(invoice.lines.find((l) => l.poChargeId === first!.id)).toMatchObject({
        nominal: "ZZ-5410",
        poNo,
      });

      const twice = yield* client
        .allocatePurchaseInvoice({ ...bill, invoiceNo: "ZZ-B2", receipts: [], taxes: [] })
        .pipe(Effect.flip);
      expect(JSON.stringify(twice)).toContain("already on supplier invoice ZZ-B1");
      const changed = yield* client
        .setPurchaseOrderCharges({
          poNo,
          charges: [{ id: first!.id, chargeType: tariff, description: "ZZ tariff", value: 5 }],
        })
        .pipe(Effect.flip);
      expect(JSON.stringify(changed)).toContain("take it off the invoice");
      expect(
        (yield* client.listUnbilledPurchaseCharges({ poNo })).map((c) => c.description),
      ).toEqual(["ZZ setup"]);
      // 100 of goods, 30 of charges to come and 22 billed.
      expect(yield* client.listLandedCosts({ poNo })).toMatchObject([
        { poNo, goods: 100, expected: 30, billed: 22, landed: 152 },
      ]);
      // The goods billed dearer than the PO says cost what was billed, here half of them.
      const [receipt] = yield* client.listUnallocatedReceipts({ supplierCode });
      yield* client.allocatePurchaseInvoice({
        supplierCode,
        invoiceNo: "ZZ-B3",
        invoiceDate: day("2034-02-11"),
        receipts: [
          {
            grnLineId: receipt!.grnLineId,
            quantity: receipt!.unallocatedQty / 2,
            value: receipt!.unallocatedValue / 2 + 6,
          },
        ],
        acceptVariance: true,
      });
      expect(yield* client.listLandedCosts({ poNo })).toMatchObject([
        { goods: 100, priceDifference: 6, expected: 30, billed: 22, landed: 158 },
      ]);
      // Another kind of charge brings its own account; the billed one stays as it is.
      const recoded = yield* client.setPurchaseOrderCharges({
        poNo,
        charges: [
          { id: first!.id, chargeType: tariff, description: "ZZ tariff", value: 20 },
          { id: second!.id, chargeType: tariff, description: "ZZ setup", value: 30 },
        ],
      });
      expect(recoded.charges.map((c) => c.nominal)).toEqual(["ZZ-5410", "ZZ-5410"]);
    }),
  );

  it.effect("shares duty on a PO between its jobs by value, and charges a job its own", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { client, po, poNo } = yield* newPo;
      const [jobA, jobB] = [yield* newJob, yield* newJob];
      yield* sql`UPDATE purchase_order_lines SET works_order_no = ${jobA} WHERE id = ${po.lines[0]!.id}`;
      yield* sql`UPDATE purchase_order_lines SET works_order_no = ${jobB} WHERE id = ${po.lines[1]!.id}`;
      const landed = (woNo: number) =>
        client.getWorksOrder({ woNo }).pipe(Effect.map((job) => job.costs?.landed));

      // A charge on the PO counts once something has come in.
      yield* client.setPurchaseOrderCharges({
        poNo,
        charges: [{ description: "ZZ freight", value: 40 }],
      });
      expect(yield* landed(jobA)).toBe(0);
      yield* receive(po);
      expect([yield* landed(jobA), yield* landed(jobB)]).toEqual([10, 30]);

      // The broker is another supplier: duty on the PO, and a fee for one job.
      const broker = yield* fixtures.supplier();
      const duty = {
        supplierCode: broker,
        invoiceNo: "ZZ-D1",
        invoiceDate: day("2034-02-10"),
        receipts: [],
      };
      const both = yield* client
        .allocatePurchaseInvoice({
          ...duty,
          charges: [{ description: "ZZ duty", value: 8, poNo, worksOrderNo: jobA }],
        })
        .pipe(Effect.flip);
      expect(both._tag).toBe("ValidationFailed");
      yield* client.allocatePurchaseInvoice({
        ...duty,
        charges: [
          { description: "ZZ duty", value: 8, poNo },
          { description: "ZZ fee", value: 5, worksOrderNo: jobA },
        ],
      });
      expect([yield* landed(jobA), yield* landed(jobB)]).toEqual([17, 36]);
      const job = yield* client.getWorksOrder({ woNo: jobB });
      // With the sundry itself, 75 at the PO price: what is bought for a job costs it.
      expect(job.costs).toMatchObject({ outwork: 75, landed: 36 });
      expect(job.margin?.actualCost).toBe(111);
      expect(
        (yield* client.exportPurchaseInvoiceLines({ supplierCode: broker })).map((r) => [
          r.description,
          r.poNo,
          r.jobNo,
        ]),
      ).toEqual([
        ["ZZ duty", poNo, null],
        ["ZZ fee", null, jobA],
      ]);
    }),
  );

  it.effect("records a supplier's credit note against what was to be credited", () =>
    Effect.gen(function* () {
      const { client, supplierCode, po, poNo } = yield* newPo;
      const grn = yield* receive(po);
      yield* client.returnToSupplier({
        grnLineId: grn.lines[0]!.id,
        quantity: 4,
        reason: "ZZ wrong colour",
      });
      const followUp = (yield* client.getPurchaseOrder({ poNo })).followUps[0]!;
      const taxCode = yield* fixtures.referenceCode("tax_code", zz("TX"), { ratePct: 5 });
      const credit = yield* client.recordSupplierCredit({
        supplierCode,
        creditNo: "ZZ-CR1",
        creditDate: day("2034-02-12"),
        lines: [{ description: "ZZ glue back", value: 10, poNo, followUpId: followUp.id }],
        taxes: [{ taxCode, value: 0.5 }],
      });
      expect(credit).toMatchObject({ type: "credit_note", total: -10, tax: -0.5, payable: -10.5 });
      const cleared = (yield* client.getPurchaseOrder({ poNo })).followUps[0]!;
      expect(cleared.clearNote).toBe("Credit note ZZ-CR1");
      expect(cleared.clearedAt).not.toBeNull();
      // The goods sent back are off the receipt already: crediting them is no charge on the PO.
      expect(yield* client.listLandedCosts({ poNo })).toEqual([]);

      // Goods can't be matched onto it, nor its number used again.
      const onCredit = yield* client
        .allocatePurchaseInvoice({
          supplierCode,
          invoiceNo: "zz-cr1",
          invoiceDate: day("2034-02-12"),
          receipts: [{ grnLineId: grn.lines[1]!.id, quantity: 10, value: 75 }],
        })
        .pipe(Effect.flip);
      expect(JSON.stringify(onCredit)).toContain("is a credit note");
      const again = yield* client
        .recordSupplierCredit({
          supplierCode,
          creditNo: "ZZ-CR1",
          creditDate: day("2034-02-12"),
          lines: [{ description: "ZZ", value: 1 }],
        })
        .pipe(Effect.flip);
      expect(JSON.stringify(again)).toContain("already has");

      // The totals take it off, and list it apart from the invoices.
      yield* client.allocatePurchaseInvoice({
        supplierCode,
        invoiceNo: "ZZ-B1",
        invoiceDate: day("2034-02-12"),
        receipts: [{ grnLineId: grn.lines[1]!.id, quantity: 10, value: 75, nominal: "ZZ-5000" }],
      });
      const totals = yield* client.getSupplierPostingTotals({ supplierCode });
      expect(totals.currencies).toEqual([
        {
          currencyCode: "CAD",
          invoices: 1,
          creditNotes: 1,
          net: 65,
          tax: -0.5,
          total: 64.5,
          netCad: 65,
          taxCad: -0.5,
          totalCad: 64.5,
        },
      ]);
      expect(totals.byAccount.find((a) => a.key === "ZZ-5000")).toMatchObject({
        documents: 1,
        net: 75,
      });
      expect(totals.exceptions.filter((e) => e.problem === "no_tax_code")).toMatchObject([
        { documentNo: "ZZ-B1" },
      ]);

      // Tax is keyed as the supplier prints it; taking the line off opens the follow-up again.
      const corrected = yield* client.updatePurchaseInvoice({
        id: credit.id,
        taxes: [{ taxCode, value: 0.7 }],
      });
      expect(corrected.payable).toBe(-10.7);
      yield* client.removePurchaseInvoiceLine({ id: credit.lines[0]!.id });
      expect((yield* client.getPurchaseOrder({ poNo })).followUps[0]!.clearedAt).toBeNull();
    }),
  );

  it.effect("refuses a supplier's document dated in a closed period", () =>
    rolledBack(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const { client, supplierCode, po } = yield* newPo;
        const grn = yield* receive(po);
        const bill = (invoiceNo: string, on: string, grnLineId: number, value: number) => ({
          supplierCode,
          invoiceNo,
          invoiceDate: day(on),
          receipts: [{ grnLineId, quantity: 10, value }],
        });
        const early = yield* client.allocatePurchaseInvoice(
          bill("ZZ-1", "2011-01-15", grn.lines[0]!.id, 25),
        );
        yield* sql`DELETE FROM accounting_current_period`;
        yield* sql`UPDATE invoices SET period_year_no = NULL, period_no = NULL WHERE period_no IS NOT NULL`;
        yield* sql`DELETE FROM accounting_period_closes`;
        yield* sql`DELETE FROM accounting_years`;
        yield* client.createAccountingYear({
          yearNo: 1111,
          structure: "months",
          beginsOn: day("2011-01-01"),
        });
        // A first year made after it began is open from its last period: December 2011.

        const closed = yield* client
          .allocatePurchaseInvoice(bill("ZZ-2", "2011-11-30", grn.lines[1]!.id, 75))
          .pipe(Effect.flip);
        expect(closed._tag).toBe("InvalidState");
        expect(JSON.stringify(closed)).toContain("December 1, 2011");
        const credit = yield* client
          .recordSupplierCredit({
            supplierCode,
            creditNo: "ZZ-C",
            creditDate: day("2011-11-30"),
            lines: [{ description: "ZZ", value: 1 }],
          })
          .pipe(Effect.flip);
        expect(credit._tag).toBe("InvalidState");
        const open = yield* client.allocatePurchaseInvoice(
          bill("ZZ-2", "2011-12-01", grn.lines[1]!.id, 75),
        );
        const moved = yield* client
          .updatePurchaseInvoice({ id: open.id, invoiceDate: day("2011-11-30") })
          .pipe(Effect.flip);
        expect(moved._tag).toBe("InvalidState");
        // One entered before the close may still have its account or reference put right.
        const kept = yield* client.updatePurchaseInvoice({ id: early.id, notes: "ZZ checked" });
        expect(kept.notes).toBe("ZZ checked");
      }),
    ),
  );

  it.effect("adds the tax on suppliers' invoices to the sales tax summary", () =>
    rolledBack(
      Effect.gen(function* () {
        const { client, supplierCode, po } = yield* newPo;
        const grn = yield* receive(po);
        const both = yield* fixtures.referenceCode("tax_code", zz("TX"), {
          ratePct: 12,
          components: [
            { name: "GST", ratePct: 5 },
            { name: "PST", ratePct: 7 },
          ],
        });
        yield* client.allocatePurchaseInvoice({
          supplierCode,
          invoiceNo: "ZZ-1",
          invoiceDate: day("2009-02-10"),
          receipts: [{ grnLineId: grn.lines[0]!.id, quantity: 10, value: 25 }],
          taxes: [{ taxCode: both, value: 3 }],
        });
        yield* client.recordSupplierCredit({
          supplierCode,
          creditNo: "ZZ-2",
          creditDate: day("2009-02-11"),
          lines: [{ description: "ZZ", value: 10 }],
          taxes: [{ taxCode: both, value: 1.2 }],
        });
        yield* client.recordSupplierCredit({
          supplierCode,
          creditNo: "ZZ-3",
          creditDate: day("2009-02-11"),
          lines: [{ description: "ZZ", value: 1 }],
        });
        const range = { from: day("2009-02-01"), to: day("2009-02-28") };
        expect((yield* client.getSalesTaxSummary(range)).paid).toEqual({
          taxes: [
            { name: "GST", tax: 0.75 },
            { name: "PST", tax: 1.05 },
          ],
          invoiceCount: 3,
          withoutTax: 1,
          withoutRate: 0,
        });
      }),
    ),
  );

  it.effect("gives no landed cost for a US dollar PO with no exchange rate", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { client, po, poNo, supplierCode } = yield* newPo;
      const woNo = yield* newJob;
      yield* client.setPurchaseOrderCharges({
        poNo,
        charges: [{ description: "ZZ tariff", value: 20 }],
      });
      yield* receive(po);
      yield* sql`UPDATE purchase_order_lines SET works_order_no = ${woNo} WHERE po_no = ${poNo}`;
      const landed = client.listLandedCosts({ supplierCode });
      const onJob = sql`SELECT sum(value)::float8 AS value FROM job_landed_costs WHERE wo_no = ${woNo}`;

      yield* sql`UPDATE purchase_orders SET currency_code = 'USD', exchange_rate = NULL
                   WHERE po_no = ${poNo}`;
      expect(yield* landed).toMatchObject([
        { poNo, noRate: true, goods: null, expected: null, landed: null },
      ]);
      expect(yield* onJob).toEqual([{ value: null }]);

      yield* sql`UPDATE purchase_orders SET exchange_rate = 1.5 WHERE po_no = ${poNo}`;
      expect(yield* landed).toMatchObject([
        { poNo, noRate: false, goods: 150, expected: 30, landed: 180 },
      ]);
      expect(yield* onJob).toEqual([{ value: 30 }]);
    }),
  );

  it.effect("adds up stock adjustments by the account the stock is held in", () =>
    rolledBack(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const client = yield* RpcTest.makeClient(RlOneRpcs);
        const board = yield* fixtures.boardPart();
        yield* client.setIncomeAccountRule({ appliesTo: "board", assetAccount: "ZZ-1520" });
        const [pallet] = yield* sql`
          INSERT INTO pallets (part_id, quantity, unit_cost) VALUES (${board.partId}, 500, 2)
          RETURNING id
        `.pipe(Effect.flatMap(decodeIds));
        const move = (type: string, quantity: number, on: string, cost = 2) => sql`
          INSERT INTO stock_movements (part_id, pallet_id, type, quantity_delta, unit_cost,
                                       stock_after, reference, moved_on)
          VALUES (${board.partId}, ${pallet!.id}, ${type}, ${quantity}, ${cost}, 0, 'ZZ',
                  ${on}::date)
        `;
        yield* move("adjustment", 10, "2001-06-01");
        yield* move("adjustment", -4, "2001-06-30");
        yield* move("adjustment", 3, "2001-06-15", 0);
        yield* move("stocktake", -5, "2001-06-20");
        // Not adjustments, or not in the month.
        yield* move("goods_receipt", 100, "2001-06-10");
        yield* move("adjustment", 50, "2001-07-01");
        const june = { from: day("2001-06-01"), to: day("2001-06-30") };
        expect(yield* client.stockAdjustmentTotals(june)).toEqual([
          {
            assetAccount: "ZZ-1520",
            type: "adjustment",
            movements: 3,
            increase: 20,
            decrease: -8,
            net: 12,
            noCostMovements: 1,
          },
          {
            assetAccount: "ZZ-1520",
            type: "stocktake",
            movements: 1,
            increase: 0,
            decrease: -10,
            net: -10,
            noCostMovements: 0,
          },
        ]);
      }),
    ),
  );

  it.effect("values raw, finished and work in progress, by the account stock is held in", () =>
    rolledBack(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const client = yield* RpcTest.makeClient(RlOneRpcs);
        const board = yield* fixtures.boardPart();
        const woNo = yield* newJob;
        const [finished] = yield* sql`
          SELECT part_id AS id FROM works_orders WHERE wo_no = ${woNo}
        `.pipe(Effect.flatMap(decodeIds));
        // Before any other test's stock: 100 sheets and 50 boxes, 40 sheets' worth on the job.
        const on = "2001-05-01 10:00";
        yield* sql`
          WITH stock (part_id, quantity, unit_cost) AS (
            VALUES (${board.partId}::integer, 100, 2), (${finished!.id}::integer, 50, 3)
          ), made AS (
            INSERT INTO pallets (part_id, quantity, unit_cost)
            SELECT part_id, quantity, unit_cost FROM stock RETURNING id, part_id
          )
          INSERT INTO stock_movements (part_id, pallet_id, type, quantity_delta, unit_cost,
                                       stock_after, reference, occurred_at)
          SELECT s.part_id, m.id, 'adjustment', s.quantity, s.unit_cost, s.quantity, 'test',
                 ${on}::timestamptz
          FROM stock s JOIN made m USING (part_id)
        `;
        yield* sql`
          INSERT INTO material_issues (wo_no, pallet_id, part_id, quantity, unit_cost, issued_at)
          SELECT ${woNo}, id, part_id, 40, 2, ${on}::timestamptz
          FROM pallets WHERE part_id = ${board.partId}
        `;
        yield* sql`
          INSERT INTO job_receipts (wo_no, quantity, unit_cost, received_at)
          VALUES (${woNo}, 250, 1, ${on}::timestamptz)
        `;
        yield* client.setIncomeAccountRule({ appliesTo: "board", assetAccount: "ZZ-1520" });
        yield* client.setItemAccounts({
          partId: finished!.id,
          incomeAccount: null,
          assetAccount: "ZZ-1530",
          costAccount: "",
        });

        const value = yield* client.stockValuation({ asAt: day("2001-05-02") });
        expect(value).toMatchObject({
          totalValue: 350,
          rawValue: 200,
          finishedValue: 150,
          // 80.00 of board on a job a quarter made.
          workInProgress: { value: 60, jobs: 1 },
          accounts: [
            { assetAccount: "ZZ-1520", parts: 1, value: 200 },
            { assetAccount: "ZZ-1530", parts: 1, value: 150 },
          ],
        });
        expect(value.lines.map((l) => l.averageCost).sort()).toEqual([2, 3]);
        const one = yield* client.stockValuation({
          asAt: day("2001-05-02"),
          partId: board.partId,
        });
        expect(one.workInProgress).toBeNull();
        expect(yield* client.listItemAccounts()).toContainEqual(
          expect.objectContaining({ partId: finished!.id, assetAccount: "ZZ-1530", differs: true }),
        );
      }),
    ),
  );

  it("counts a document once however many lines and tax codes it has", () => {
    const line = {
      id: 1,
      documentNo: "ZZ1",
      isCredit: false,
      name: "ZZ",
      date: day("2034-01-02"),
      currencyCode: "USD",
      rate: null,
      accountName: "",
      lineName: "ZZ board",
    };
    const totals = postingTotals(
      [
        { ...line, account: "5000", net: 10.1 },
        { ...line, account: "5000", net: 20.2 },
        { ...line, account: "", net: 5 },
      ],
      {
        documentTaxes: [
          { id: 1, taxCode: "G", taxCodeName: "GST", tax: 1.77 },
          { id: 1, taxCode: "P", taxCodeName: "PST", tax: 2.47 },
        ],
      },
    );
    expect(totals.currencies).toEqual([
      {
        currencyCode: "USD",
        invoices: 1,
        creditNotes: 0,
        net: 35.3,
        tax: 4.24,
        total: 39.54,
        // One with no rate has no Canadian figure, rather than a wrong one.
        netCad: null,
        taxCad: null,
        totalCad: null,
      },
    ]);
    expect(totals.byDay).toMatchObject([{ documents: 1, net: 35.3, tax: 4.24 }]);
    expect(totals.byAccount.map((a) => [a.key, a.documents, a.net])).toEqual([
      ["", 1, 5],
      ["5000", 1, 30.3],
    ]);
    expect(totals.byTaxCode.map((t) => [t.key, t.net, t.tax])).toEqual([
      ["G", 35.3, 1.77],
      ["P", 35.3, 2.47],
    ]);
    expect(totals.exceptions.map((e) => e.problem)).toEqual(["no_account", "no_rate"]);
  });
});
