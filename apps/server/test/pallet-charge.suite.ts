import { expect } from "@effect/vitest";
import { STANDARD_PALLET } from "@rl-one/domain";
import { DEFAULT_SETTINGS } from "@rl-one/domain/quoting";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import {
  archiveSpec,
  cloneSpec,
  convertQuote,
  duplicateQuote,
  getQuote,
  getSpec,
  newQuote,
  raiseVersion,
  requoteQuote,
  saveQuote,
  updateSpec,
} from "./quoting-records.ts";
import { creditLines, intoStock, newSpec, orderItem, shipLines } from "./records.ts";
import {
  asRoles,
  day,
  fixtures,
  insert,
  refusedAs,
  rolledBack,
  rpc,
  sql,
  suite,
  zz,
} from "./support.ts";

/**
 * The pallet charge from quote to invoice (docs/quoting.md, "The pallet charge"), and the
 * one-time charges quoted to be confirmed. Made-up ZZ data and amounts.
 *
 * `quoting-quotes.test.ts` runs these after its own, as it does the conversions: both depend on
 * the shared quoting settings. Only the tests that change the pallet prices roll back, so no
 * other file sees them; the long ones commit, as a transaction held open would keep every other
 * file waiting for the next order, BOL or invoice number.
 */

const order = { quantity: 500, dueOn: day("2027-02-01") };

/** No approval, and the pallet prices given, inside the caller's rolled-back transaction. */
const settings = (
  palletPrices: ReadonlyArray<{
    name: string;
    size?: string;
    price: number | null;
    isDefault: boolean;
  }>,
) => rpc.updateQuotingSettings({ settings: { palletPrices, approval: { required: "off" } } });

const STANDARD = { name: "Standard", price: 11, isDefault: true };
const OVERSIZE = { name: "Oversize", price: 30, isDefault: false };

/** An approved item, `palletQty` a pallet at `palletPrice`. */
const item = (palletPrice: number | null, customerCode?: string, palletQty = 100) =>
  newSpec({ ...(customerCode ? { customerCode } : {}), version: { palletQty, palletPrice } });

/** Free stock of a part, on a pallet for each of `quantities`. */
const stock = (partId: number, ...quantities: ReadonlyArray<number>) =>
  Effect.forEach(quantities, (quantity) => intoStock(partId, quantity), { discard: true });

/** The invoice of what was shipped. */
const invoiceOf = (despatch: { readonly invoiceNo: number | null }) =>
  rpc.getInvoice({ invoiceNo: despatch.invoiceNo! });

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
  suite("the pallet charge", (it) => {
    const test = it.rolledBack;

    test("starts a new quote at the default price, and leaves older quotes without one", function* () {
      const customerCode = yield* fixtures.customer(zz("C"), { taxPct: 5 });

      // Shipped with no amounts: a new quote has no pallet charge until someone types one.
      yield* settings([{ ...STANDARD, price: null }]);
      const before = yield* newQuote("slotted", { customerCode });
      expect(before.copy.palletPrice).toBeNull();

      // The shipped default is the standard pallet: 40 × 48 at $12 (Trello card 57).
      expect(DEFAULT_SETTINGS.palletPrices.find((p) => p.isDefault)).toMatchObject({
        size: STANDARD_PALLET.size,
        price: STANDARD_PALLET.price,
      });

      yield* settings([{ ...STANDARD, size: "40 × 48" }, OVERSIZE]);
      const created = yield* newQuote("slotted", { customerCode });
      expect(created.copy).toMatchObject({ palletPrice: 11, palletSize: "40 × 48" });
      // Its board is priced by hand: left to the price books, the workings name every book on
      // file, and other test files add some while this runs.
      const inputs = { ...(created.inputs as object), msfOverride: 100 };
      const quote = yield* saveQuote(created, { inputs });
      // Every quote type takes it: it sits on the quote, not in the engine.
      const partition = yield* newQuote("partition", { customerCode });
      expect(partition.copy).toMatchObject({ palletPrice: 11, palletSize: "40 × 48" });
      const free = yield* saveQuote(quote, { copy: { palletPrice: 0 } });
      expect(free.copy.palletPrice).toBe(0);
      // A custom pallet: its own size and price.
      const typed = yield* saveQuote(quote, {
        copy: { palletPrice: 17.5, palletSize: " 48 × 48 " },
      });
      expect(typed.copy).toMatchObject({ palletPrice: 17.5, palletSize: "48 × 48" });
      // Never in the price: the breaks are what they were.
      expect(typed.breaks).toEqual(quote.breaks);
      expect(typed.results).toEqual(quote.results);

      // A quote from before the charge: reopened, saved, sent and requoted, it gains none.
      const old = yield* saveQuote(before, { title: "ZZ old" });
      expect(old.copy).toMatchObject({ palletPrice: null, palletSize: "" });
      expect(old.breaks).toEqual(before.breaks);
      yield* sql`UPDATE quotes SET status = 'sent', sent_at = now() WHERE quote_no = ${old.quoteNo}`;
      const requoted = yield* requoteQuote(old, "pricing", { prices: "as_sent" });
      expect(requoted.copy.palletPrice).toBeNull();
      expect(requoted.breaks.map((b) => b.unitPrice)).toEqual(old.breaks.map((b) => b.unitPrice));

      // A copy and a requote of one that has it start at its own price.
      const copy = yield* duplicateQuote(typed);
      expect(copy.copy).toMatchObject({ palletPrice: 17.5, palletSize: "48 × 48" });

      // It is a price: staff without prices.view get neither it nor the list.
      const hidden = yield* getQuote(typed).pipe(asRoles(["production"]));
      expect(hidden.copy.palletPrice).toBeNull();
      const setup = yield* rpc.getQuotingSetup().pipe(asRoles(["production"]));
      expect(setup.settings.palletPrices.map((p) => [p.name, p.price])).toEqual([
        ["Standard", null],
        ["Oversize", null],
      ]);
    });

    test("refuses two defaults and two prices of one name", function* () {
      for (const palletPrices of [
        [STANDARD, { ...OVERSIZE, isDefault: true }],
        [STANDARD, { ...OVERSIZE, name: "standard" }],
      ]) {
        yield* settings(palletPrices).pipe(refusedAs("ValidationFailed"));
      }
    });

    it("applies the default pallet price to existing items (Trello card 123)", function* () {
      // None, with a dead older version; free; another price, with a newer version with none;
      // and an archived item with none.
      const none = yield* item(null);
      const free = yield* item(0);
      const other = yield* item(30);
      const archived = yield* item(null);
      yield* archiveSpec(archived);
      const second = { versionNo: 2, description: "ZZ version" };
      const dead = yield* insert("spec_versions", {
        specId: none.specId,
        status: "dead",
        ...second,
      });
      const newer = yield* insert("spec_versions", {
        specId: other.specId,
        status: "pending",
        ...second,
      });

      yield* Effect.gen(function* () {
        yield* holdItems;
        yield* settings([STANDARD, OVERSIZE]);
        const priceOf = (versionId: number) =>
          sql<{ price: number | null }>`
            SELECT pallet_price::float8 AS price FROM spec_versions WHERE id = ${versionId}
          `.pipe(Effect.map((rows) => rows[0]!.price));

        // Other test files make items meanwhile: the counts include at least these.
        const counts = yield* rpc.countItemPalletCharges();
        expect(counts).toMatchObject({ price: 11, size: "" });
        expect(counts.noCharge).toBeGreaterThanOrEqual(2);
        expect(counts.other).toBeGreaterThanOrEqual(1);

        // A price that is not the default's is refused, changing nothing.
        yield* rpc
          .applyItemPalletCharge({ scope: "no_charge", price: 12 })
          .pipe(refusedAs("InvalidState"));
        expect(yield* priceOf(none.specVersionId)).toBeNull();

        // Only items with no pallet charge: free and other prices stay.
        const some = yield* rpc.applyItemPalletCharge({ scope: "no_charge", price: 11 });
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
        const toAll = rpc.applyItemPalletCharge({ scope: "all", price: 11 });
        yield* toAll;
        expect(yield* priceOf(free.specVersionId)).toBe(11);
        expect(yield* priceOf(other.specVersionId)).toBe(11);
        expect(yield* priceOf(dead)).toBeNull();
        expect(yield* priceOf(archived.specVersionId)).toBeNull();
        const after = yield* rpc.countItemPalletCharges();
        expect(after.standard).toBeGreaterThanOrEqual(3);

        // A default with no price has nothing to apply.
        yield* settings([{ ...STANDARD, price: null }]);
        yield* toAll.pipe(refusedAs("InvalidState"));
        // Changing items is for managers and admins.
        yield* toAll.pipe(asRoles(["estimating"]), refusedAs("Forbidden"));
      }).pipe(rolledBack);
    }, 30_000);

    it("goes from the quote to the item, the order and each despatch's invoice", function* () {
      const customerCode = yield* fixtures.customer(zz("C"), { taxPct: 5 });
      const created = yield* newQuote("slotted", { customerCode });
      yield* saveQuote(created, {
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

      const preview = yield* rpc.previewQuoteConversion({ quoteNo: created.quoteNo });
      expect(preview.unconfirmedCharges).toEqual([
        { key: "plates", label: "Printing plates" },
        { key: "extra0", label: "ZZ tooling" },
      ]);
      const won = yield* convertQuote(created, {
        boughtIn: "receive_to_stock",
        palletQty: 300,
        confirmedCharges: { plates: 95 },
        order: { breakSeq: 1, quantity: 1000, requiredDate: order.dueOn },
      });
      const spec = yield* getSpec(won);
      expect(spec).toMatchObject({ palletPrice: 30, palletQty: 300 });
      // The plates were priced on converting; the tooling nobody priced is not charged.
      expect(spec.charges.map((c) => [c.description, c.price])).toEqual([
        ["Printing plates", 95],
        ["Cutting die", 45],
      ]);
      expect(spec.internalNotes).toContain("Quoted to be confirmed, not charged yet: ZZ tooling");

      const sold = yield* rpc.getSalesOrder({ orderNo: won.salesOrderNo! });
      expect(sold.lines[0]).toMatchObject({ palletPrice: 30, palletQty: 300 });
      // Its own line on the invoice: never a one-time order charge too, which would bill twice.
      expect(sold.charges.map((c) => c.description)).toEqual(["Printing plates", "Cutting die"]);
      const ack = yield* rpc.getOrderAcknowledgement({ orderNo: sold.orderNo });
      expect(ack.lines[0]).toMatchObject({ palletPrice: 30, palletQty: 300, quantity: 1000 });
      // An estimate: the total is the goods and the one-time charges.
      expect(ack.total).toBeCloseTo((ack.lines[0]!.lineValue ?? 0) + 140, 2);

      // The item's price changes for later orders; this one keeps its own.
      yield* rpc.setSpecPalletPrice({ specNo: won.specNo, palletPrice: 40 });
      const line = sold.lines[0]!;
      const same = yield* rpc.getSalesOrder({ orderNo: sold.orderNo });
      expect(same.lines[0]?.palletPrice).toBe(30);

      // Two part shipments, each billed its own pallets.
      yield* stock(line.partId, 400, 400, 400);
      const shipment = (quantity: number) => ({
        customerCode,
        lines: [{ salesOrderLineId: line.id, quantity }],
      });
      // It gives up when another file's test holds the BOL number for a while: ask again.
      const foreseen = yield* rpc
        .previewDespatchInvoice(shipment(600))
        .pipe(Effect.repeat({ until: (shown) => shown.goodsTotal !== null, times: 10 }));
      const firstInvoice = yield* invoiceOf(yield* rpc.createDespatch(shipment(600)));
      // Create BOL shows the invoice's own figure before it ships, pallets and charges in it.
      expect(foreseen).toMatchObject({
        goodsTotal: firstInvoice.goodsTotal,
        palletTotal: 60,
        currencyCode: "CAD",
      });
      // More than the order may ship: there is no invoice to tell of.
      const tooMany = yield* rpc.previewDespatchInvoice(shipment(90_000));
      expect(tooMany.goodsTotal).toBeNull();
      const palletLines = (i: typeof firstInvoice) =>
        i.lines.filter((l) => l.description === "Pallets");
      expect(palletLines(firstInvoice)).toMatchObject([
        {
          quantity: 2,
          price: 30,
          goodsValue: 60,
          taxValue: 3,
          isCharge: true,
          orderNo: sold.orderNo,
          salesOrderChargeId: null,
        },
      ]);
      expect(firstInvoice.chargesTotal).toBe(60 + 140);

      const second = yield* shipLines(customerCode, [[line.id, 400, { palletCount: 3 }]]);
      const secondInvoice = yield* invoiceOf(second);
      expect(palletLines(secondInvoice)).toMatchObject([{ quantity: 3, goodsValue: 90 }]);
      expect(secondInvoice.chargesTotal).toBe(90);

      // Staff correct the count while it is pending; a goods line's quantity stays shipped.
      const pallets = palletLines(secondInvoice)[0]!;
      const toOne = (invoiceLineId: number) =>
        rpc.updatePendingInvoice({
          invoiceNo: secondInvoice.invoiceNo,
          lines: [{ invoiceLineId, quantity: 1 }],
        });
      const corrected = yield* toOne(pallets.id);
      expect(palletLines(corrected)).toMatchObject([
        { quantity: 1, price: 30, goodsValue: 30, taxValue: 1.5 },
      ]);
      expect(corrected.chargesTotal).toBe(30);
      expect(corrected.goodsTotal).toBeCloseTo(secondInvoice.goodsTotal! - 60, 2);
      yield* toOne(secondInvoice.lines[0]!.id).pipe(refusedAs("ValidationFailed"));

      // Cancelled, its invoice is void and the next despatch bills the pallets it uses.
      yield* rpc.cancelDespatch({ despatchNo: second.despatchNo, reason: "ZZ wrong" });
      expect((yield* invoiceOf(second)).status).toBe("void");
      const again = yield* shipLines(customerCode, [[line.id, 400, { palletCount: 2 }]]);
      const againInvoice = yield* invoiceOf(again);
      expect(palletLines(againInvoice)).toMatchObject([{ quantity: 2, goodsValue: 60 }]);

      // Credited like any charge.
      yield* rpc.issueInvoices({ invoiceNos: [againInvoice.invoiceNo] });
      const credit = yield* creditLines(againInvoice.invoiceNo, [
        [palletLines(againInvoice)[0]!.id, 1],
      ]);
      expect(credit.lines).toMatchObject([
        { description: "Pallets", quantity: 1, goodsValue: 30, isCharge: true },
      ]);
    }, 60_000);

    it("is kept by new versions and copies, and by a requote that says nothing of it", function* () {
      const { specNo, customerCode } = yield* item(25);
      expect(yield* raiseVersion(specNo, "ZZ")).toMatchObject({ palletPrice: 25 });
      const copy = yield* cloneSpec(specNo);
      expect(copy.palletPrice).toBe(25);
      // An edit of the design leaves it alone.
      expect(yield* updateSpec(copy, { description: "ZZ" })).toMatchObject({ palletPrice: 25 });

      const hidden = yield* getSpec(specNo).pipe(asRoles(["production"]));
      expect(hidden.palletPrice).toBeNull();
      yield* rpc
        .setSpecPalletPrice({ specNo, palletPrice: 1 })
        .pipe(asRoles(["production"]), refusedAs("Forbidden"));

      // Quoted with no charge, then the item was given one: its requote keeps the item's.
      const quote = yield* newQuote("slotted", { customerCode });
      yield* saveQuote(quote, {
        inputs: { ...(quote.inputs as object), msfOverride: 100 },
        copy: { palletPrice: null },
      });
      const won = yield* convertQuote(quote, { boughtIn: "receive_to_stock" });
      yield* rpc.setSpecPalletPrice({ specNo: won.specNo, palletPrice: 14 });
      const requote = yield* requoteQuote(quote, "pricing", { prices: "today" });
      expect(requote.copy.palletPrice).toBeNull();
      const again = yield* convertQuote(requote, { boughtIn: "receive_to_stock" });
      expect(again.specNo).toBe(won.specNo);
      expect((yield* getSpec(won)).palletPrice).toBe(14);
    });

    it("bills no charge for items without one, free pallets, or lines not invoiced", function* () {
      const shipped = (palletPrice: number | null, more: Parameters<typeof orderItem>[1] = {}) =>
        Effect.gen(function* () {
          const { specNo, customerCode } = yield* item(palletPrice);
          const { line } = yield* orderItem(specNo, { ...order, ...more });
          expect(line.palletPrice).toBe(palletPrice);
          yield* stock(line.partId, 500);
          return yield* shipLines(customerCode, [[line.id, 500, { palletCount: 5 }]]);
        });
      for (const palletPrice of [null, 0]) {
        expect((yield* invoiceOf(yield* shipped(palletPrice))).lines).toHaveLength(1);
      }
      expect((yield* shipped(11, { orderType: "works_only" })).invoiceNo).toBeNull();
    });

    it("bills a pallet several lines share once, and each order's pallets on its own", function* () {
      const small = yield* item(11);
      const { customerCode } = small;
      const large = yield* item(30, customerCode);
      const one = yield* orderItem(small.specNo, order);
      const two = yield* orderItem(large.specNo, { ...order, orderNo: one.orderNo });
      // Another order at the first item's price.
      const three = yield* orderItem(small.specNo, order);
      yield* stock(one.partId, 1000);
      yield* stock(two.partId, 500);
      // 2 + 2 + 1 pallets by line, but the load went on 4: two lines share one.
      const despatch = yield* shipLines(
        customerCode,
        [
          [one.lineId, 500, { palletCount: 2 }],
          [two.lineId, 500, { palletCount: 2 }],
          [three.lineId, 500, { palletCount: 1 }],
        ],
        { palletCount: 4 },
      );
      const invoice = yield* invoiceOf(despatch);
      const pallets = invoice.lines.filter((l) => l.isCharge);
      expect(pallets.reduce((n, l) => n + l.quantity, 0)).toBe(4);
      expect(pallets.map((l) => [l.orderNo, l.quantity, l.price])).toEqual([
        [one.orderNo, 2, 11],
        [one.orderNo, 2, 30],
      ]);
      // The charges stand apart from the goods, with one gap above the first.
      expect(pallets.map((l) => l.spaceBefore)).toEqual([true, false]);
    });

    it("counts a line's stock pallets where the shipper typed only the others'", function* () {
      const small = yield* item(12);
      const { customerCode } = small;
      const large = yield* item(30, customerCode);
      const one = yield* orderItem(small.specNo, { quantity: 1000 });
      const two = yield* orderItem(large.specNo, { quantity: 1000, orderNo: one.orderNo });
      // Each shipment takes two stock pallets of each item; one line's count is left blank.
      for (const typed of [0, 1]) {
        yield* stock(one.partId, 250, 250);
        yield* stock(two.partId, 250, 250);
        const despatch = yield* shipLines(customerCode, [
          [one.lineId, 500, typed === 0 ? { palletCount: 3 } : {}],
          [two.lineId, 500, typed === 1 ? { palletCount: 3 } : {}],
        ]);
        expect(despatch.palletCount).toBe(5);
        const invoice = yield* invoiceOf(despatch);
        expect(invoice.lines.filter((l) => l.isCharge).map((l) => [l.quantity, l.price])).toEqual([
          [typed === 0 ? 3 : 2, 12],
          [typed === 1 ? 3 : 2, 30],
        ]);
      }
    });

    it("can be changed on the line, which marks a sent acknowledgement out of date", function* () {
      const { orderNo, lineId } = yield* orderItem((yield* item(11)).specNo, order);
      yield* rpc.markOrderAcknowledgementSent({ orderNo });
      const outOfDate = Effect.map(rpc.getSalesOrder({ orderNo }), (o) => o.ackChangedSinceSent);
      expect(yield* outOfDate).toBe(false);
      const changed = yield* rpc.updateOrderLine({ lineId, palletPrice: 18 });
      expect(changed.palletPrice).toBe(18);
      expect(yield* outOfDate).toBe(true);
      yield* rpc
        .updateOrderLine({ lineId, palletPrice: 1 })
        .pipe(asRoles(["production"]), refusedAs("Forbidden"));
    });
  });
