import { describe, expect, it, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { ItemsToQuotes } from "../src/quote-import/ItemsToQuotes.ts";
import {
  aiNotes,
  gradeCandidates,
  type PreparedItem,
  QuoteImport,
  styleNoOf,
} from "../src/quote-import/QuoteImport.ts";
import { QuoteEngines } from "../src/quoting/QuoteEngines.ts";
import { QuoteRepo } from "../src/quoting/QuoteRepo.ts";
import { QuotingSetupRepo } from "../src/quoting/QuotingSetupRepo.ts";
import { fixtures, testLayer, testUser, zz } from "./support.ts";

/** A made-up item as prepare.py writes it. */
const prepared = (over: Partial<PreparedItem> = {}): PreparedItem => ({
  item_no: "ZZQ1",
  confidence: "high",
  customer_folder: "ZZ Test Widgets - 2026",
  customer_name: "ZZ Test Widgets",
  customer_code: null,
  item_folder: "ZZQ1 Widget Box - 2026",
  source_file: "Z/ZZ Test Widgets - 2026/Actualized/ZZQ1 Widget Box - 2026/ZZQ1 Docket.xlsx",
  description: "10 x 8 x 6 ECT32 C Kraft RSC",
  customer_ref: "ZZ-PN-1",
  docket_type: "Box",
  box_type: "RSC",
  style_no: 201,
  ect: "32",
  flute: "C",
  colour: "Kraft",
  size: [10, 8, 6],
  die_ref: null,
  plate_ref: "ZZ-PLATE-1",
  cad_ref: "ZZ-CAD-1",
  print_colours: "Black",
  stock_sheet_no: "9999",
  partition_layout: null,
  quote_no: "ZZQ1",
  quote_date: "2026-11-03",
  price_unit: "EAC",
  breaks: [
    { quantity: 500, price: 1.5, currency: "CAD" },
    { quantity: 1000, price: 1.25, currency: "CAD" },
  ],
  history: [
    { priced_on: "2026-04-22", quantity: 500, price: 1.34, currency: "CAD", increase_pct: null },
    { priced_on: "2026-08-01", quantity: 500, price: 1.5, currency: "CAD", increase_pct: 12 },
    { priced_on: "2026-08-01", quantity: 1000, price: 1.25, currency: "CAD", increase_pct: 12 },
  ],
  attn: ["Pat Example"],
  letter_notes: ["Pallet charge $12 per"],
  docket_comments: ["Uses a ZZ sheet"],
  problems: [],
  ...over,
});

describe("mapping what the files say", () => {
  it("finds the style from the docket's number, else its words", () => {
    expect(styleNoOf(prepared())).toBe("201");
    expect(styleNoOf(prepared({ style_no: null, box_type: "FOL" }))).toBe("203");
    expect(
      styleNoOf(prepared({ style_no: null, box_type: null, description: "12 Cell Partition" })),
    ).toBe("933");
    expect(
      styleNoOf(prepared({ style_no: null, box_type: null, docket_type: null, description: "" })),
    ).toBeNull();
  });

  it("tries the most specific board grade first, and chipboard by points", () => {
    expect(gradeCandidates(prepared())).toEqual(["ECT 32 C Kraft", "ECT 32 C"]);
    expect(gradeCandidates(prepared({ flute: "DW", colour: null }))).toEqual(["ECT 32 BC"]);
    expect(gradeCandidates(prepared({ ect: "40", flute: "CHIP BOARD" }))).toEqual([
      "40pt Chipboard",
    ]);
    expect(gradeCandidates(prepared({ ect: null }))).toEqual([]);
  });

  it("notes what has no field of its own for the person checking", () => {
    const notes = aiNotes(prepared({ problems: ["no docket"] }), ["Made a Custom quote"]);
    expect(notes).toContain("Quote letter ZZQ1 dated 2026-11-03");
    expect(notes).toContain("CAD #: ZZ-CAD-1");
    expect(notes).toContain("Stock sheet (old number): 9999");
    expect(notes).not.toContain("Read from two files");
    expect(aiNotes(prepared({ letter_file: "Z/ZZ/ZZQ1 Widget Box.xlsx" }), [])).toContain(
      "prices from the quote letter (ZZQ1 Widget Box.xlsx)",
    );
    expect(notes).toMatch(/Check: no docket\nMade a Custom quote$/);
  });
});

/** A customer with its own letters. */
const setUp = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const customer = yield* fixtures.customer(zz("C"), { name: `ZZ Widgets ${zz()}` });
  // Five letters nobody has yet (tests never clean up, so draw until one is free).
  let letters = "";
  for (;;) {
    letters = `ZZ${Array.from({ length: 3 }, () => "ABCDEFGHJKLMNPRSTUVWXY"[Math.floor(Math.random() * 22)]).join("")}`;
    const taken = yield* sql`
      SELECT 1 FROM customers WHERE item_prefix = ${letters}
      UNION ALL SELECT 1 FROM specs WHERE item_no LIKE ${`${letters}%`}
      UNION ALL SELECT 1 FROM quotes WHERE item_no LIKE ${`${letters}%`}
    `;
    if (taken.length === 0) break;
  }
  yield* sql`UPDATE customers SET item_prefix = ${letters} WHERE code = ${customer}`;
  return { letters, customer };
}).pipe(Effect.orDie);

/** The quote an old number became, as staff who see everything read it. */
const quoteOf = (itemNo: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const [row] = yield* sql<{ quoteNo: number }>`
      SELECT quote_no AS "quoteNo" FROM quotes WHERE item_no = ${itemNo}
    `;
    return row === undefined ? undefined : yield* QuoteRepo.use((q) => q.get(row.quoteNo));
  }).pipe(Effect.orDie);

const TestLive = testLayer(
  Layer.mergeAll(QuoteImport.layer, ItemsToQuotes.layer, QuoteRepo.layer).pipe(
    Layer.provide(QuotingSetupRepo.layer),
    Layer.provide(QuoteEngines.layer),
  ),
);

layer(TestLive)("loading old quotes", (it) => {
  it.effect("makes an unchecked quote under its old number, with its prices and history", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { letters, customer } = yield* setUp;
      const itemNo = `${letters}101`;
      const report = yield* QuoteImport.use((s) =>
        s.run({ items: [prepared({ item_no: itemNo })], matches: new Map(), dryRun: false }),
      );
      expect(report.results.map((r) => [r.itemNo, r.outcome, r.customerCode, r.detail])).toEqual([
        [itemNo, "created", customer, "slotted"],
      ]);
      const quote = yield* quoteOf(itemNo);
      expect(quote).toMatchObject({
        reference: itemNo,
        customerCode: customer,
        quoteType: "slotted",
        status: "draft",
        title: "10 x 8 x 6 ECT32 C Kraft RSC",
        yourRef: "ZZ-PN-1",
        quoteDate: "2026-11-03",
        customerNotes: "Pallet charge $12 per",
        internalNotes: "Print plate: ZZ-PLATE-1",
        aiUnreviewed: true,
        aiConversion: { confidence: "high", reviewedAt: null },
        inputs: { flaps: "RSC", L: 10, W: 8, D: 6, board: { flute: "C", grade: "ECT32" } },
        // What the letter says, not what RL One works out.
        breaks: [
          { quantity: 500, unitPrice: 1.5 },
          { quantity: 1000, unitPrice: 1.25 },
        ],
      });
      expect(quote?.aiConversion?.sourceFile).toMatch(/^04 Quotes\/Z\/ZZ Test Widgets/);
      expect(quote?.aiConversion?.notes).toContain("Attn: Pat Example");
      expect(quote?.priceHistory.map((h) => [h.pricedOn, h.quantity, h.increasePct])).toEqual([
        ["2026-04-22", 500, null],
        ["2026-08-01", 500, 12],
        ["2026-08-01", 1000, 12],
      ]);
      expect(quote?.lastPriced?.pricedOn).toBe("2026-08-01");
      // Nothing to order or approve until someone converts it.
      expect(yield* sql`SELECT 1 FROM specs WHERE item_no = ${itemNo}`).toHaveLength(0);
    }),
  );

  it.effect("leaves a number already in RL One alone, and runs again without change", () =>
    Effect.gen(function* () {
      const { letters } = yield* setUp;
      const item = prepared({ item_no: `${letters}102` });
      const run = QuoteImport.use((s) =>
        s.run({ items: [item], matches: new Map(), dryRun: false }),
      );
      expect((yield* run).results[0]?.outcome).toBe("created");
      expect((yield* run).results[0]?.outcome).toBe("exists");
    }),
  );

  it.effect("matches a folder by hand, and reports a folder it cannot match", () =>
    Effect.gen(function* () {
      const { customer } = yield* setUp;
      const orphan = prepared({
        item_no: "ZZNOMATCH1",
        customer_folder: "ZZ Nobody - 2026",
        customer_name: "ZZ Nobody At All",
      });
      const unmatched = yield* QuoteImport.use((s) =>
        s.run({ items: [orphan], matches: new Map(), dryRun: true }),
      );
      expect(unmatched.results[0]?.outcome).toBe("no customer");
      expect(unmatched.unmatchedFolders).toEqual([{ folder: "ZZ Nobody - 2026", items: 1 }]);
      const matched = yield* QuoteImport.use((s) =>
        s.run({
          items: [orphan],
          matches: new Map([["ZZ Nobody - 2026", customer]]),
          dryRun: true,
        }),
      );
      expect(matched.results[0]).toMatchObject({ outcome: "created", customerCode: customer });
    }),
  );

  it.effect("rolls a dry run back", () =>
    Effect.gen(function* () {
      const { letters } = yield* setUp;
      const itemNo = `${letters}103`;
      const report = yield* QuoteImport.use((s) =>
        s.run({ items: [prepared({ item_no: itemNo })], matches: new Map(), dryRun: true }),
      );
      expect(report.dryRun).toBe(true);
      expect(report.results[0]?.outcome).toBe("created");
      expect(yield* quoteOf(itemNo)).toBeUndefined();
    }),
  );

  it.effect("skips an item whose letters are another customer's", () =>
    Effect.gen(function* () {
      const first = yield* setUp;
      const second = yield* setUp;
      const report = yield* QuoteImport.use((s) =>
        s.run({
          items: [prepared({ item_no: `${second.letters}104` })],
          matches: new Map([["ZZ Test Widgets - 2026", first.customer]]),
          dryRun: true,
        }),
      );
      expect(report.results[0]).toMatchObject({
        outcome: "letters belong to another customer",
        customerCode: first.customer,
      });
    }),
  );

  it.effect("leaves prices in US dollars off the quote, but keeps them in its history", () =>
    Effect.gen(function* () {
      const { letters } = yield* setUp;
      const itemNo = `${letters}105`;
      yield* QuoteImport.use((s) =>
        s.run({
          items: [
            prepared({
              item_no: itemNo,
              breaks: [{ quantity: 500, price: 1.5, currency: "USD" }],
              history: [
                {
                  priced_on: "2026-11-03",
                  quantity: 500,
                  price: 1.5,
                  currency: "USD",
                  increase_pct: null,
                },
              ],
            }),
          ],
          matches: new Map(),
          dryRun: false,
        }),
      );
      const quote = yield* quoteOf(itemNo);
      expect(quote?.priceOverrides).toEqual({});
      expect(quote?.aiConversion?.notes).toContain("not what the customer was quoted");
      expect(quote?.priceHistory.map((h) => [h.price, h.currencyCode])).toEqual([[1.5, "USD"]]);
    }),
  );

  /** An item as the import first loaded them: AI-read, unchecked, with prices and history. */
  const loadedItem = (itemNo: string, customer: string) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const [spec] = yield* sql<{ id: number }>`
        INSERT INTO specs (item_no, customer_code, ai_source_file, ai_converted_at, ai_confidence,
                           ai_notes)
        VALUES (${itemNo}, ${customer}, ${`04 Quotes/Z/ZZ/${itemNo} Docket.xlsx`},
                '2026-12-17T12:00:00Z', 'medium',
                ${`Quote letter ${itemNo} dated 2026-05-06\nNot matched: board ECT 32 B`})
        RETURNING id
      `;
      const [version] = yield* sql<{ id: number }>`
        INSERT INTO spec_versions (spec_id, version_no, description, length_16ths, width_16ths,
                                   depth_16ths)
        VALUES (${spec!.id}, 1, 'ZZ corrected by hand', 160, 128, 96) RETURNING id
      `;
      yield* sql`
        INSERT INTO spec_qty_breaks (spec_version_id, seq, quantity, price_each)
        VALUES (${version!.id}, 1, 250, 2.3456)
      `;
      yield* sql`
        INSERT INTO spec_price_history (spec_id, priced_on, quantity, price)
        VALUES (${spec!.id}, '2026-05-06', 250, 2.3456)
      `;
      yield* sql`
        INSERT INTO attachments (spec_id, file_name, content_type, size_bytes, content,
                                 original_quote, source_path)
        VALUES (${spec!.id}, 'ZZ Docket.xlsx', 'application/zip', 2, '\\x5a5a'::bytea, true,
                ${`04 Quotes/Z/ZZ/${itemNo} Docket.xlsx`})
      `;
      yield* sql`
        INSERT INTO comments (record_kind, record_key, author_id, body)
        VALUES ('spec', ${itemNo}, ${testUser.id}, 'ZZ is this the new die?')
      `;
      return spec!.id;
    }).pipe(Effect.orDie);

  it.effect("moves an item loaded before to a quote, with all that is on it", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { letters, customer } = yield* setUp;
      const itemNo = `${letters}106`;
      const specId = yield* loadedItem(itemNo, customer);

      // A dry run says what would happen and leaves the item.
      const dry = yield* ItemsToQuotes.use((s) => s.run({ dryRun: true, itemNos: [itemNo] }));
      expect(dry).toEqual([{ itemNo, customerCode: customer, outcome: "moved", detail: "custom" }]);
      expect(yield* sql`SELECT 1 FROM specs WHERE id = ${specId}`).toHaveLength(1);
      expect(yield* quoteOf(itemNo)).toBeUndefined();

      const moved = yield* ItemsToQuotes.use((s) => s.run({ dryRun: false, itemNos: [itemNo] }));
      expect(moved[0]?.outcome).toBe("moved");
      const quote = yield* quoteOf(itemNo);
      expect(quote).toMatchObject({
        reference: itemNo,
        title: "ZZ corrected by hand",
        quoteDate: "2026-05-06",
        aiUnreviewed: true,
        aiConversion: { convertedAt: new Date("2026-12-17T12:00:00Z"), confidence: "medium" },
        // The board its materials list had no grade for was read all the same.
        inputs: { dims: { L: 10, W: 8, D: 6 }, board: [{ board: { flute: "B" } }] },
        breaks: [{ quantity: 250, unitPrice: 2.3456 }],
        priceHistory: [{ pricedOn: "2026-05-06", price: 2.3456 }],
      });
      expect(quote?.aiConversion?.notes).not.toContain("Not matched");
      expect(yield* sql`SELECT 1 FROM specs WHERE id = ${specId}`).toHaveLength(0);
      const files = yield* sql<{ name: string }>`
        SELECT a.file_name AS name FROM attachments a JOIN quotes q ON q.id = a.quote_id
        WHERE q.quote_no = ${quote!.quoteNo}
      `;
      expect(files.map((f) => f.name)).toEqual(["ZZ Docket.xlsx"]);
      const said = yield* sql<{ body: string }>`
        SELECT body FROM comments
        WHERE record_kind = 'quote' AND record_key = ${String(quote!.quoteNo)}
      `;
      expect(said.map((c) => c.body)).toEqual(["ZZ is this the new die?"]);
      // Run again, there is nothing left to move.
      expect(yield* ItemsToQuotes.use((s) => s.run({ dryRun: false, itemNos: [itemNo] }))).toEqual(
        [],
      );
    }),
  );

  it.effect("leaves an item someone has checked or worked on", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { letters, customer } = yield* setUp;
      const [checked, charged] = [`${letters}107`, `${letters}108`];
      const checkedId = yield* loadedItem(checked, customer);
      const chargedId = yield* loadedItem(charged, customer);
      yield* sql`
        UPDATE specs SET ai_reviewed_at = now(), ai_reviewed_by = ${testUser.id}
        WHERE id = ${checkedId}
      `;
      yield* sql`INSERT INTO spec_versions (spec_id, version_no) VALUES (${chargedId}, 2)`;
      yield* sql`UPDATE specs SET latest_version = 2 WHERE id = ${chargedId}`;
      const run = yield* ItemsToQuotes.use((s) =>
        s.run({ dryRun: false, itemNos: [checked, charged] }),
      );
      expect(run.map((r) => [r.outcome, r.detail])).toEqual([
        ["left as an item", "a person has checked it"],
        ["left as an item", "it has more than one version"],
      ]);
      expect(yield* sql`SELECT 1 FROM specs WHERE id IN (${checkedId}, ${chargedId})`).toHaveLength(
        2,
      );
    }),
  );
});

describe("item letters", () => {
  it("are what an item number starts with", async () => {
    const { itemLetters } = await import("../src/quote-import/QuoteImport.ts");
    expect(itemLetters("ZZW157")).toBe("ZZW");
    expect(itemLetters("2019")).toBe("");
  });
});
