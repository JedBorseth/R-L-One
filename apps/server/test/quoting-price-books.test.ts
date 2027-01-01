import { expect, layer } from "@effect/vitest";
import {
  type AddBoardInput,
  type IsoDate,
  type PriceBookBody,
  QuoteRpcs,
  type UpsertPriceBookInput,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { type QuoteHandlerFns, todo } from "../src/quoting/handler-types.ts";
import { PriceBooksLive, priceBooksHandlers } from "../src/quoting/price-books-handlers.ts";
import {
  asRoles,
  fixtures,
  freeEct,
  rolledBack,
  testLayer,
  testUser,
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

const client = RpcTest.makeClient(QuoteRpcs);
const day = (s: string) => s as IsoDate;

/** A made-up two-tier book with invented round prices. */
const body = (base = 100): PriceBookBody => ({
  notes: "ZZ test list",
  tiers: [
    { key: "t1", label: "0–10 MSF", minMsf: 0 },
    { key: "t2", label: "10+ MSF", minMsf: 10 },
  ],
  grades: [
    {
      id: "g1",
      key: ZZ_GRADE,
      label: "ZZ 32",
      wall: "SW",
      flutes: ["C"],
      liner: "kraft",
      top: "35",
      mediums: 1,
      prices: [base, base - 10],
    },
  ],
  adders: [{ id: "a1", label: "ZZ white", on: "white", perMSF: 10 }],
  surcharges: [],
  sizeAdders: [],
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

layer(testLayer(PriceBookHandlers))("price book RPCs", (it) => {
  it.effect("creates, lists and updates a book, keeping the previous version", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const code = zz("PB");
      const supplierCode = yield* fixtures.supplier();
      const created = yield* rpc.upsertPriceBook(book(code, { supplierCode }));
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
      yield* rpc.upsertPriceBook({ ...book(code), reason: "ZZ no change" });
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
    }),
  );

  it.effect("refuses a flute nobody knows, and keeps one the book already had", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const rpc = yield* client;
      const code = zz("PB");
      const withFlutes = (...flutes: ReadonlyArray<string>): PriceBookBody => ({
        ...body(),
        grades: body().grades.map((g) => ({ ...g, flutes: [...flutes] })),
      });
      const refused = yield* rpc
        .upsertPriceBook(book(code, { body: withFlutes("C", "CC9") }))
        .pipe(Effect.flip);
      expect(refused).toMatchObject({
        _tag: "ValidationFailed",
        message: expect.stringContaining("CC9 is not a flute in Setup"),
      });
      yield* rpc.upsertPriceBook(book(code));
      yield* sql`
        UPDATE board_price_books SET body = ${JSON.stringify(withFlutes("C", "CC9"))}::jsonb
        WHERE code = ${code}
      `.pipe(Effect.orDie);
      const saved = yield* rpc.upsertPriceBook(book(code, { body: withFlutes("CC9", "B") }));
      expect(saved.body.grades[0]?.flutes).toEqual(["CC9", "B"]);
    }),
  );

  it.effect("refuses an edit started before someone else saved the book", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const code = zz("PB");
      const opened = yield* rpc.upsertPriceBook(book(code));
      const theirs = yield* rpc.upsertPriceBook({
        ...book(code, { body: body(222) }),
        seenUpdatedAt: opened.updatedAt,
      });
      const mine = { ...book(code, { body: body(111) }), seenUpdatedAt: opened.updatedAt };
      expect(yield* Effect.flip(rpc.upsertPriceBook(mine))).toMatchObject({
        _tag: "InvalidState",
        key: code,
      });
      // The same save again (its answer was lost) is not somebody else's.
      yield* rpc.upsertPriceBook({
        ...book(code, { body: body(222) }),
        seenUpdatedAt: opened.updatedAt,
      });
      yield* rpc.upsertPriceBook({ ...mine, seenUpdatedAt: theirs.updatedAt });
      const saved = (yield* rpc.listPriceBooks({})).find((b) => b.code === code);
      expect(saved?.body.grades[0]?.prices).toEqual([111, 101]);
      expect(yield* rpc.listPriceBookHistory({ code })).toHaveLength(2);
    }),
  );

  it.effect("deactivates a book: hidden unless inactive books are asked for", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const code = zz("PB");
      yield* rpc.upsertPriceBook(book(code));
      yield* rpc.upsertPriceBook({ ...book(code), active: false, reason: "Deactivated" });
      const active = yield* rpc.listPriceBooks({});
      expect(active.map((b) => b.code)).not.toContain(code);
      const all = yield* rpc.listPriceBooks({ includeInactive: true });
      expect(all.find((b) => b.code === code)?.active).toBe(false);
    }),
  );

  it.effect("restores a version, keeping the current one in the history", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const code = zz("PB");
      yield* rpc.upsertPriceBook(book(code));
      yield* rpc.upsertPriceBook({ ...book(code), body: body(150), reason: "ZZ mistake" });
      const [mistake] = yield* rpc.listPriceBookHistory({ code });
      const restored = yield* rpc.restorePriceBook({ code, versionId: mistake!.id });
      expect(restored.body.grades[0]?.prices).toEqual([100, 90]);
      const history = yield* rpc.listPriceBookHistory({ code });
      expect(history.map((v) => v.reason)).toEqual([
        `Before restoring version #${mistake!.id}`,
        "ZZ mistake",
      ]);
      expect(history[0]?.body.grades[0]?.prices).toEqual([150, 140]);

      const wrongBook = yield* rpc
        .restorePriceBook({ code: zz("PB"), versionId: mistake!.id })
        .pipe(Effect.flip);
      expect(wrongBook).toMatchObject({ _tag: "NotFound", entity: "PriceBook" });
      const missing = yield* rpc
        .restorePriceBook({ code, versionId: 2_000_000_000 })
        .pipe(Effect.flip);
      expect(missing).toMatchObject({ _tag: "NotFound", entity: "PriceBookVersion" });
      const noBook = yield* rpc.listPriceBookHistory({ code: zz("PB") }).pipe(Effect.flip);
      expect(noBook._tag).toBe("NotFound");
    }),
  );

  it.effect("rejects broken books and unknown suppliers", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const code = zz("PB");
      const b = body();
      const fail = (over: Partial<PriceBookBody>) =>
        rpc.upsertPriceBook(book(code, { body: { ...b, ...over } })).pipe(Effect.flip);

      const dupTier = yield* fail({ tiers: [b.tiers[0]!, { ...b.tiers[1]!, key: "t1" }] });
      expect(dupTier).toMatchObject({ _tag: "ValidationFailed" });
      expect((dupTier as { message: string }).message).toContain("t1");

      const shortGrade = yield* fail({ grades: [{ ...b.grades[0]!, prices: [100] }] });
      expect(shortGrade._tag).toBe("ValidationFailed");

      const dupGrade = yield* fail({ grades: [b.grades[0]!, { ...b.grades[0]!, label: "copy" }] });
      expect(dupGrade._tag).toBe("ValidationFailed");

      const dupAdder = yield* fail({ adders: [b.adders[0]!, b.adders[0]!] });
      expect(dupAdder._tag).toBe("ValidationFailed");

      const badSetupTier = yield* fail({ setup: [{ label: "x", amount: 1, tiers: ["nope"] }] });
      expect(badSetupTier._tag).toBe("ValidationFailed");

      const blankName = yield* rpc.upsertPriceBook(book(code, { name: "   " })).pipe(Effect.flip);
      expect(blankName._tag).toBe("ValidationFailed");

      const unknownSupplier = yield* rpc
        .upsertPriceBook(book(code, { supplierCode: "ZZNONE" }))
        .pipe(Effect.flip);
      expect(unknownSupplier).toMatchObject({
        _tag: "UnknownReference",
        field: "supplierCode",
        value: "ZZNONE",
      });
      // Nothing was written.
      const all = yield* rpc.listPriceBooks({ includeInactive: true });
      expect(all.map((x) => x.code)).not.toContain(code);
    }),
  );

  it.effect("shows price books only with costs.view and changes them only with setup.edit", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const code = zz("PB");
      yield* rpc.upsertPriceBook(book(code));
      const hidden = yield* rpc.listPriceBooks({}).pipe(asRoles(["sales"]), Effect.flip);
      expect(hidden).toMatchObject({ _tag: "Forbidden", permission: "costs.view" });
      const seen = yield* rpc.listPriceBooks({}).pipe(asRoles(["estimating"]));
      expect(seen.map((b) => b.code)).toContain(code);
      // Quoting keeps the price books; a buyer sees them and changes nothing.
      yield* rpc.upsertPriceBook(book(code, { body: body(110) })).pipe(asRoles(["estimating"]));
      const refused = yield* rpc
        .upsertPriceBook(book(code, { body: body(120) }))
        .pipe(asRoles(["purchasing"]), Effect.flip);
      expect(refused).toMatchObject({ _tag: "Forbidden", permission: "rates.edit" });
    }),
  );

  // "Also add it to the board list for everyone" (docs/quoting.md). Rolled back: a board and
  // its price are seen by every quote on this shared database.

  /** What the board list has for a supplier: its books' grade rows, and its grades' prices. */
  const listed = (supplierCode: string) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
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
    }).pipe(Effect.orDie);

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

  it.effect("adds a board for a supplier with no list: its grade, its price and a new book", () =>
    rolledBack(
      Effect.gen(function* () {
        const rpc = yield* client;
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
      }),
    ),
  );

  it.effect("never adds the same board twice, and uses the records that exist", () =>
    rolledBack(
      Effect.gen(function* () {
        const rpc = yield* client;
        const supplier = yield* fixtures.supplier();
        const ect = yield* freeEct;
        const first = yield* rpc.addBoard(boardOf(supplier, ect));
        const before = yield* listed(supplier);
        const again = yield* Effect.flip(
          rpc.addBoard(boardOf(supplier, ect, { flute: "bc", perMSF: 99 })),
        );
        expect(again).toMatchObject({ _tag: "AlreadyExists" });
        expect(yield* listed(supplier)).toEqual(before);
        // Converting a quote asks only for what is missing: nothing is, so nothing changes.
        expect(
          yield* rpc.addBoard(boardOf(supplier, ect, { onlyMissing: true, perMSF: 99 })),
        ).toEqual(first);
        expect(yield* listed(supplier)).toEqual(before);

        // Another supplier's price for it: the same grade, in that supplier's own book.
        const other = yield* fixtures.supplier();
        const code = zz("PB");
        yield* rpc.upsertPriceBook(book(code, { supplierCode: other }));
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
      }),
    ),
  );

  it.effect("gives a grade the board's linerboard combination, and never overwrites one", () =>
    rolledBack(
      Effect.gen(function* () {
        const rpc = yield* client;
        const sql = yield* SqlClient.SqlClient;
        const ect = yield* freeEct;
        const plies = (outside: number) => [
          { weightLbs: outside, paper: "kraft" as const, flute: null },
          { weightLbs: 23, paper: null, flute: "B" },
          { weightLbs: 35, paper: null, flute: null },
          { weightLbs: 23, paper: null, flute: "C" },
          { weightLbs: 56, paper: "kraft" as const, flute: null },
        ];
        const combination = (outside: number) => ({
          wall: "double" as const,
          plies: plies(outside),
          note: "",
        });
        const makeUp = (materialId: number) =>
          sql<{ outside: number | null }>`
            SELECT (board_combination->'plies'->0->>'weightLbs')::int AS outside
            FROM materials WHERE id = ${materialId}`.pipe(
            Effect.map((rows) => rows[0]?.outside ?? null),
            Effect.orDie,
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
        yield* rpc.addBoard(
          boardOf(yield* fixtures.supplier(), ect, { combination: combination(69) }),
        );
        expect(yield* makeUp(first.materialId)).toBe(56);
      }),
    ),
  );

  it.effect("adds nothing at all when any part of it is refused", () =>
    rolledBack(
      Effect.gen(function* () {
        const rpc = yield* client;
        const sql = yield* SqlClient.SqlClient;
        const supplier = yield* fixtures.supplier();
        const ect = yield* freeEct;
        const added = yield* rpc.addBoard(boardOf(supplier, ect));
        yield* sql`UPDATE supplier_materials SET active = false WHERE id = ${added.supplierMaterialId}`;
        yield* sql`DELETE FROM board_price_books WHERE supplier_code = ${supplier}`;
        // The book would be written first; the inactive price then refuses the whole of it.
        expect(yield* Effect.flip(rpc.addBoard(boardOf(supplier, ect)))).toMatchObject({
          _tag: "ValidationFailed",
        });
        expect((yield* listed(supplier)).books).toEqual([]);

        const usd = yield* fixtures.supplier();
        yield* rpc.upsertPriceBook(book(zz("PB"), { supplierCode: usd, currency: "USD" }));
        const wrongCurrency = yield* Effect.flip(rpc.addBoard(boardOf(usd, ect)));
        expect(wrongCurrency).toMatchObject({ _tag: "ValidationFailed" });
        expect((yield* listed(usd)).prices).toEqual([]);

        for (const bad of [{ flute: "C" }, { flute: "ZZ" }, { wall: "SW" as const }])
          expect(yield* Effect.flip(rpc.addBoard(boardOf(supplier, ect, bad)))).toMatchObject({
            _tag: "ValidationFailed",
          });
        expect(yield* Effect.flip(rpc.addBoard(boardOf(zz("NO"), ect)))).toMatchObject({
          _tag: "UnknownReference",
        });
      }),
    ),
  );

  it.effect("only staff who may change the board list can add to it", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const supplier = yield* fixtures.supplier();
      for (const role of ["sales", "purchasing", "readonly"] as const) {
        expect(
          yield* Effect.flip(rpc.addBoard(boardOf(supplier, 93)).pipe(asRoles([role]))),
        ).toMatchObject({ _tag: "Forbidden" });
      }
      expect(yield* listed(supplier)).toEqual({ books: [], prices: [] });
    }),
  );
});
