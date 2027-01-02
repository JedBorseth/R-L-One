import { expect } from "@effect/vitest";
import { businessDate, type IsoDate, type UpsertPriceBookInput } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcHandlers } from "../src/handlers.ts";
import { DuePrices } from "../src/quoting/DuePrices.ts";
import {
  applyIncrease,
  bookOf,
  customerIncrease,
  increaseImpact,
  inDays,
  millIncrease,
  newQuote,
  saveQuote,
  undoIncrease,
} from "./quoting-records.ts";
import { newItem, newSpec } from "./records.ts";
import {
  asRoles,
  fixtures,
  freeEct,
  inSnapshot,
  insert,
  layer,
  refusedAs,
  rpc,
  sql,
  suite,
  testLayer,
  testUser,
  update,
  zz,
} from "./support.ts";

/**
 * Prices with a date to come (docs/quoting.md): books, supplier increases and supplier price
 * changes wait for their day, and what a change does to margins. Rolled back, since putting in
 * what is due touches every book waiting on this database. What compares a cost before and after
 * a change is `inSnapshot`: another test file saves the company's box rates for a moment
 * (`withQuoting`), and a quote between the two would cost something else.
 */

/** A made-up one-tier book at `price` per MSF for one grade. */
const body = (price: number, ect = 9996) => bookOf(`ECT${ect}`, [price]);

const book = (code: string, over: Partial<UpsertPriceBookInput> = {}): UpsertPriceBookInput => ({
  code,
  name: `ZZ Board ${code}`,
  currency: "CAD",
  effectiveDate: "2026-01-01" as IsoDate,
  body: body(100),
  ...over,
});

/** Saves a `book` under this code. */
const saveBook = (code: string, over: Partial<UpsertPriceBookInput> = {}) =>
  rpc.upsertPriceBook(book(code, over));

const bookNow = (code: string) =>
  Effect.gen(function* () {
    const books = yield* rpc.listPriceBooks({ includeInactive: true });
    const { body, active, effectiveDate } = books.find((b) => b.code === code)!;
    return { price: body.grades[0]!.prices[0], active, on: effectiveDate };
  });

layer(testLayer(Layer.merge(RpcHandlers, DuePrices.live)), { timeout: 30_000 })(
  "prices with a date to come",
  (it) => {
    const test = it.rolledBack;

    test("keeps a book's new list waiting until its day, then puts it in once", function* () {
      const due = yield* DuePrices;
      const code = zz("PB");
      yield* saveBook(code);
      const [first, second] = [inDays(30), inDays(60)];
      const answer = yield* saveBook(code, {
        body: body(120),
        effectiveDate: first,
        reason: "ZZ letter",
      });
      // The book is as it was, with nothing in its history.
      expect(answer.body.grades[0]!.prices).toEqual([100]);
      expect(yield* bookNow(code)).toEqual({ price: 100, active: true, on: "2026-01-01" });
      expect(yield* rpc.listPriceBookHistory({ code })).toEqual([]);
      const [waiting] = yield* rpc.listScheduledPriceBooks({ code });
      expect(waiting).toMatchObject({
        bookCode: code,
        effectiveDate: first,
        reason: "ZZ letter",
        createdBy: testUser.id,
      });

      // One list a day: another for the same day is refused, but the waiting one can change.
      yield* saveBook(code, { body: body(130), effectiveDate: first }).pipe(
        refusedAs("InvalidState"),
      );
      const edit = {
        ...book(code, { body: body(125), effectiveDate: first }),
        scheduledId: waiting!.id,
        seenUpdatedAt: waiting!.updatedAt,
      };
      yield* rpc.upsertPriceBook(edit);
      yield* saveBook(code, { body: body(140), effectiveDate: second });
      const both = yield* rpc.listScheduledPriceBooks({ code });
      expect(both.map((w) => [w.effectiveDate, w.body.grades[0]!.prices[0]])).toEqual([
        [first, 125],
        [second, 140],
      ]);

      yield* due.apply(inDays(29));
      expect((yield* bookNow(code)).price).toBe(100);
      yield* due.apply(first);
      yield* due.apply(first);
      expect(yield* bookNow(code)).toEqual({ price: 125, active: true, on: first });
      // What it replaced can still be restored.
      const history = yield* rpc.listPriceBookHistory({ code });
      expect(history.map((h) => h.body.grades[0]!.prices[0])).toEqual([100]);

      // An edit of prices that have since gone in is refused.
      yield* rpc.upsertPriceBook(edit).pipe(refusedAs("InvalidState"));

      const [left] = yield* rpc.listScheduledPriceBooks({ code });
      yield* rpc.cancelScheduledPriceBook({ id: left!.id });
      yield* rpc.cancelScheduledPriceBook({ id: left!.id }).pipe(refusedAs("NotFound"));
      yield* due.apply(second);
      expect((yield* bookNow(code)).price).toBe(125);
    });

    test("leaves a new book switched off until its first list starts", function* () {
      const code = zz("PB");
      const starts = inDays(10);
      const made = yield* saveBook(code, { effectiveDate: starts });
      expect(made).toMatchObject({ active: false, startsOn: starts });
      // Its prices change in place: there is nothing in force to keep.
      yield* saveBook(code, { effectiveDate: starts, body: body(105) });
      expect(yield* rpc.listScheduledPriceBooks({ code })).toEqual([]);
      yield* (yield* DuePrices).apply(starts);
      expect(yield* bookNow(code)).toEqual({ price: 105, active: true, on: starts });
    });

    test("puts in prices whose day has come when quoting reads them, if the run was missed", function* () {
      const code = zz("PB");
      yield* saveBook(code);
      yield* saveBook(code, { body: body(120), effectiveDate: inDays(5) });
      yield* sql`
        UPDATE board_price_book_scheduled SET effective_date = ${businessDate()}
        WHERE book_code = ${code}
      `;
      const setup = yield* rpc.getQuotingSetup();
      expect(setup.books.find((b) => b.code === code)!.body.grades[0]!.prices).toEqual([120]);
    });

    test("approves a supplier increase ahead and raises the book on its day", function* () {
      const due = yield* DuePrices;
      const code = zz("PB");
      yield* saveBook(code);
      const starts = inDays(20);
      const { id } = yield* millIncrease(code, 5, { effectiveDate: starts });
      expect(yield* applyIncrease({ id })).toMatchObject({
        status: "applied",
        bookPending: true,
      });
      expect((yield* bookNow(code)).price).toBe(100);
      // Undone while it waits, there is nothing to put back.
      expect(yield* undoIncrease({ id })).toMatchObject({
        status: "draft",
        bookPending: false,
      });
      yield* due.apply(starts);
      expect((yield* bookNow(code)).price).toBe(100);

      // A new list that starts first is what the increase raises.
      yield* applyIncrease({ id });
      yield* saveBook(code, { body: body(200), effectiveDate: inDays(10) });
      yield* due.apply(starts);
      yield* due.apply(starts);
      expect(yield* bookNow(code)).toEqual({ price: 210, active: true, on: starts });
      yield* undoIncrease({ id });
      expect((yield* bookNow(code)).price).toBe(200);
    });

    test("dates a supplier price change, and works it out from the prices of the day", function* () {
      const due = yield* DuePrices;
      const supplierCode = yield* fixtures.supplier();
      const { materialId } = yield* fixtures.boardPart();
      const priced = (pricePerMsf: number) => {
        const bands = [{ fromFt2: 0, toFt2: 99999, pricePerMsf }];
        return rpc.upsertSupplierMaterial({ supplierCode, materialId, bands });
      };
      const now = rpc
        .listSupplierMaterials({ supplierCode })
        .pipe(Effect.map((rows) => rows[0]!.bands.map((b) => b.pricePerMsf)));
      const change = {
        supplierCode,
        method: "pct" as const,
        value: 10,
        rounding: "nearest" as const,
        reason: "ZZ letter",
        effectiveDate: inDays(15),
      };
      yield* priced(100);
      const set = yield* rpc.applySupplierPriceChange(change);
      expect(set).toMatchObject({ appliedAt: null, effectiveDate: inDays(15), materials: 0 });
      expect(yield* now).toEqual([100]);
      yield* priced(200);
      yield* due.apply(inDays(14));
      expect(yield* now).toEqual([200]);
      yield* due.apply(inDays(15));
      yield* due.apply(inDays(15));
      expect(yield* now).toEqual([220]);
      yield* rpc.cancelSupplierPriceChange({ id: set.id }).pipe(refusedAs("InvalidState"));

      // One dropped before its day never goes in; one with nothing to change says so and waits.
      const dropped = yield* rpc.applySupplierPriceChange(change);
      yield* rpc.cancelSupplierPriceChange({ id: dropped.id });
      const stuck = yield* rpc.applySupplierPriceChange(change);
      yield* sql`DELETE FROM supplier_material_price_bands WHERE supplier_material_id IN (
          SELECT id FROM supplier_materials WHERE supplier_code = ${supplierCode})`;
      yield* due.apply(inDays(15));
      const listed = yield* rpc.listSupplierPriceChanges({ supplierCode });
      expect(listed.map((c) => c.id)).toEqual([stuck.id, set.id]);
      expect(listed[0]).toMatchObject({ appliedAt: null });
      expect(listed[0]!.problem).not.toBe("");
    });

    it.within(inSnapshot)(
      "lists the items and open quotes a price change leaves under the target margin",
      function* () {
        const ect = yield* freeEct;
        const code = zz("PB");
        // A name of its own: its quotes take letters from it, and the snapshot can't see the ones
        // another file's "Test Customer" takes meanwhile, so both would save the same.
        const customerCode = yield* fixtures.customer(zz("C"), { name: "Umber Yarrow Kites" });
        yield* saveBook(code, { body: body(100, ect) });

        const onBoard = (inputs: unknown, grade = `ECT${ect}`) => {
          const base = inputs as Record<string, unknown>;
          return {
            ...base,
            board: { ...(base.board as object), grade, flute: "C", wall: "SW" },
            columns: { mode: "qty", values: [1000] },
          };
        };
        /** A quote for 1,000 at 100/MSF, sold 1.25 times what it costs: a 20% margin. */
        const quote = Effect.gen(function* () {
          const made = yield* newQuote("slotted", { customerCode });
          return yield* saveQuote(made, { inputs: onBoard(made.inputs) });
        });
        const open = yield* quote;
        const cost = open.breaks[0]!.unitCost!;
        expect(cost).toBeGreaterThan(0);
        const sellAt = (quoteNo: number, price: number) => sql`
          UPDATE quote_breaks SET unit_price = ${price}
          WHERE quote_id = (SELECT id FROM quotes WHERE quote_no = ${quoteNo})
        `;
        yield* sellAt(open.quoteNo, cost * 1.25);
        // Priced so high that no change takes it near the target, and one the customer lost.
        const rich = yield* quote;
        yield* sellAt(rich.quoteNo, cost * 100);
        const lost = yield* quote;
        yield* sellAt(lost.quoteNo, cost * 1.25);
        yield* update("quotes", { quoteNo: lost.quoteNo }, { status: "lost" });

        const { specNo, specVersionId } = yield* fixtures.spec(customerCode, { status: "pending" });
        const seeded = yield* rpc.getSpecCosting({ specNo });
        yield* rpc.costSpec({ specNo, quoteType: "slotted", inputs: onBoard(seeded.inputs) });
        const [itemCost] = yield* sql<{ each: number }>`
          SELECT total_cost_per_1000::float8 / 1000 AS each FROM spec_qty_breaks
          WHERE spec_version_id = ${specVersionId} AND quantity = 1000
        `;
        yield* update("spec_qty_breaks", { specVersionId }, { priceEach: itemCost!.each * 1.25 });

        const mine = (keys: ReadonlyArray<{ key: string }>) => keys.map((r) => r.key).sort();
        const never = yield* rpc.priceBookImpact({ code, targetMarginPct: 18 });
        expect(never).toMatchObject({ effectiveDate: null, rows: [] });

        const starts = inDays(30);
        yield* saveBook(code, { body: body(150, ect), effectiveDate: starts });
        const [waiting] = yield* rpc.listScheduledPriceBooks({ code });
        const ahead = { code, scheduledId: waiting!.id, targetMarginPct: 18 };
        const impact = yield* rpc.priceBookImpact(ahead);
        expect(impact.effectiveDate).toBe(starts);
        expect(mine(impact.rows)).toEqual([String(open.quoteNo), specNo].sort());
        const row = impact.rows.find((r) => r.kind === "quote")!;
        expect(row).toMatchObject({ customerCode, quantity: 1000 });
        expect(row.oldMarginPct).toBeCloseTo(20, 0);
        expect(row.newCostEach).toBeGreaterThan(row.oldCostEach);
        expect(row.newMarginPct).toBeLessThan(18);
        // With no target every margin that falls is listed.
        const all = yield* rpc.priceBookImpact({ ...ahead, targetMarginPct: null });
        expect(mine(all.rows)).toEqual([String(open.quoteNo), String(rich.quoteNo), specNo].sort());

        // Once they are in, the change just made is what is compared.
        yield* (yield* DuePrices).apply(starts);
        const after = yield* rpc.priceBookImpact({ code, targetMarginPct: 18 });
        expect(after.rows.map((r) => [r.key, r.newMarginPct])).toEqual(
          impact.rows.map((r) => [r.key, r.newMarginPct]),
        );
        // It shows what things cost and sell at.
        yield* rpc.priceBookImpact({ code }).pipe(asRoles(["shopfloor"]), refusedAs("Forbidden"));
      },
    );
  },
);

suite("customer increases with exclusions", (it) => {
  it("leaves the items and board grades on the list at their price", function* () {
    const { customerCode, ...raised } = yield* newSpec();
    const item = yield* newItem({ customerCode });
    const grade = zz("G");
    const board = yield* fixtures.boardPart(grade);
    const onGrade = yield* newSpec({
      customerCode,
      version: { stockBoardPartId: board.partId },
    });

    /** Price lists: the left-out item's, and one for sheets of the left-out grade. */
    const priceList = (partId: number) =>
      Effect.gen(function* () {
        const customerPriceId = yield* insert("customer_prices", { customerCode, partId });
        yield* insert("customer_price_bands", { customerPriceId, fromQty: 0, priceEach: 10 });
        return customerPriceId;
      });
    const itemList = yield* priceList(item.partId);
    const sheetList = yield* priceList(board.partId);
    const otherList = yield* priceList((yield* fixtures.boardPart()).partId);

    yield* customerIncrease([customerCode], 10, { excludeItems: ["ZZNOITEM"] }).pipe(
      refusedAs("UnknownReference", { field: "excludeItems", value: "ZZNOITEM" }),
    );
    yield* customerIncrease([customerCode], 10, { excludeGrades: ["ZZNOGRADE"] }).pipe(
      refusedAs("UnknownReference", { field: "excludeGrades", value: "ZZNOGRADE" }),
    );

    const saved = yield* customerIncrease([customerCode], 10, {
      excludeItems: [item.specNo.toLowerCase(), item.specNo],
      excludeGrades: [grade],
    });
    expect(saved).toMatchObject({ excludeItems: [item.specNo], excludeGrades: [grade] });
    expect((yield* increaseImpact(saved)).rows[0]!.specCount).toBe(1);
    const [letter] = yield* rpc.priceIncreaseLetters({ id: saved.id });
    const lettered = JSON.stringify(letter!.items);
    expect(lettered).toContain(raised.specNo);
    expect(lettered).not.toContain(item.specNo);
    expect(lettered).not.toContain(onGrade.specNo);

    yield* applyIncrease(saved);
    const first = (specVersionId: number) =>
      sql<{ price: number }>`
        SELECT price_each::float8 AS price FROM spec_qty_breaks
        WHERE spec_version_id = ${specVersionId} ORDER BY seq LIMIT 1
      `.pipe(Effect.map((rows) => rows[0]!.price));
    expect(yield* first(raised.specVersionId)).toBe(2.2);
    expect(yield* first(item.specVersionId)).toBe(2);
    expect(yield* first(onGrade.specVersionId)).toBe(2);
    const list = (id: number) =>
      sql<{ price: number }>`
        SELECT price_each::float8 AS price FROM customer_price_bands
        WHERE customer_price_id = ${id}
      `.pipe(Effect.map((rows) => rows[0]!.price));
    expect(yield* Effect.all([list(itemList), list(sheetList), list(otherList)])).toEqual([
      10, 10, 11,
    ]);
  });
});
