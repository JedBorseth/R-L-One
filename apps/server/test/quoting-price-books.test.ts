import { expect, layer } from "@effect/vitest";
import {
  type IsoDate,
  type PriceBookBody,
  QuoteRpcs,
  type UpsertPriceBookInput,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import { type QuoteHandlerFns, todo } from "../src/quoting/handler-types.ts";
import { PriceBooksLive, priceBooksHandlers } from "../src/quoting/price-books-handlers.ts";
import { asRoles, fixtures, testLayer, testUser, zz } from "./support.ts";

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
      key: "ECT32",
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

  it.effect("keeps each grade's sheet limits, and books without them stay as they were", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const code = zz("PB");
      const plain = yield* rpc.upsertPriceBook(book(code));
      expect(plain.body.grades[0]?.limits).toBeUndefined();
      const limits = { minDeckle: 20, minChop: 30.5, maxScores: 4, minScoreGap: 1.25 };
      const limited = body();
      const saved = yield* rpc.upsertPriceBook({
        ...book(code),
        body: { ...limited, grades: limited.grades.map((g) => ({ ...g, limits })) },
        reason: "ZZ sheet limits",
      });
      expect(saved.body.grades[0]?.limits).toEqual(limits);
      const [listed] = (yield* rpc.listPriceBooks({})).filter((b) => b.code === code);
      expect(listed?.body.grades[0]?.limits).toEqual(limits);
      const [previous] = yield* rpc.listPriceBookHistory({ code });
      expect(previous?.reason).toBe("ZZ sheet limits");
      expect(previous?.body.grades[0]?.limits).toBeUndefined();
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
      const refused = yield* rpc
        .upsertPriceBook(book(code, { body: body(120) }))
        .pipe(asRoles(["estimating"]), Effect.flip);
      expect(refused).toMatchObject({ _tag: "Forbidden", permission: "setup.edit" });
    }),
  );
});
