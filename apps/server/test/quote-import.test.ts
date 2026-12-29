import { describe, expect, it, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import {
  aiNotes,
  gradeCandidates,
  type PreparedItem,
  QuoteImport,
  styleNoOf,
} from "../src/quote-import/QuoteImport.ts";
import { fixtures, testLayer, zz } from "./support.ts";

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
    const notes = aiNotes(prepared({ problems: ["no docket"] }), ["board ECT 32 C"]);
    expect(notes).toContain("Quote letter ZZQ1 dated 2026-11-03");
    expect(notes).toContain("CAD #: ZZ-CAD-1");
    expect(notes).toContain("Stock sheet (old number): 9999");
    expect(notes).not.toContain("Read from two files");
    expect(aiNotes(prepared({ letter_file: "Z/ZZ/ZZQ1 Widget Box.xlsx" }), [])).toContain(
      "prices from the quote letter (ZZQ1 Widget Box.xlsx)",
    );
    expect(notes).toContain("Not matched: board ECT 32 C");
    expect(notes).toContain("Check: no docket");
  });
});

/** A customer with its own letters, and a board grade with one supplier. */
const setUp = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const customer = yield* fixtures.customer(zz("C"), { name: `ZZ Widgets ${zz()}` });
  // Five letters nobody has yet (tests never clean up, so draw until one is free). No D or N:
  // the letters are also the flute, where "DW" reads as double wall and "NF" as N-flute.
  let letters = "";
  for (;;) {
    letters = `ZZ${Array.from({ length: 3 }, () => "ABCEFGHJKLMPRSTUVWXY"[Math.floor(Math.random() * 20)]).join("")}`;
    const taken = yield* sql`
      SELECT 1 FROM customers WHERE item_prefix = ${letters}
      UNION ALL SELECT 1 FROM specs WHERE item_no LIKE ${`${letters}%`}
    `;
    if (taken.length === 0) break;
  }
  yield* sql`UPDATE customers SET item_prefix = ${letters} WHERE code = ${customer}`;
  const supplier = yield* fixtures.supplier();
  const grade = `ECT 99 ${letters}`;
  const [material] = yield* sql<{ id: number }>`
    INSERT INTO materials (grade) VALUES (${grade}) RETURNING id
  `;
  const [supplierMaterial] = yield* sql<{ id: number }>`
    INSERT INTO supplier_materials (material_id, supplier_code)
    VALUES (${material!.id}, ${supplier}) RETURNING id
  `;
  return { letters, customer, grade, supplierMaterialId: supplierMaterial!.id };
}).pipe(Effect.orDie);

const itemRow = (itemNo: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{
      customerCode: string;
      aiSourceFile: string | null;
      aiConfidence: string | null;
      aiNotes: string;
      description: string;
      length16ths: number;
      supplierMaterialId: number | null;
      printRef: string;
      status: string;
    }>`
      SELECT s.customer_code AS "customerCode", s.ai_source_file AS "aiSourceFile",
             s.ai_confidence AS "aiConfidence", s.ai_notes AS "aiNotes",
             v.description, v.length_16ths AS "length16ths",
             v.supplier_material_id AS "supplierMaterialId", v.print_ref AS "printRef", v.status
      FROM specs s JOIN spec_versions v ON v.spec_id = s.id AND v.version_no = s.latest_version
      WHERE s.item_no = ${itemNo}
    `;
    return rows[0];
  }).pipe(Effect.orDie);

layer(testLayer(QuoteImport.layer))("loading items", (it) => {
  it.effect("creates a new item flagged AI, keeps its number, prices and history", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { letters, customer, supplierMaterialId } = yield* setUp;
      const itemNo = `${letters}101`;
      const report = yield* QuoteImport.use((s) =>
        s.run({
          items: [prepared({ item_no: itemNo, ect: "99", flute: letters, colour: null })],
          matches: new Map(),
          dryRun: false,
        }),
      );
      expect(report.results.map((r) => [r.itemNo, r.outcome, r.customerCode])).toEqual([
        [itemNo, "created", customer],
      ]);
      const row = yield* itemRow(itemNo);
      expect(row).toMatchObject({
        customerCode: customer,
        aiConfidence: "high",
        description: "10 x 8 x 6 ECT32 C Kraft RSC",
        length16ths: 160,
        supplierMaterialId,
        printRef: "ZZ-PLATE-1",
        status: "pending",
      });
      expect(row?.aiSourceFile).toMatch(/^04 Quotes\/Z\/ZZ Test Widgets/);
      expect(row?.aiNotes).toContain("Attn: Pat Example");
      const breaks = yield* sql<{ quantity: number; priceEach: string }>`
        SELECT b.quantity, b.price_each::text AS "priceEach"
        FROM spec_qty_breaks b JOIN spec_versions v ON v.id = b.spec_version_id
        JOIN specs s ON s.id = v.spec_id WHERE s.item_no = ${itemNo} ORDER BY b.seq
      `;
      expect(breaks.map((b) => [b.quantity, Number(b.priceEach)])).toEqual([
        [500, 1.5],
        [1000, 1.25],
      ]);
      const history = yield* sql<{ pricedOn: string; quantity: number; increasePct: string }>`
        SELECT h.priced_on::text AS "pricedOn", h.quantity, h.increase_pct::text AS "increasePct"
        FROM spec_price_history h JOIN specs s ON s.id = h.spec_id
        WHERE s.item_no = ${itemNo} ORDER BY h.priced_on, h.quantity
      `;
      expect(history.map((h) => [h.pricedOn, h.quantity, h.increasePct])).toEqual([
        ["2026-04-22", 500, null],
        ["2026-08-01", 500, "12.00"],
        ["2026-08-01", 1000, "12.00"],
      ]);
    }),
  );

  it.effect("leaves an item already in RL One alone, and runs again without change", () =>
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
      expect(yield* itemRow(itemNo)).toBeUndefined();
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

  it.effect("leaves prices in US dollars off the item, but keeps them in its history", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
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
      const [counts] = yield* sql<{ breaks: number; usd: number }>`
        SELECT (SELECT count(*)::int FROM spec_qty_breaks b JOIN spec_versions v
                  ON v.id = b.spec_version_id WHERE v.spec_id = s.id) AS breaks,
               (SELECT count(*)::int FROM spec_price_history h
                 WHERE h.spec_id = s.id AND h.currency_code = 'USD') AS usd
        FROM specs s WHERE s.item_no = ${itemNo}
      `;
      expect(counts).toEqual({ breaks: 0, usd: 1 });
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
