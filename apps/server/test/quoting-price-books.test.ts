import { expect } from "@effect/vitest";
import {
  type AddBoardInput,
  type PriceBookBody,
  QuoteRpcs,
  type UpsertPriceBookInput,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { type QuoteHandlerFns, todo } from "../src/quoting/handler-types.ts";
import { PriceBooksLive, priceBooksHandlers } from "../src/quoting/price-books-handlers.ts";
import { bookOf, forbidden } from "./quoting-records.ts";
import {
  asRoles,
  day,
  fixtures,
  freeEct,
  layer,
  refusedAs,
  rpc,
  sql,
  testLayer,
  testUser,
  update,
  ZZ_GRADE,
  zz,
} from "./support.ts";

/** The price-book RPCs on their own; the other quoting RPCs are placeholders here. */
const PriceBookHandlers = QuoteRpcs.toLayer(
  Effect.gen(function* () {
    const placeholders = Object.fromEntries(
      [...QuoteRpcs.requests.keys()].map((tag) => [tag, todo(tag)]),
    ) as unknown as QuoteHandlerFns;
    return { ...placeholders, ...(yield* priceBooksHandlers) };
  }),
).pipe(Layer.provide(PriceBooksLive));

/** A made-up two-tier book with invented round prices. */
const body = (base = 100) =>
  bookOf(ZZ_GRADE, [base, base - 10], {
    adders: [{ id: "a1", label: "ZZ white", on: "white", perMSF: 10 }],
    setup: [{ label: "ZZ setup", amount: 50, tiers: ["t1"] }],
  });

const book = (code: string, over: Partial<UpsertPriceBookInput> = {}): UpsertPriceBookInput => ({
  code,
  name: `ZZ Board ${code}`,
  currency: "CAD",
  effectiveDate: day("2026-11-01"),
  body: body(),
  ...over,
});

/** Saves a `book` under this code. */
const saveBook = (code: string, over: Partial<UpsertPriceBookInput> = {}) =>
  rpc.upsertPriceBook(book(code, over));

const invalid = refusedAs("ValidationFailed");

layer(testLayer(PriceBookHandlers))("price book RPCs", (it) => {
  const test = it.rolledBack;

  it("creates, lists and updates a book, keeping the previous version", function* () {
    const code = zz("PB");
    const supplierCode = yield* fixtures.supplier();
    const created = yield* saveBook(code, { supplierCode });
    expect(created).toMatchObject({
      code,
      supplierCode,
      currency: "CAD",
      effectiveDate: "2026-11-01",
      active: true,
      updatedBy: testUser.id,
    });
    expect(created.body.grades[0]?.prices).toEqual([100, 90]);
    // Saving the same book again keeps no history.
    yield* saveBook(code, { reason: "ZZ no change" });
    expect(yield* rpc.listPriceBookHistory({ code })).toEqual([]);

    const updated = yield* rpc.upsertPriceBook({
      code,
      name: created.name,
      body: body(120),
      effectiveDate: day("2026-12-01"),
      reason: "ZZ supplier increase",
    });
    // Fields left out keep their value.
    expect(updated).toMatchObject({ supplierCode, currency: "CAD", effectiveDate: "2026-12-01" });
    expect(updated.body.grades[0]?.prices).toEqual([120, 110]);

    const history = yield* rpc.listPriceBookHistory({ code });
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({
      bookCode: code,
      effectiveDate: "2026-11-01",
      reason: "ZZ supplier increase",
      createdBy: testUser.id,
    });
    expect(history[0]?.body.grades[0]?.prices).toEqual([100, 90]);

    const listed = yield* rpc.listPriceBooks({});
    expect(listed.map((b) => b.code)).toContain(code);
  });

  it("refuses a flute nobody knows, and keeps one the book already had", function* () {
    const code = zz("PB");
    const withFlutes = (...flutes: ReadonlyArray<string>): PriceBookBody => ({
      ...body(),
      grades: body().grades.map((g) => ({ ...g, flutes: [...flutes] })),
    });
    yield* saveBook(code, { body: withFlutes("C", "CC9") }).pipe(
      refusedAs("ValidationFailed", "CC9 is not a flute in Setup"),
    );
    yield* saveBook(code);
    const old = JSON.stringify(withFlutes("C", "CC9"));
    yield* update("board_price_books", { code }, { body: old });
    const saved = yield* saveBook(code, { body: withFlutes("CC9", "B") });
    expect(saved.body.grades[0]?.flutes).toEqual(["CC9", "B"]);
  });

  it("refuses an edit started before someone else saved the book", function* () {
    const code = zz("PB");
    const opened = yield* saveBook(code);
    const seen = { seenUpdatedAt: opened.updatedAt };
    const theirs = yield* saveBook(code, { body: body(222), ...seen });
    yield* saveBook(code, { body: body(111), ...seen }).pipe(
      refusedAs("InvalidState", { key: code }),
    );
    // The same save again (its answer was lost) is not somebody else's.
    yield* saveBook(code, { body: body(222), ...seen });
    yield* saveBook(code, { body: body(111), seenUpdatedAt: theirs.updatedAt });
    const saved = (yield* rpc.listPriceBooks({})).find((b) => b.code === code);
    expect(saved?.body.grades[0]?.prices).toEqual([111, 101]);
    expect(yield* rpc.listPriceBookHistory({ code })).toHaveLength(2);
  });

  it("deactivates a book: hidden unless inactive books are asked for", function* () {
    const code = zz("PB");
    yield* saveBook(code);
    yield* saveBook(code, { active: false, reason: "Deactivated" });
    const active = yield* rpc.listPriceBooks({});
    expect(active.map((b) => b.code)).not.toContain(code);
    const all = yield* rpc.listPriceBooks({ includeInactive: true });
    expect(all.find((b) => b.code === code)?.active).toBe(false);
  });

  it("restores a version, keeping the current one in the history", function* () {
    const code = zz("PB");
    yield* saveBook(code);
    yield* saveBook(code, { body: body(150), reason: "ZZ mistake" });
    const [mistake] = yield* rpc.listPriceBookHistory({ code });
    const restored = yield* rpc.restorePriceBook({ code, versionId: mistake!.id });
    expect(restored.body.grades[0]?.prices).toEqual([100, 90]);
    const history = yield* rpc.listPriceBookHistory({ code });
    expect(history.map((v) => v.reason)).toEqual([
      `Before restoring version #${mistake!.id}`,
      "ZZ mistake",
    ]);
    expect(history[0]?.body.grades[0]?.prices).toEqual([150, 140]);

    yield* rpc
      .restorePriceBook({ code: zz("PB"), versionId: mistake!.id })
      .pipe(refusedAs("NotFound", { entity: "PriceBook" }));
    yield* rpc
      .restorePriceBook({ code, versionId: 2_000_000_000 })
      .pipe(refusedAs("NotFound", { entity: "PriceBookVersion" }));
    yield* rpc.listPriceBookHistory({ code: zz("PB") }).pipe(refusedAs("NotFound"));
  });

  it("rejects broken books and unknown suppliers", function* () {
    const code = zz("PB");
    const b = body();
    const [tier, above] = b.tiers;
    const [grade] = b.grades;
    const refused = (over: Partial<PriceBookBody>, saying = "") =>
      saveBook(code, { body: { ...b, ...over } }).pipe(refusedAs("ValidationFailed", saying));

    yield* refused({ tiers: [tier!, { ...above!, key: "t1" }] }, "t1");
    // A grade with fewer prices than there are tiers.
    yield* refused({ grades: [{ ...grade!, prices: [100] }] });
    yield* refused({ grades: [grade!, { ...grade!, label: "copy" }] });
    yield* refused({ adders: [b.adders[0]!, b.adders[0]!] });
    yield* refused({ setup: [{ label: "x", amount: 1, tiers: ["nope"] }] });
    yield* saveBook(code, { name: "   " }).pipe(invalid);

    yield* saveBook(code, { supplierCode: "ZZNONE" }).pipe(
      refusedAs("UnknownReference", { field: "supplierCode", value: "ZZNONE" }),
    );
    // Nothing was written.
    const all = yield* rpc.listPriceBooks({ includeInactive: true });
    expect(all.map((x) => x.code)).not.toContain(code);
  });

  it("shows price books only with costs.view and changes them only with setup.edit", function* () {
    const code = zz("PB");
    yield* saveBook(code);
    yield* rpc.listPriceBooks({}).pipe(forbidden("sales", "costs.view"));
    const seen = yield* rpc.listPriceBooks({}).pipe(asRoles(["estimating"]));
    expect(seen.map((b) => b.code)).toContain(code);
    // Quoting keeps the price books; a buyer sees them and changes nothing.
    yield* saveBook(code, { body: body(110) }).pipe(asRoles(["estimating"]));
    yield* saveBook(code, { body: body(120) }).pipe(forbidden("purchasing", "rates.edit"));
  });

  // "Also add it to the board list for everyone" (docs/quoting.md). Rolled back: a board and
  // its price are seen by every quote on this shared database.

  /** What the board list has for a supplier: its books' grade rows, and its grades' prices. */
  const listed = (supplierCode: string) =>
    Effect.gen(function* () {
      const books = yield* sql<{
        code: string;
        name: string;
        currency: string;
        body: PriceBookBody;
      }>`SELECT code, name, currency, body FROM board_price_books WHERE supplier_code = ${supplierCode} ORDER BY code`;
      const prices = yield* sql<{
        materialId: number;
        grade: string;
        fluteCode: string | null;
        boardType: string;
        ect: number;
        currency: string;
        bands: ReadonlyArray<{ from: number; to: number; price: number }>;
      }>`
        SELECT m.id AS "materialId", m.grade, m.flute_code AS "fluteCode",
               m.board_type AS "boardType", m.ect, sm.currency_code AS currency,
               (SELECT json_agg(json_build_object('from', b.from_ft2::float8,
                         'to', b.to_ft2::float8, 'price', b.price_per_msf::float8))
                FROM supplier_material_price_bands b WHERE b.supplier_material_id = sm.id) AS bands
        FROM supplier_materials sm JOIN materials m ON m.id = sm.material_id
        WHERE sm.supplier_code = ${supplierCode} ORDER BY m.id`;
      return { books, prices };
    });

  const boardOf = (supplierCode: string, ect: number, over: Partial<AddBoardInput> = {}) =>
    ({
      ect,
      wall: "DW",
      flute: "BC",
      liner: "kraft",
      supplierCode: supplierCode as AddBoardInput["supplierCode"],
      perMSF: 238,
      ...over,
    }) satisfies AddBoardInput;

  test("adds a board for a supplier with no list: its grade, its price and a new book", function* () {
    const supplier = yield* fixtures.supplier();
    const ect = yield* freeEct;
    const added = yield* rpc.addBoard(boardOf(supplier, ect, { goodUntil: day("2027-01-16") }));
    expect(added).toMatchObject({
      bookCode: supplier,
      grade: `ECT${ect}`,
      materialGrade: `ECT ${ect} BC`,
    });
    const now = yield* listed(supplier);
    expect(now.books).toHaveLength(1);
    expect(now.books[0]).toMatchObject({ name: "Test Supplier", currency: "CAD" });
    expect(now.books[0]?.body.grades).toMatchObject([
      {
        key: `ECT${ect}`,
        wall: "DW",
        flutes: ["BC"],
        liner: "kraft",
        prices: [238],
        quoted: true,
        goodUntil: "2027-01-16",
      },
    ]);
    expect(now.prices).toMatchObject([
      {
        materialId: added.materialId,
        grade: `ECT ${ect} BC`,
        boardType: "double",
        ect,
        currency: "CAD",
        bands: [{ from: 0, to: 9_999_999, price: 238 }],
      },
    ]);
  });

  test("never adds the same board twice, and uses the records that exist", function* () {
    const supplier = yield* fixtures.supplier();
    const ect = yield* freeEct;
    const first = yield* rpc.addBoard(boardOf(supplier, ect));
    const before = yield* listed(supplier);
    yield* rpc
      .addBoard(boardOf(supplier, ect, { flute: "bc", perMSF: 99 }))
      .pipe(refusedAs("AlreadyExists"));
    expect(yield* listed(supplier)).toEqual(before);
    // Converting a quote asks only for what is missing: nothing is, so nothing changes.
    expect(yield* rpc.addBoard(boardOf(supplier, ect, { onlyMissing: true, perMSF: 99 }))).toEqual(
      first,
    );
    expect(yield* listed(supplier)).toEqual(before);

    // Another supplier's price for it: the same grade, in that supplier's own book.
    const other = yield* fixtures.supplier();
    const code = zz("PB");
    yield* saveBook(code, { supplierCode: other });
    const second = yield* rpc.addBoard(boardOf(other, ect, { perMSF: 250 }));
    expect(second).toMatchObject({ bookCode: code, materialId: first.materialId });
    const theirs = yield* listed(other);
    // One price for each of the book's two tiers, beside the grade it had.
    expect(theirs.books).toHaveLength(1);
    expect(theirs.books[0]?.body.grades.map((g) => [g.key, g.prices])).toEqual([
      [ZZ_GRADE, [100, 90]],
      [`ECT${ect}`, [250, 250]],
    ]);
    const history = yield* rpc.listPriceBookHistory({ code });
    expect(history[0]?.reason).toBe(`ECT ${ect} BC added from a quote`);
  });

  test("gives a grade the board's linerboard combination, and never overwrites one", function* () {
    const ect = yield* freeEct;
    const combination = (outside: number) => ({
      wall: "double" as const,
      plies: [
        { weightLbs: outside, paper: "kraft" as const, flute: null },
        { weightLbs: 23, paper: null, flute: "B" },
        { weightLbs: 35, paper: null, flute: null },
        { weightLbs: 23, paper: null, flute: "C" },
        { weightLbs: 56, paper: "kraft" as const, flute: null },
      ],
      note: "",
    });
    const makeUp = (materialId: number) =>
      sql<{ outside: number | null }>`
            SELECT (board_combination->'plies'->0->>'weightLbs')::int AS outside
            FROM materials WHERE id = ${materialId}`.pipe(
        Effect.map((rows) => rows[0]?.outside ?? null),
      );
    // A board without a make-up adds a grade without one; the next board with one gives it.
    const first = yield* rpc.addBoard(boardOf(yield* fixtures.supplier(), ect));
    expect(yield* makeUp(first.materialId)).toBeNull();
    const second = yield* rpc.addBoard(
      boardOf(yield* fixtures.supplier(), ect, { combination: combination(56) }),
    );
    expect(second.materialId).toBe(first.materialId);
    expect(yield* makeUp(first.materialId)).toBe(56);
    // A third, with another make-up, leaves the grade's as it is.
    yield* rpc.addBoard(boardOf(yield* fixtures.supplier(), ect, { combination: combination(69) }));
    expect(yield* makeUp(first.materialId)).toBe(56);
  });

  test("adds nothing at all when any part of it is refused", function* () {
    const supplier = yield* fixtures.supplier();
    const ect = yield* freeEct;
    const added = yield* rpc.addBoard(boardOf(supplier, ect));
    yield* sql`UPDATE supplier_materials SET active = false WHERE id = ${added.supplierMaterialId}`;
    yield* sql`DELETE FROM board_price_books WHERE supplier_code = ${supplier}`;
    // The book would be written first; the inactive price then refuses the whole of it.
    yield* rpc.addBoard(boardOf(supplier, ect)).pipe(invalid);
    expect((yield* listed(supplier)).books).toEqual([]);

    const usd = yield* fixtures.supplier();
    yield* saveBook(zz("PB"), { supplierCode: usd, currency: "USD" });
    // Its price would be in the wrong currency.
    yield* rpc.addBoard(boardOf(usd, ect)).pipe(invalid);
    expect((yield* listed(usd)).prices).toEqual([]);

    for (const bad of [{ flute: "C" }, { flute: "ZZ" }, { wall: "SW" as const }])
      yield* rpc.addBoard(boardOf(supplier, ect, bad)).pipe(invalid);
    yield* rpc.addBoard(boardOf(zz("NO"), ect)).pipe(refusedAs("UnknownReference"));
  });

  it("only staff who may change the board list can add to it", function* () {
    const supplier = yield* fixtures.supplier();
    for (const role of ["sales", "purchasing", "readonly"] as const) {
      yield* rpc.addBoard(boardOf(supplier, 93)).pipe(asRoles([role]), refusedAs("Forbidden"));
    }
    expect(yield* listed(supplier)).toEqual({ books: [], prices: [] });
  });
});
