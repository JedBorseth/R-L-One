import { expect } from "@effect/vitest";
import { notOnTimeText, type Role, staffUserWithRoles } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { RpcHandlers } from "../src/handlers.ts";
import { Sequences, StockLedger } from "../src/shared/index.ts";
import {
  as,
  asRoles,
  fixtures,
  layer,
  orderEntry,
  refusedAs,
  rolledBack,
  rpc,
  sql,
  testLayer,
  testUser,
  zz,
} from "./support.ts";

/**
 * Deliveries recorded from the office, what is counted at the door, deliveries with a problem
 * and pickups that are ready (docs/transport.md).
 */

type Client = typeof rpc;

const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));

const staff = (name: string, roles: ReadonlyArray<Role> = ["sales"]) =>
  Effect.gen(function* () {
    const id = `zz-${zz("P").toLowerCase()}`;
    const email = `${id}@rlpackaging.ca`;
    yield* sql`
      INSERT INTO auth_user (id, name, email, email_verified) VALUES (${id}, ${name}, ${email}, true)
    `;
    for (const role of roles)
      yield* sql`INSERT INTO staff_roles (user_id, role) VALUES (${id}, ${role})`;
    return staffUserWithRoles({ id, email, name }, roles);
  }).pipe(Effect.orDie);

/** A BOL of two lines, 10 and 20, on an order `enteredBy` put in; its invoice is pending. */
const shipped = (deliveryMethod: "own_truck" | "carrier" | "pickup", enteredBy?: string) =>
  Effect.gen(function* () {
    const taxCode = yield* fixtures.referenceCode("tax_code", zz("TX"), { ratePct: 13 });
    const customerCode = yield* fixtures.customer(zz("C"), { taxCode });
    const { specVersionId } = yield* fixtures.spec(customerCode);
    const partId = yield* fixtures.finishedPart(specVersionId, customerCode);
    const orderNo = yield* (yield* Sequences).next("sales_order");
    yield* sql`
      INSERT INTO sales_orders (order_no, customer_code, created_by)
      VALUES (${orderNo}, ${customerCode}, ${enteredBy ?? (yield* orderEntry)})
    `;
    const lines = yield* sql`
      INSERT INTO sales_order_lines (order_no, line_no, part_id, order_type, quantity, price, due_on)
      VALUES (${orderNo}, 1, ${partId}, 'sales_only', 10, 2, '2026-12-01'),
             (${orderNo}, 2, ${partId}, 'sales_only', 20, 2, '2026-12-01')
      RETURNING id
    `.pipe(Effect.flatMap(decodeIds));
    yield* (yield* StockLedger).receive({
      type: "production_receipt",
      partId,
      quantity: 30,
      unitCost: 1,
      reference: "ZZ test stock",
    });
    const bol = yield* rpc.createDespatch({
      customerCode,
      deliveryMethod,
      lines: [
        { salesOrderLineId: lines[0]!.id, quantity: 10 },
        { salesOrderLineId: lines[1]!.id, quantity: 20 },
      ],
    });
    return { bol, no: bol.despatchNo, customerCode, orderNo, invoiceNo: bol.invoiceNo! };
  }).pipe(Effect.orDie);

const recorded = (no: number) => ({
  despatchNo: no,
  outcome: "delivered" as const,
  receiverName: "ZZ Receiver",
  note: "",
  capturedAt: new Date(),
  idempotencyKey: `zz-office-${no}`,
});

/**
 * What someone's bell says of record `key`, oldest first. Of that record only: other test files
 * running at the same time tell everyone in Sales or Accounts of requests and returns of theirs.
 */
const bell = (user: ReturnType<typeof staffUserWithRoles>, key: number) =>
  rpc.listNotifications({}).pipe(
    as(user),
    Effect.map((page) =>
      page.notifications
        .filter((n) => n.recordKey === String(key))
        .map((n) => `${n.kind}: ${n.excerpt}`)
        .reverse(),
    ),
  );

/** Whether BOL `no` is on the list of deliveries to deal with. */
const listed = (customerCode: string) =>
  rpc
    .pageDespatches({ customerCode: customerCode as never, openProblem: true })
    .pipe(Effect.map((page) => page.rows.map((row) => row.despatchNo)));

layer(testLayer(RpcHandlers), { timeout: 60_000 })("deliveries from the office", (it) => {
  it("records a pickup with its signature, once, and refuses what a trip records", function* () {
    const { no } = yield* shipped("pickup");
    const receipt = new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3]);
    const record = { ...recorded(no), receipt };

    yield* rpc
      .recordDeliveryWithoutTrip({ ...record, capturedAt: new Date(Date.now() + 3_600_000) })
      .pipe(refusedAs("ValidationFailed"));
    yield* rpc
      .recordDeliveryWithoutTrip({ ...record, receiverName: " " })
      .pipe(refusedAs("ValidationFailed"));
    yield* rpc.recordDeliveryWithoutTrip(record).pipe(asRoles(["sales"]), refusedAs("Forbidden"));

    yield* rpc.recordDeliveryWithoutTrip(record);
    yield* rpc.recordDeliveryWithoutTrip(record);
    const bol = yield* rpc.getDespatch({ despatchNo: no });
    expect(bol).toMatchObject({
      delivery: { outcome: "delivered", receiverName: "ZZ Receiver", tripNo: null },
      pastDeliveries: [],
      deliveryProblem: null,
      // Only a delivery our driver confirmed is ever emailed.
      proofEmailing: { hasCustomerCopy: false, emails: [] },
    });
    expect([...(yield* rpc.getProofOfDelivery({ despatchNo: no })).data]).toEqual([...receipt]);
    yield* rpc
      .recordDeliveryWithoutTrip({ ...record, idempotencyKey: `zz-again-${no}` })
      .pipe(refusedAs("InvalidState"));

    const ours = yield* shipped("own_truck");
    yield* rpc.recordDeliveryWithoutTrip(recorded(ours.no)).pipe(refusedAs("InvalidState"));
  });

  it("counts what arrived of each line, and only on a short delivery", function* () {
    const { no, bol } = yield* shipped("carrier");
    const other = yield* shipped("carrier");
    const [ten, twenty] = bol.lines;
    const short = { ...recorded(no), outcome: "short" as const, note: "ZZ two short" };
    const refused = (payload: Parameters<Client["recordDeliveryWithoutTrip"]>[0]) =>
      rpc.recordDeliveryWithoutTrip(payload).pipe(
        Effect.flip,
        Effect.map((e) => e._tag),
      );
    const line = (despatchLineId: number, delivered: number) => ({ despatchLineId, delivered });
    expect(
      yield* refused({ ...recorded(no), shortLines: [line(ten!.id, 8)] }),
      "all good, yet a line is short",
    ).toBe("ValidationFailed");
    expect(yield* refused({ ...short, shortLines: [line(ten!.id, 10)] })).toBe("ValidationFailed");
    expect(yield* refused({ ...short, shortLines: [line(other.bol.lines[0]!.id, 1)] })).toBe(
      "ValidationFailed",
    );

    yield* rpc.recordDeliveryWithoutTrip({
      ...short,
      shortLines: [line(twenty!.id, 0), line(ten!.id, 8)],
    });
    const lines = [line(ten!.id, 8), line(twenty!.id, 0)];
    const get = rpc.getDespatch({ despatchNo: no });
    expect((yield* get).delivery!.shortLines).toEqual(lines);

    // A wording fixed keeps the counts; an outcome that is no longer short drops them.
    const change = { despatchNo: no, receiverName: "ZZ Receiver" };
    yield* rpc.changeDelivery({ ...change, outcome: "short", note: "ZZ counted" });
    expect((yield* get).delivery).toMatchObject({ note: "ZZ counted", shortLines: lines });
    yield* rpc.changeDelivery({ ...change, outcome: "damaged", note: "ZZ wet" });
    const damaged = yield* get;
    expect(damaged.delivery!.shortLines).toEqual([]);
    expect(damaged.pastDeliveries.map((p) => p.shortLines)).toEqual([lines, lines]);
  });

  it("puts empty pallets collected into stock, and follows a change to the count", function* () {
    const { no } = yield* shipped("carrier");
    const { code } = yield* rpc.upsertPalletSize({
      code: zz("E"),
      description: zz("E"),
      stocked: true,
    });
    const loose = yield* fixtures.referenceCode("pallet_type", zz("L"), {});
    const onHand = rpc
      .listPalletSizes({})
      .pipe(Effect.map((sizes) => sizes.find((s) => s.code === code)!.onHand));

    yield* rpc
      .recordDeliveryWithoutTrip({
        ...recorded(no),
        emptyPallets: [{ code: "ZZ no such size", quantity: 1 }],
      })
      .pipe(refusedAs("ValidationFailed"));
    yield* rpc.recordDeliveryWithoutTrip({
      ...recorded(no),
      // A size RL doesn't stock is written down and moves nothing.
      emptyPallets: [
        { code, quantity: 6 },
        { code: loose, quantity: 2 },
      ],
    });
    expect(yield* onHand).toBe(6);
    const [movement] = yield* rpc.emptyPalletHistory({ code });
    expect(movement).toMatchObject({ reference: `Collected on BOL ${no}` });

    const change = { despatchNo: no, receiverName: "ZZ Receiver", note: "ZZ" };
    // Said nothing about pallets: they stay.
    yield* rpc.changeDelivery({ ...change, outcome: "damaged" });
    expect(yield* onHand).toBe(6);
    yield* rpc.changeDelivery({
      ...change,
      outcome: "damaged",
      emptyPallets: [{ code, quantity: 4 }],
    });
    expect(yield* onHand).toBe(4);
    // It never arrived, so nobody handed any back.
    yield* rpc.changeDelivery({ ...change, outcome: "not_delivered" });
    expect(yield* onHand).toBe(0);
  });

  it("keeps a delivery with a problem open, on its invoice too, until it is dealt with", function* () {
    const today = new Date().toISOString().slice(0, 10) as never;
    const made = yield* shipped("carrier");
    const { no, customerCode, invoiceNo } = made;
    const invoice = rpc.getInvoice({ invoiceNo });
    expect((yield* invoice).deliveryProblem).toBeNull();
    yield* rpc
      .resolveDeliveryProblem({ despatchNo: no, note: "ZZ" })
      .pipe(refusedAs("InvalidState"));

    yield* rpc.recordDeliveryWithoutTrip({
      ...recorded(no),
      outcome: "damaged",
      note: "ZZ corner crushed",
    });
    const problem = {
      despatchNo: no,
      outcome: "damaged",
      note: "ZZ corner crushed",
      shortLines: [],
    };
    expect(yield* listed(customerCode)).toEqual([no]);
    expect((yield* invoice).deliveryProblem).toEqual(problem);
    expect((yield* rpc.workQueues({ asOf: today })).deliveriesWithProblem).toBeGreaterThanOrEqual(
      1,
    );
    // It warns; it does not stop the invoice, and an issued one still says so.
    const [issued] = yield* rpc.issueInvoices({ invoiceNos: [invoiceNo] });
    expect(issued).toMatchObject({ status: "issued", deliveryProblem: problem });

    yield* rpc
      .resolveDeliveryProblem({ despatchNo: no, note: "ZZ" })
      .pipe(asRoles(["estimating"]), refusedAs("Forbidden"));
    const closed = yield* rpc.resolveDeliveryProblem({
      despatchNo: no,
      note: "ZZ customer keeps them",
    });
    expect(closed.deliveryProblem).toMatchObject({
      handled: "no_action",
      resolution: { note: "ZZ customer keeps them", by: testUser.name },
    });
    expect(yield* listed(customerCode)).toEqual([]);
    expect((yield* invoice).deliveryProblem).toBeNull();

    // Another outcome is another problem: what was decided about the old one is void.
    yield* rpc.changeDelivery({
      despatchNo: no,
      outcome: "refused",
      receiverName: "ZZ Receiver",
      note: "ZZ sent back",
    });
    expect(yield* listed(customerCode)).toEqual([no]);

    const { returnNo } = yield* rpc.recordCustomerReturn({
      despatchNo: no,
      reason: "damaged",
      lines: [{ despatchLineId: made.bol.lines[0]!.id, quantity: 5, disposition: "scrap" }],
    });
    // The goods are back but the customer still pays for them: it stays open, and only
    // crediting the return, or saying it needs no credit, closes it.
    const problemNow = rpc
      .getDespatch({ despatchNo: no })
      .pipe(Effect.map((d) => d.deliveryProblem));
    expect(yield* listed(customerCode)).toEqual([no]);
    expect(yield* problemNow).toMatchObject({ handled: null, returnsToCredit: [returnNo] });
    expect((yield* invoice).returnsToCredit).toEqual([
      { returnNo, despatchNo: no, billedAgain: false },
    ]);
    yield* rpc
      .resolveDeliveryProblem({ despatchNo: no, note: "ZZ" })
      .pipe(refusedAs("InvalidState"));
    const settle = (reason: string | null) => rpc.setCustomerReturnNoCredit({ returnNo, reason });
    yield* settle(" ").pipe(refusedAs("ValidationFailed"));
    yield* settle("ZZ").pipe(asRoles(["purchasing"]), refusedAs("Forbidden"));
    expect((yield* settle("ZZ pays for them")).noCredit).toMatchObject({
      reason: "ZZ pays for them",
      by: testUser.name,
    });
    expect(yield* listed(customerCode)).toEqual([]);
    expect((yield* problemNow)?.handled).toBe("return");
    expect((yield* invoice).returnsToCredit).toEqual([]);
    yield* settle(null);
    expect(yield* listed(customerCode)).toEqual([no]);

    // The return was a mistake, so nothing is left to credit and the problem waits.
    yield* rpc.cancelCustomerReturn({ returnNo, reason: "ZZ wrong BOL" });
    expect(yield* listed(customerCode)).toEqual([no]);
    expect((yield* problemNow)?.returnsToCredit).toEqual([]);
  });

  it("warns on the second invoice when returned goods ship again before a credit", function* () {
    const accounts = yield* staff("ZZ Accounts", ["accounts"]);
    const { bol, no, customerCode, invoiceNo } = yield* shipped("carrier");
    yield* rpc.issueInvoices({ invoiceNos: [invoiceNo] });
    const line = bol.lines[0]!;
    const { returnNo } = yield* rpc.recordCustomerReturn({
      despatchNo: no,
      reason: "wrong_item",
      notes: "ZZ call 604-555-0199",
      reopenLines: true,
      lines: [{ despatchLineId: line.id, quantity: 10, disposition: "restock" }],
    });
    expect(yield* bell(accounts, returnNo)).toEqual([
      `problem: Goods returned, not credited yet: 10 of ${line.partNo} (ZZ call [contact hidden])`,
    ]);
    const again = yield* rpc.createDespatch({
      customerCode,
      deliveryMethod: "carrier",
      lines: [{ salesOrderLineId: line.salesOrderLineId, quantity: 10 }],
    });
    const warned = (no: number) =>
      rpc.getInvoice({ invoiceNo: no }).pipe(Effect.map((i) => i.returnsToCredit));
    expect(yield* warned(again.invoiceNo!)).toEqual([
      { returnNo, despatchNo: no, billedAgain: true },
    ]);
    const waiting = rpc
      .listCustomerReturns({ customerCode, credited: false })
      .pipe(Effect.map((rows) => rows.map((r) => r.returnNo)));
    expect(yield* waiting).toEqual([returnNo]);
    yield* rpc.creditCustomerReturn({ returnNo });
    expect(yield* warned(again.invoiceNo!)).toEqual([]);
    expect(yield* warned(invoiceNo)).toEqual([]);
    expect(yield* waiting).toEqual([]);
  });

  it("counts a credit raised since the delivery, not one from before it", function* () {
    const { no, customerCode, invoiceNo } = yield* shipped("carrier");
    yield* rpc.issueInvoices({ invoiceNos: [invoiceNo] });
    const invoice = yield* rpc.getInvoice({ invoiceNo });
    const credit = rpc.createCreditNote({
      invoiceNo,
      narrative: "ZZ",
      goodsBack: "not_returned",
      lines: [{ invoiceLineId: invoice.lines[0]!.id, quantity: 1 }],
    });
    // A pricing credit from before the goods arrived.
    yield* credit;
    yield* rpc.recordDeliveryWithoutTrip({
      ...recorded(no),
      outcome: "short",
      note: "ZZ one short",
    });
    expect(yield* listed(customerCode)).toEqual([no]);
    yield* credit;
    expect(yield* listed(customerCode)).toEqual([]);
  });

  it("lowers a pending invoice to what arrived, with why, never above what shipped", function* () {
    const { bol, no, customerCode, invoiceNo } = yield* shipped("carrier");
    const twenty = bol.lines[1]!;
    yield* rpc.recordDeliveryWithoutTrip({
      ...recorded(no),
      outcome: "short",
      note: "ZZ five short",
      shortLines: [{ despatchLineId: twenty.id, delivered: 15 }],
    });
    const before = yield* rpc.getInvoice({ invoiceNo });
    expect(before.deliveryProblem?.shortLines).toEqual([
      { despatchLineId: twenty.id, delivered: 15 },
    ]);
    expect(before.goodsTotal).toBe(60);
    const line = before.lines.find((l) => l.quantity === 20)!;
    const bill = (quantity: number, quantityReason?: string) =>
      rpc.updatePendingInvoice({
        invoiceNo,
        lines: [{ invoiceLineId: line.id, quantity }],
        ...(quantityReason === undefined ? {} : { quantityReason }),
      });
    expect(yield* bill(15).pipe(Effect.flip)).toMatchObject({
      _tag: "ValidationFailed",
      message: `Say why line ${line.lineNo} bills 15 and not 20`,
    });
    yield* bill(21, "ZZ").pipe(refusedAs("ValidationFailed"));

    const lowered = yield* bill(15, "ZZ 15 of 20 arrived");
    // 10 and 15 at 2.00, taxed at 13%. The BOL still says what left.
    expect(lowered).toMatchObject({ goodsTotal: 50, taxTotal: 6.5, deliveryProblem: null });
    expect(yield* rpc.listInvoiceAmendments({ invoiceNo })).toMatchObject([
      { field: "quantity", oldValue: "20", newValue: "15", reason: "ZZ 15 of 20 arrived" },
    ]);
    const after = yield* rpc.getDespatch({ despatchNo: no });
    expect(after).toMatchObject({ totalQuantity: 30, deliveryProblem: { handled: "invoice" } });
    expect(yield* listed(customerCode)).toEqual([]);

    // Put back up to what shipped, no further: the problem waits again.
    yield* bill(21, "ZZ").pipe(refusedAs("ValidationFailed"));
    yield* bill(20, "ZZ it turned up");
    expect(yield* listed(customerCode)).toEqual([no]);
    yield* bill(0, "ZZ none of them");
    expect((yield* rpc.getInvoice({ invoiceNo })).goodsTotal).toBe(20);
  });

  it("keeps a refused load open until its charges are credited too", function* () {
    const refusedWithCharge = Effect.gen(function* () {
      const made = yield* shipped("carrier");
      const { no, invoiceNo } = made;
      const billed = yield* rpc.updatePendingInvoice({
        invoiceNo,
        addLines: [{ description: "ZZ pallets", quantity: 2, price: 10 }],
      });
      yield* rpc.issueInvoices({ invoiceNos: [invoiceNo] });
      // Nobody received it, so nobody is named.
      yield* rpc.recordDeliveryWithoutTrip({
        ...recorded(no),
        outcome: "refused",
        receiverName: "",
        note: "ZZ wrong size",
      });
      const { returnNo } = yield* rpc.recordCustomerReturn({
        despatchNo: no,
        reason: "wrong_item",
        lines: made.bol.lines.map((l) => ({
          despatchLineId: l.id,
          quantity: l.quantity,
          disposition: "restock" as const,
        })),
      });
      return { ...made, returnNo, pallets: billed.lines.find((l) => l.isCharge)! };
    });
    const problemOf = (despatchNo: number) =>
      rpc.getDespatch({ despatchNo }).pipe(Effect.map((d) => d.deliveryProblem));

    const goodsOnly = yield* refusedWithCharge;
    yield* rpc.creditCustomerReturn({ returnNo: goodsOnly.returnNo });
    expect(yield* problemOf(goodsOnly.no)).toMatchObject({ handled: null, stillBilled: true });
    expect(yield* listed(goodsOnly.customerCode)).toEqual([goodsOnly.no]);
    yield* rpc.createCreditNote({
      invoiceNo: goodsOnly.invoiceNo,
      narrative: "ZZ pallets of a refused load",
      lines: [{ invoiceLineId: goodsOnly.pallets.id, quantity: 2 }],
    });
    expect(yield* problemOf(goodsOnly.no)).toMatchObject({
      handled: "return",
      stillBilled: false,
    });

    const both = yield* refusedWithCharge;
    const goods = (yield* rpc.getInvoice({ invoiceNo: both.invoiceNo })).lines[0]!;
    const credit = (invoiceLineId: number) =>
      rpc.creditCustomerReturn({
        returnNo: both.returnNo,
        charges: [{ invoiceLineId, quantity: 2 }],
      });
    yield* credit(goods.id).pipe(refusedAs("ValidationFailed"));
    const credited = yield* credit(both.pallets.id);
    expect(yield* rpc.getInvoice({ invoiceNo: credited.creditNoteNo! })).toMatchObject({
      goodsTotal: 80,
    });
    expect(yield* problemOf(both.no)).toMatchObject({ handled: "return", stillBilled: false });
  });

  it("keeps a refused load open while its pending invoice bills more than the goods", function* () {
    const { bol, no, invoiceNo } = yield* shipped("carrier");
    const { lines } = yield* rpc.updatePendingInvoice({
      invoiceNo,
      addLines: [{ description: "ZZ pallets", quantity: 2, price: 10 }],
    });
    yield* rpc.recordDeliveryWithoutTrip({
      ...recorded(no),
      outcome: "refused",
      receiverName: "",
      note: "ZZ wrong size",
    });
    const { returnNo } = yield* rpc.recordCustomerReturn({
      despatchNo: no,
      reason: "wrong_item",
      lines: bol.lines.map((l) => ({
        despatchLineId: l.id,
        quantity: l.quantity,
        disposition: "restock" as const,
      })),
    });
    const problem = rpc.getDespatch({ despatchNo: no }).pipe(Effect.map((d) => d.deliveryProblem));
    // The goods come off, which settles the return; the pallets are still billed.
    yield* rpc.updatePendingInvoice({
      invoiceNo,
      lines: lines.filter((l) => !l.isCharge).map((l) => ({ invoiceLineId: l.id, quantity: 0 })),
      quantityReason: "ZZ refused",
    });
    expect((yield* rpc.getCustomerReturn({ returnNo })).noCredit).not.toBeNull();
    expect(yield* problem).toMatchObject({ handled: null, stillBilled: true });
    yield* rpc.updatePendingInvoice({
      invoiceNo,
      removeLineIds: [lines.find((l) => l.isCharge)!.id],
    });
    expect(yield* problem).toMatchObject({ handled: "return", stillBilled: false });
  });

  it("clears missing proofs kept on paper together, and wants none for a refused load", function* () {
    const first = yield* shipped("carrier");
    const second = yield* shipped("pickup");
    const refused = yield* shipped("carrier");
    const missing = (code: string) =>
      rpc
        .pageDespatches({ customerCode: code as never, missingProof: true })
        .pipe(Effect.map((page) => page.rows.map((row) => row.despatchNo)));
    expect(yield* missing(refused.customerCode)).toEqual([refused.no]);
    yield* rpc.recordDeliveryWithoutTrip({
      ...recorded(refused.no),
      outcome: "refused",
      receiverName: "",
      note: "ZZ wrong size",
    });
    expect(yield* missing(refused.customerCode)).toEqual([]);
    expect((yield* rpc.getDespatch({ despatchNo: refused.no })).proofStatus).toBe("not_needed");

    const both = [first.no, second.no];
    const mark = (despatchNos: ReadonlyArray<number>, onFile: boolean) =>
      rpc.setProofOnFile({ despatchNos: despatchNos as never, onFile });
    yield* mark(both, true).pipe(asRoles(["sales"]), refusedAs("Forbidden"));
    // One wrong number and none are marked.
    yield* mark([...both, 999_999_999], true).pipe(refusedAs("NotFound"));
    expect(yield* missing(first.customerCode)).toEqual([first.no]);
    expect([...(yield* mark(both, true)).changed].sort()).toEqual([...both].sort());
    expect(yield* mark(both, true)).toEqual({ changed: [] });
    expect(yield* missing(first.customerCode)).toEqual([]);
    expect(yield* missing(second.customerCode)).toEqual([]);
    expect(yield* rpc.getDespatch({ despatchNo: first.no })).toMatchObject({
      proofStatus: "on_file",
      proofOnFile: { by: testUser.name },
      proofOfDelivery: null,
    });

    yield* mark([first.no], false);
    expect(yield* missing(first.customerCode)).toEqual([first.no]);
    yield* rpc.uploadProofOfDelivery({
      despatchNo: first.no,
      fileName: "zz.pdf",
      contentType: "application/pdf",
      data: new TextEncoder().encode("%PDF-1.4 ZZ test"),
    });
    expect(yield* mark([first.no], true)).toEqual({ changed: [] });
    expect((yield* rpc.getDespatch({ despatchNo: first.no })).proofStatus).toBe("uploaded");
    yield* rpc.cancelDespatch({ despatchNo: second.no, reason: "ZZ" });
    yield* mark([second.no], true).pipe(refusedAs("InvalidState"));
  });

  it("a carrier's load that came back is a problem; one of our own waits for a trip", function* () {
    const { no, customerCode } = yield* shipped("carrier");
    yield* rpc.recordDeliveryWithoutTrip({
      ...recorded(no),
      outcome: "not_delivered",
      receiverName: "",
      note: "ZZ customer closed",
    });
    expect(yield* listed(customerCode)).toEqual([no]);
    yield* rpc.setDespatchDelivery({ despatchNo: no, deliveryMethod: "own_truck" });
    expect(yield* listed(customerCode)).toEqual([]);
    yield* rpc.setDespatchDelivery({ despatchNo: no, deliveryMethod: "carrier" });
    // Tried again, and it arrived.
    yield* rpc.recordDeliveryWithoutTrip({
      ...recorded(no),
      idempotencyKey: `zz-second-${no}`,
    });
    expect(yield* listed(customerCode)).toEqual([]);
  });

  it("warns on the invoice of our own load that came back, and says so on the order", function* () {
    const { bol, no, orderNo, customerCode, invoiceNo } = yield* shipped("own_truck");
    const driver = yield* rpc.saveDriver({ code: zz("D"), name: "ZZ Driver" });
    const truck = yield* rpc.saveTruck({
      code: zz("T"),
      name: "ZZ Truck",
      floorSpots: 10,
      maxWeightLb: 5000,
      usualDriverCode: driver.code,
    });
    const newTrip = rpc.createTrip({
      tripDate: "2099-06-01" as never,
      truckCode: truck.code,
      despatchNos: [no],
    });
    const problem = rpc.getInvoice({ invoiceNo }).pipe(Effect.map((i) => i.deliveryProblem));
    const order = rpc.getSalesOrder({ orderNo });
    const inList = rpc
      .listSalesOrders({ customerCode })
      .pipe(Effect.map((all) => all.find((o) => o.orderNo === orderNo)));
    const first = yield* newTrip;
    expect(yield* problem).toBeNull();
    expect(yield* order).toMatchObject({ status: "complete", undelivered: [] });
    expect(yield* inList).toMatchObject({ status: "complete", undelivered: false });

    const attempt = { despatchNo: no, location: null, capturedAt: new Date() };
    yield* rpc.recordNotDelivered({
      ...attempt,
      tripNo: first.tripNo,
      reason: "ZZ customer closed",
      idempotencyKey: `zz-back-${no}`,
    });
    // It waits for another trip, not in the queue; its invoice would bill it all the same.
    const cameBack = {
      despatchNo: no,
      outcome: "not_delivered",
      note: "ZZ customer closed",
      shortLines: [],
      goesAgain: true,
    };
    expect(yield* listed(customerCode)).toEqual([]);
    expect(yield* problem).toEqual(cameBack);
    expect(yield* inList).toMatchObject({ status: "complete", undelivered: true });
    const [ten, twenty] = bol.lines;
    const waits = {
      kind: "no_trip",
      despatchNo: no,
      note: "ZZ customer closed",
      on: bol.despatchDate,
      tripNo: null,
      poNo: null,
    };
    expect((yield* order).undelivered).toEqual([
      {
        despatchNo: no,
        salesOrderLineId: ten!.salesOrderLineId,
        outcome: "not_delivered",
        shipped: 10,
        missing: 10,
        why: waits,
      },
      {
        despatchNo: no,
        salesOrderLineId: twenty!.salesOrderLineId,
        outcome: "not_delivered",
        shipped: 20,
        missing: 20,
        why: waits,
      },
    ]);

    // On its next trip it is still not there; delivered short, only what is missing is.
    const second = yield* newTrip;
    expect(yield* problem).toEqual(cameBack);
    // The order line and the shipped lines say why, and when it goes again.
    const again = `Came back: ZZ customer closed. Going again 06/01/99 on RT-${second.tripNo}`;
    const [owed] = (yield* order).undelivered;
    expect(notOnTimeText(owed!.why!)).toBe(again);
    const history = yield* rpc.listDespatchHistory({ despatchNo: no });
    expect(history.map((h) => [h.timing, notOnTimeText(h.why!)])).toEqual([
      ["late", again],
      ["late", again],
    ]);
    yield* rpc.recordDelivery({
      ...attempt,
      tripNo: second.tripNo,
      outcome: "short",
      receiverName: "ZZ Receiver",
      note: "ZZ four short",
      receipt: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1]),
      shortLines: [{ despatchLineId: twenty!.id, delivered: 16 }],
      idempotencyKey: `zz-again-${no}`,
    });
    expect((yield* problem)?.goesAgain).toBeUndefined();
    expect((yield* order).undelivered).toEqual([
      {
        despatchNo: no,
        salesOrderLineId: twenty!.salesOrderLineId,
        outcome: "short",
        shipped: 20,
        missing: 4,
        why: null,
      },
    ]);

    yield* rpc.resolveDeliveryProblem({ despatchNo: no, note: "ZZ sent since" });
    expect(yield* problem).toBeNull();
    expect((yield* order).undelivered).toEqual([]);
    expect(yield* inList).toMatchObject({ undelivered: false });
  });

  it("tells the rep and whoever entered the order of a problem, each once", function* () {
    const rep = yield* staff("ZZ Rep");
    const desk = yield* staff("ZZ Desk");
    const watcher = yield* staff("ZZ Watcher");
    const bystander = yield* staff("ZZ Bystander");
    const { no, customerCode, orderNo } = yield* shipped("carrier", desk.id);
    const repCode = yield* fixtures.referenceCode("rep", zz("R"), {});
    yield* sql`UPDATE customers SET rep_code = ${repCode} WHERE code = ${customerCode}`;
    yield* rpc.setStaffPreferences({
      userId: rep.id,
      defaultLocationCode: null,
      printImmediately: false,
      accessHours: null,
      repCode,
    });
    yield* rpc
      .setRecordWatch({ kind: "salesOrder", key: String(orderNo), watching: true })
      .pipe(as(watcher));

    yield* rpc.recordDeliveryWithoutTrip({
      ...recorded(no),
      outcome: "short",
      note: "ZZ call 604-555-0199",
    });
    // Lock screens show it, so a phone number in the note is left out.
    const told = ["problem: Short: ZZ call [contact hidden]"];
    expect(yield* bell(rep, no)).toEqual(told);
    expect(yield* bell(desk, no)).toEqual(told);
    expect(yield* bell(watcher, orderNo)).toEqual([`change: Delivered short: BOL ${no}`]);
    expect(yield* bell(bystander, no)).toEqual([]);

    // With nobody to tell, the whole order desk is: rolled back, so that the tests running
    // beside this one don't hear of it.
    const heard = yield* rolledBack(
      Effect.gen(function* () {
        const nobodys = yield* shipped("carrier");
        yield* sql`UPDATE sales_orders SET created_by = NULL WHERE order_no = ${nobodys.orderNo}`;
        yield* rpc.recordDeliveryWithoutTrip({
          ...recorded(nobodys.no),
          outcome: "refused",
          note: "ZZ wrong boxes",
        });
        return yield* bell(bystander, nobodys.no);
      }),
    );
    expect(heard).toEqual(["problem: Refused: ZZ wrong boxes"]);
  });

  it("says a pickup is ready, once, and only a pickup still waiting", function* () {
    const desk = yield* staff("ZZ Desk");
    const { no } = yield* shipped("pickup", desk.id);
    const ready = { despatchNo: no, ready: true };
    const marked = yield* rpc.setReadyForPickup(ready);
    expect(marked).toMatchObject({ readyForPickupBy: testUser.name });
    expect(marked.readyForPickupAt).not.toBeNull();
    yield* rpc.setReadyForPickup(ready);
    expect(yield* bell(desk, no)).toEqual(["change: Ready for pickup: tell the customer"]);

    expect(
      (yield* rpc.setReadyForPickup({ despatchNo: no, ready: false })).readyForPickupAt,
    ).toBeNull();
    yield* rpc.recordDeliveryWithoutTrip(recorded(no));
    yield* rpc.setReadyForPickup(ready).pipe(refusedAs("InvalidState"));
    const carried = yield* shipped("carrier");
    yield* rpc
      .setReadyForPickup({ despatchNo: carried.no, ready: true })
      .pipe(refusedAs("InvalidState"));
  });
});
