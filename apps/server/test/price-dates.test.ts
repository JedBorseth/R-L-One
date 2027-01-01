import { expect, layer } from "@effect/vitest";
import {
  businessDate,
  type IsoDate,
  type PriceBookBody,
  RlOneRpcs,
  type UpsertPriceBookInput,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { RpcHandlers } from "../src/handlers.ts";
import { DuePrices } from "../src/quoting/DuePrices.ts";
import {
  asRoles,
  fixtures,
  freeEct,
  inSnapshot,
  rolledBack,
  testLayer,
  testUser,
  zz,
} from "./support.ts";

/**
 * Prices with a date to come (docs/quoting.md): books, supplier increases and supplier price
 * changes wait for their day, and what a change does to margins. Rolled back, since putting in
 * what is due touches every book waiting on this database. What compares a cost before and after
 * a change is `inSnapshot`: another test file saves the company's box rates for a moment
 * (`withQuoting`), and a quote between the two would cost something else.
 */

const rpc = RpcTest.makeClient(RlOneRpcs);

/** `days` from today, business time. */
const inDays = (days: number) => {
  const d = new Date(`${businessDate()}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10) as IsoDate;
};

/** A made-up one-tier book at `price` per MSF for one grade. */
const body = (price: number, ect = 9996): PriceBookBody => ({
  notes: "ZZ test list",
  tiers: [{ key: "t1", label: "Any", minMsf: 0 }],
  grades: [
    {
      id: "g1",
      key: `ECT${ect}`,
      label: `ZZ ${ect}`,
      wall: "SW",
      flutes: ["C"],
      liner: "kraft",
      top: "35",
      mediums: 1,
      prices: [price],
    },
  ],
  adders: [],
  surcharges: [],
  sizeAdders: [],
  setup: [],
});

const book = (code: string, over: Partial<UpsertPriceBookInput> = {}): UpsertPriceBookInput => ({
  code,
  name: `ZZ Board ${code}`,
  currency: "CAD",
  effectiveDate: "2026-01-01" as IsoDate,
  body: body(100),
  ...over,
});

const bookNow = (code: string) =>
  Effect.gen(function* () {
    const books = yield* (yield* rpc).listPriceBooks({ includeInactive: true });
    const found = books.find((b) => b.code === code)!;
    return {
      price: found.body.grades[0]!.prices[0],
      active: found.active,
      on: found.effectiveDate,
    };
  });

layer(testLayer(Layer.merge(RpcHandlers, DuePrices.live)), { timeout: 30_000 })(
  "prices with a date to come",
  (it) => {
    it.effect("keeps a book's new list waiting until its day, then puts it in once", () =>
      Effect.gen(function* () {
        const client = yield* rpc;
        const due = yield* DuePrices;
        const code = zz("PB");
        yield* client.upsertPriceBook(book(code));
        const [first, second] = [inDays(30), inDays(60)];
        const answer = yield* client.upsertPriceBook(
          book(code, { body: body(120), effectiveDate: first, reason: "ZZ letter" }),
        );
        // The book is as it was, with nothing in its history.
        expect(answer.body.grades[0]!.prices).toEqual([100]);
        expect(yield* bookNow(code)).toEqual({ price: 100, active: true, on: "2026-01-01" });
        expect(yield* client.listPriceBookHistory({ code })).toEqual([]);
        const [waiting] = yield* client.listScheduledPriceBooks({ code });
        expect(waiting).toMatchObject({
          bookCode: code,
          effectiveDate: first,
          reason: "ZZ letter",
          createdBy: testUser.id,
        });

        // One list a day: another for the same day is refused, but the waiting one can change.
        const clash = yield* client
          .upsertPriceBook(book(code, { body: body(130), effectiveDate: first }))
          .pipe(Effect.flip);
        expect(clash._tag).toBe("InvalidState");
        const edit = {
          ...book(code, { body: body(125), effectiveDate: first }),
          scheduledId: waiting!.id,
          seenUpdatedAt: waiting!.updatedAt,
        };
        yield* client.upsertPriceBook(edit);
        yield* client.upsertPriceBook(book(code, { body: body(140), effectiveDate: second }));
        const both = yield* client.listScheduledPriceBooks({ code });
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
        const history = yield* client.listPriceBookHistory({ code });
        expect(history.map((h) => h.body.grades[0]!.prices[0])).toEqual([100]);

        // An edit of prices that have since gone in is refused.
        const late = yield* client.upsertPriceBook(edit).pipe(Effect.flip);
        expect(late._tag).toBe("InvalidState");

        const [left] = yield* client.listScheduledPriceBooks({ code });
        yield* client.cancelScheduledPriceBook({ id: left!.id });
        const gone = yield* client.cancelScheduledPriceBook({ id: left!.id }).pipe(Effect.flip);
        expect(gone._tag).toBe("NotFound");
        yield* due.apply(second);
        expect((yield* bookNow(code)).price).toBe(125);
      }).pipe(rolledBack),
    );

    it.effect("leaves a new book switched off until its first list starts", () =>
      Effect.gen(function* () {
        const client = yield* rpc;
        const code = zz("PB");
        const starts = inDays(10);
        const made = yield* client.upsertPriceBook(book(code, { effectiveDate: starts }));
        expect(made).toMatchObject({ active: false, startsOn: starts });
        // Its prices change in place: there is nothing in force to keep.
        yield* client.upsertPriceBook(book(code, { effectiveDate: starts, body: body(105) }));
        expect(yield* client.listScheduledPriceBooks({ code })).toEqual([]);
        yield* (yield* DuePrices).apply(starts);
        expect(yield* bookNow(code)).toEqual({ price: 105, active: true, on: starts });
      }).pipe(rolledBack),
    );

    it.effect(
      "puts in prices whose day has come when quoting reads them, if the run was missed",
      () =>
        Effect.gen(function* () {
          const client = yield* rpc;
          const sql = yield* SqlClient.SqlClient;
          const code = zz("PB");
          yield* client.upsertPriceBook(book(code));
          yield* client.upsertPriceBook(book(code, { body: body(120), effectiveDate: inDays(5) }));
          yield* sql`
          UPDATE board_price_book_scheduled SET effective_date = ${businessDate()}
          WHERE book_code = ${code}
        `;
          const setup = yield* client.getQuotingSetup();
          expect(setup.books.find((b) => b.code === code)!.body.grades[0]!.prices).toEqual([120]);
        }).pipe(rolledBack),
    );

    it.effect("approves a supplier increase ahead and raises the book on its day", () =>
      Effect.gen(function* () {
        const client = yield* rpc;
        const due = yield* DuePrices;
        const code = zz("PB");
        yield* client.upsertPriceBook(book(code));
        const starts = inDays(20);
        const { id } = yield* client.savePriceIncrease({
          kind: "supplier",
          name: "ZZ mill 5%",
          effectiveDate: starts,
          defaultPct: 5,
          bookCode: code,
        });
        expect(yield* client.applyPriceIncrease({ id })).toMatchObject({
          status: "applied",
          bookPending: true,
        });
        expect((yield* bookNow(code)).price).toBe(100);
        // Undone while it waits, there is nothing to put back.
        expect(yield* client.undoPriceIncrease({ id })).toMatchObject({
          status: "draft",
          bookPending: false,
        });
        yield* due.apply(starts);
        expect((yield* bookNow(code)).price).toBe(100);

        // A new list that starts first is what the increase raises.
        yield* client.applyPriceIncrease({ id });
        yield* client.upsertPriceBook(book(code, { body: body(200), effectiveDate: inDays(10) }));
        yield* due.apply(starts);
        yield* due.apply(starts);
        expect(yield* bookNow(code)).toEqual({ price: 210, active: true, on: starts });
        yield* client.undoPriceIncrease({ id });
        expect((yield* bookNow(code)).price).toBe(200);
      }).pipe(rolledBack),
    );

    it.effect("dates a supplier price change, and works it out from the prices of the day", () =>
      Effect.gen(function* () {
        const client = yield* rpc;
        const due = yield* DuePrices;
        const sql = yield* SqlClient.SqlClient;
        const supplierCode = yield* fixtures.supplier();
        const { materialId } = yield* fixtures.boardPart();
        const priced = (pricePerMsf: number) =>
          client.upsertSupplierMaterial({
            supplierCode,
            materialId,
            bands: [{ fromFt2: 0, toFt2: 99999, pricePerMsf }],
          });
        const now = client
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
        const set = yield* client.applySupplierPriceChange(change);
        expect(set).toMatchObject({ appliedAt: null, effectiveDate: inDays(15), materials: 0 });
        expect(yield* now).toEqual([100]);
        yield* priced(200);
        yield* due.apply(inDays(14));
        expect(yield* now).toEqual([200]);
        yield* due.apply(inDays(15));
        yield* due.apply(inDays(15));
        expect(yield* now).toEqual([220]);
        const applied = yield* client.cancelSupplierPriceChange({ id: set.id }).pipe(Effect.flip);
        expect(applied._tag).toBe("InvalidState");

        // One dropped before its day never goes in; one with nothing to change says so and waits.
        const dropped = yield* client.applySupplierPriceChange(change);
        yield* client.cancelSupplierPriceChange({ id: dropped.id });
        const stuck = yield* client.applySupplierPriceChange(change);
        yield* sql`DELETE FROM supplier_material_price_bands WHERE supplier_material_id IN (
          SELECT id FROM supplier_materials WHERE supplier_code = ${supplierCode})`;
        yield* due.apply(inDays(15));
        const listed = yield* client.listSupplierPriceChanges({ supplierCode });
        expect(listed.map((c) => c.id)).toEqual([stuck.id, set.id]);
        expect(listed[0]).toMatchObject({ appliedAt: null });
        expect(listed[0]!.problem).not.toBe("");
      }).pipe(rolledBack),
    );

    it.effect("lists the items and open quotes a price change leaves under the target margin", () =>
      Effect.gen(function* () {
        const client = yield* rpc;
        const ect = yield* freeEct;
        const code = zz("PB");
        // A name of its own: its quotes take letters from it, and the snapshot can't see the ones
        // another file's "Test Customer" takes meanwhile, so both would save the same.
        const customerCode = yield* fixtures.customer(zz("C"), { name: "Umber Yarrow Kites" });
        yield* client.upsertPriceBook(book(code, { body: body(100, ect) }));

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
          const made = yield* client.createQuote({ quoteType: "slotted", customerCode });
          const saved = yield* client.saveQuote({
            quoteNo: made.quoteNo,
            inputs: onBoard(made.inputs),
          });
          return saved;
        });
        const open = yield* quote;
        const cost = open.breaks[0]!.unitCost!;
        expect(cost).toBeGreaterThan(0);
        const sql = yield* SqlClient.SqlClient;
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
        yield* sql`UPDATE quotes SET status = 'lost' WHERE quote_no = ${lost.quoteNo}`;

        const spec = yield* fixtures.spec(customerCode, { status: "pending" });
        const seeded = yield* client.getSpecCosting({ specNo: spec.specNo });
        yield* client.costSpec({
          specNo: spec.specNo,
          quoteType: "slotted",
          inputs: onBoard(seeded.inputs),
        });
        const [itemCost] = yield* sql<{ each: number }>`
          SELECT total_cost_per_1000::float8 / 1000 AS each FROM spec_qty_breaks
          WHERE spec_version_id = ${spec.specVersionId} AND quantity = 1000
        `;
        yield* sql`
          UPDATE spec_qty_breaks SET price_each = ${itemCost!.each * 1.25}
          WHERE spec_version_id = ${spec.specVersionId}
        `;

        const mine = (keys: ReadonlyArray<{ key: string }>) => keys.map((r) => r.key).sort();
        const never = yield* client.priceBookImpact({ code, targetMarginPct: 18 });
        expect(never).toMatchObject({ effectiveDate: null, rows: [] });

        const starts = inDays(30);
        yield* client.upsertPriceBook(book(code, { body: body(150, ect), effectiveDate: starts }));
        const [waiting] = yield* client.listScheduledPriceBooks({ code });
        const ahead = { code, scheduledId: waiting!.id, targetMarginPct: 18 };
        const impact = yield* client.priceBookImpact(ahead);
        expect(impact.effectiveDate).toBe(starts);
        expect(mine(impact.rows)).toEqual([String(open.quoteNo), spec.specNo].sort());
        const row = impact.rows.find((r) => r.kind === "quote")!;
        expect(row).toMatchObject({ customerCode, quantity: 1000 });
        expect(row.oldMarginPct).toBeCloseTo(20, 0);
        expect(row.newCostEach).toBeGreaterThan(row.oldCostEach);
        expect(row.newMarginPct).toBeLessThan(18);
        // With no target every margin that falls is listed.
        const all = yield* client.priceBookImpact({ ...ahead, targetMarginPct: null });
        expect(mine(all.rows)).toEqual(
          [String(open.quoteNo), String(rich.quoteNo), spec.specNo].sort(),
        );

        // Once they are in, the change just made is what is compared.
        yield* (yield* DuePrices).apply(starts);
        const after = yield* client.priceBookImpact({ code, targetMarginPct: 18 });
        expect(after.rows.map((r) => [r.key, r.newMarginPct])).toEqual(
          impact.rows.map((r) => [r.key, r.newMarginPct]),
        );
        // It shows what things cost and sell at.
        const refused = yield* client
          .priceBookImpact({ code })
          .pipe(asRoles(["shopfloor"]), Effect.flip);
        expect(refused._tag).toBe("Forbidden");
      }).pipe(inSnapshot),
    );
  },
);

layer(testLayer(RpcHandlers), { timeout: 30_000 })("customer increases with exclusions", (it) => {
  it.effect("leaves the items and board grades on the list at their price", () =>
    Effect.gen(function* () {
      const client = yield* rpc;
      const sql = yield* SqlClient.SqlClient;
      const customerCode = yield* fixtures.customer();
      const raised = yield* fixtures.spec(customerCode);
      const item = yield* fixtures.spec(customerCode);
      const onGrade = yield* fixtures.spec(customerCode);
      const grade = zz("G");
      const board = yield* fixtures.boardPart(grade);
      yield* sql`
        UPDATE spec_versions SET stock_board_part_id = ${board.partId}
        WHERE id = ${onGrade.specVersionId}
      `;
      /** Price lists: the left-out item's, and one for sheets of the left-out grade. */
      const priceList = (partId: number) =>
        Effect.gen(function* () {
          const [row] = yield* sql<{ id: number }>`
            INSERT INTO customer_prices (customer_code, part_id) VALUES (${customerCode}, ${partId})
            RETURNING id
          `;
          yield* sql`
            INSERT INTO customer_price_bands (customer_price_id, from_qty, price_each)
            VALUES (${row!.id}, 0, 10)
          `;
          return row!.id;
        });
      const itemList = yield* priceList(
        yield* fixtures.finishedPart(item.specVersionId, customerCode),
      );
      const sheetList = yield* priceList(board.partId);
      const otherList = yield* priceList((yield* fixtures.boardPart()).partId);

      const draft = {
        kind: "customer" as const,
        name: "ZZ general",
        effectiveDate: "2020-01-01" as IsoDate,
        defaultPct: 10,
        customers: [{ customerCode, pct: 10, reason: "" }],
      };
      const unknown = yield* Effect.all([
        client.savePriceIncrease({ ...draft, excludeItems: ["ZZNOITEM"] }).pipe(Effect.flip),
        client.savePriceIncrease({ ...draft, excludeGrades: ["ZZNOGRADE"] }).pipe(Effect.flip),
      ]);
      expect(unknown).toMatchObject([
        { _tag: "UnknownReference", field: "excludeItems", value: "ZZNOITEM" },
        { _tag: "UnknownReference", field: "excludeGrades", value: "ZZNOGRADE" },
      ]);

      const saved = yield* client.savePriceIncrease({
        ...draft,
        excludeItems: [item.specNo.toLowerCase(), item.specNo],
        excludeGrades: [grade],
      });
      expect(saved).toMatchObject({ excludeItems: [item.specNo], excludeGrades: [grade] });
      expect((yield* client.priceIncreaseImpact({ id: saved.id })).rows[0]!.specCount).toBe(1);
      const [letter] = yield* client.priceIncreaseLetters({ id: saved.id });
      const lettered = JSON.stringify(letter!.items);
      expect(lettered).toContain(raised.specNo);
      expect(lettered).not.toContain(item.specNo);
      expect(lettered).not.toContain(onGrade.specNo);

      yield* client.applyPriceIncrease({ id: saved.id });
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
    }),
  );
});
