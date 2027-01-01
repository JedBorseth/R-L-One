import { expect, layer } from "@effect/vitest";
import {
  businessDate,
  type IsoDate,
  KitRpcs,
  ProductionRpcs,
  PurchasingRpcs,
  QueueRpcs,
  type Quote,
  QuoteRpcs,
  type QuoteTypeId,
  QuoteTypeId as QuoteTypeIds,
  RollStockRpcs,
  SalesOrderRpcs,
  SpecCostingRpcs,
  SpecRpcs,
  StockRpcs,
} from "@rl-one/domain";
import {
  type BaseInputs,
  BOUGHT_TO_SIZE,
  CUSTOMER_BOARD_TEXT,
  otherUnitPrice,
  roundUnitPrice,
  storedOtherPrice,
  withExtraTick,
} from "@rl-one/domain/quoting";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { KitHandlers } from "../src/kits/handlers.ts";
import { ProductionHandlers } from "../src/production/handlers.ts";
import { PurchasingHandlers } from "../src/purchasing/handlers.ts";
import { QueueHandlers } from "../src/queues/handlers.ts";
import { QuoteHandlers } from "../src/quoting/handlers.ts";
import { SECOND_PRICE } from "../src/quoting/secondPrice.ts";
import { SalesOrderHandlers } from "../src/sales/handlers.ts";
import { SpecCostingHandlers } from "../src/specs/costing-handlers.ts";
import { SpecHandlers } from "../src/specs/handlers.ts";
import { StockHandlers } from "../src/stock/handlers.ts";
import { RollStockHandlers } from "../src/stock/rollStockHandlers.ts";
import { asRoles, fixtures, freeEct, rolledBack, testLayer, zz } from "./support.ts";

/**
 * Converting a quote of every type with the real engines (docs/quote-to-invoice-gaps.md 1.1
 * to 1.6, 1.8, 2.5): the spec gets the board, style, sizes, packing and route the quote
 * holds, and the job a converted order raises reaches Board to order. A kitted quote becomes a
 * kit of the components the dialog names; a product of several pieces becomes a kit of an
 * item per piece. Made-up ZZ data only.
 *
 * Board grades are free text matched on their grade key, and the database is shared by every
 * run, so each run quotes a grade key no one else has ("ECT" + a random number).
 *
 * These tests change the shared quoting settings and rate tables, as `quoting-quotes.test.ts`
 * does, so that file runs them (`quoteConversionSuite()`) after its own: two files changing
 * the same rows in parallel would see each other's settings.
 */

const TestLive = testLayer(
  Layer.mergeAll(
    QuoteHandlers,
    SpecHandlers,
    SpecCostingHandlers,
    SalesOrderHandlers,
    PurchasingHandlers,
    QueueHandlers,
    KitHandlers,
    ProductionHandlers,
    StockHandlers,
    RollStockHandlers,
  ),
);

const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));
export const firstId = <E, R>(rows: Effect.Effect<ReadonlyArray<unknown>, E, R>) =>
  rows.pipe(
    Effect.flatMap(decodeIds),
    Effect.map((r) => r[0]!.id),
    Effect.orDie,
  );

/** A grade key no other run quotes: "ECT" and six random digits. */
export const freshGrade = () => `ECT${100000 + Math.floor(Math.random() * 899999)}`;

/**
 * A price book for `grade` (single and double wall, every flute) sold by `supplierCode`, at a
 * price per MSF from each number of MSF; null for a book that goes with no supplier on file.
 */
export const priceBook = (
  grade: string,
  supplierCode: string | null,
  byMsf: ReadonlyArray<readonly [from: number, perMSF: number]> = [[0, 100]],
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const code = zz("B");
    const body = {
      source: "ZZ test list",
      tiers: byMsf.map(([minMsf], i) => ({ key: `t${i + 1}`, label: `From ${minMsf}`, minMsf })),
      grades: [
        {
          id: "sw",
          key: grade,
          label: `${grade} SW`,
          wall: "SW",
          flutes: ["B", "C", "E"],
          liner: "kraft",
          top: "35",
          mediums: 1,
          prices: byMsf.map(([, perMSF]) => perMSF),
        },
        {
          id: "dw",
          key: grade,
          label: `${grade} DW`,
          wall: "DW",
          flutes: ["BC", "EB"],
          liner: "kraft",
          top: "42",
          mediums: 2,
          prices: byMsf.map(([, perMSF]) => perMSF * 1.8),
        },
      ],
      adders: [],
      surcharges: [],
      sizeAdders: [],
      setup: [],
    };
    yield* sql`
      INSERT INTO board_price_books (code, name, supplier_code, currency, body)
      VALUES (${code}, ${`ZZ book ${code}`}, ${supplierCode}, 'CAD', ${JSON.stringify(body)}::jsonb)
    `.pipe(Effect.orDie);
    return code;
  });

/** A board material named `text` and the supplier materials for it. */
export const material = (text: string, supplierCodes: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const materialId = yield* firstId(sql`
      INSERT INTO materials (grade, description) VALUES (${text}, 'ZZ board') RETURNING id
    `);
    const ids: Array<number> = [];
    for (const supplierCode of supplierCodes) {
      ids.push(
        yield* firstId(sql`
          INSERT INTO supplier_materials (material_id, supplier_code)
          VALUES (${materialId}, ${supplierCode}) RETURNING id
        `),
      );
    }
    return { materialId, supplierMaterialIds: ids };
  });

/** A board the way a quote stores it: `grade` C flute kraft from `book`. */
const quoteBoard = (grade: string, book: string) => ({
  wall: "SW",
  flute: "C",
  grade,
  liner: "kraft",
  upgrades: {},
  supplier: book,
});

const isBoard = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" &&
  v !== null &&
  !Array.isArray(v) &&
  "grade" in v &&
  "wall" in v &&
  "liner" in v &&
  "supplier" in v;

/** The inputs with every board in them replaced by `board`. */
const withBoard = (inputs: unknown, board: object): unknown => {
  if (Array.isArray(inputs)) return inputs.map((v) => withBoard(v, board));
  if (isBoard(inputs)) return { ...board };
  if (typeof inputs === "object" && inputs !== null) {
    return Object.fromEntries(Object.entries(inputs).map(([k, v]) => [k, withBoard(v, board)]));
  }
  return inputs;
};

/**
 * Runs `effect` with quoting approval off and the boxes rate table's `machines` rows linked to
 * RL One machines, then puts both back: the rows are shared by everything on this database.
 */
export const withQuoting =
  (machines: Readonly<Record<string, string>>) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      return yield* Effect.acquireUseRelease(
        Effect.gen(function* () {
          const settings = yield* sql<{ value: Record<string, unknown> }>`
            SELECT value FROM quoting_settings WHERE id = 1
          `;
          const rates = yield* sql<{ value: Record<string, unknown> }>`
            SELECT value FROM quoting_rates WHERE rates_key = 'boxes'
          `;
          const before = { settings: settings[0]?.value ?? {}, rates: rates[0]?.value ?? null };
          const approval = { required: "off", approvers: [], autoApproveUnder: 0, minMarginPct: 0 };
          yield* sql`
            UPDATE quoting_settings
            SET value = ${JSON.stringify({ ...before.settings, approval })}::jsonb WHERE id = 1
          `;
          const saved = before.rates ?? {};
          const rows = Array.isArray(saved.machines)
            ? (saved.machines as Array<Record<string, unknown>>)
            : [];
          const patched = [
            ...rows.filter((r) => !(String(r.key) in machines)),
            ...Object.entries(machines).map(([key, machineCode]) => ({
              ...rows.find((r) => r.key === key),
              key,
              machineCode,
            })),
          ];
          yield* sql`
            INSERT INTO quoting_rates (rates_key, value)
            VALUES ('boxes', ${JSON.stringify({ ...saved, machines: patched })}::jsonb)
            ON CONFLICT (rates_key) DO UPDATE SET value = excluded.value
          `;
          return before;
        }).pipe(Effect.orDie),
        () => effect,
        (before) =>
          Effect.gen(function* () {
            yield* sql`
              UPDATE quoting_settings SET value = ${JSON.stringify(before.settings)}::jsonb
              WHERE id = 1
            `;
            if (before.rates === null) {
              yield* sql`DELETE FROM quoting_rates WHERE rates_key = 'boxes'`;
            } else {
              yield* sql`
                UPDATE quoting_rates SET value = ${JSON.stringify(before.rates)}::jsonb
                WHERE rates_key = 'boxes'
              `;
            }
          }).pipe(Effect.orDie),
      );
    });

/** A quote of `quoteType` for a new customer, saved with `inputs` (engine defaults if omitted). */
const quoteFor = (
  quoteType: QuoteTypeId,
  inputs: (defaults: unknown) => unknown,
  extra: {
    readonly internalNotes?: string;
    readonly notesDoc?: Quote["notesDoc"];
    readonly copy?: { readonly priceUnit: "per_set" };
  } = {},
) =>
  Effect.gen(function* () {
    const quotes = yield* RpcTest.makeClient(QuoteRpcs);
    const customerCode = yield* fixtures.customer();
    const created = yield* quotes.createQuote({
      quoteType,
      customerCode: customerCode as never,
      title: `ZZ ${quoteType}`,
    });
    const saved = yield* quotes.saveQuote({
      quoteNo: created.quoteNo,
      inputs: inputs(created.inputs),
      ...extra,
    });
    return { quote: saved, customerCode };
  }).pipe(Effect.orDie);

/** Runs `effect` in a transaction, counting its trips to the database and its statements. */
const countTrips =
  (sql: SqlClient.SqlClient) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.gen(function* () {
      const [connection, depth] = Option.getOrThrow(
        yield* Effect.serviceOption(sql.transactionService),
      );
      const count = { trips: 0, statements: 0 };
      const counting: typeof connection = Object.assign(Object.create(connection), {
        execute: (...of: Parameters<typeof connection.execute>) => {
          count.trips++;
          count.statements++;
          return connection.execute(...of);
        },
        executeBatch: (statements: Parameters<NonNullable<typeof connection.executeBatch>>[0]) => {
          count.trips++;
          count.statements += statements.length;
          return connection.executeBatch!(statements);
        },
      });
      const result = yield* effect.pipe(
        Effect.provideService(sql.transactionService, [counting, depth]),
      );
      return { result, ...count };
    }).pipe(sql.withTransaction);

/** A style's number and flute. */
const styleOf = (id: number | null) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ is: string }>`
      SELECT style_no || ' ' || flute_code AS "is" FROM styles WHERE id = ${id}
    `;
    return rows[0]?.is;
  }).pipe(Effect.orDie);

/** A test machine, active. */
const machine = fixtures.machine();

export const quoteConversionSuite = () =>
  layer(TestLive)("converting quotes", (it) => {
    it.effect(
      "a slotted quote's item has its board, style, blank, packing and route, and its job reaches Board to order",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const quotes = yield* RpcTest.makeClient(QuoteRpcs);
          const specs = yield* RpcTest.makeClient(SpecRpcs);
          const orders = yield* RpcTest.makeClient(SalesOrderRpcs);
          const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
          const grade = freshGrade();
          const mill = yield* fixtures.supplier();
          const other = yield* fixtures.supplier();
          const book = yield* priceBook(grade, mill);
          // Two mills sell it; the price book's mill is the one suggested.
          const board = yield* material(`${grade} C`, [other, mill]);
          const millGrade = board.supplierMaterialIds[1]!;
          const glue = yield* machine;
          const print = yield* machine;

          // A code typed in small letters is still Setup's machine.
          yield* withQuoting({ gluing: glue.toLowerCase(), jumboprint: print })(
            Effect.gen(function* () {
              const { quote, customerCode } = yield* quoteFor(
                "slotted",
                (d) => ({
                  ...(d as object),
                  L: 19,
                  W: 12,
                  D: 6.5,
                  flaps: "RSC",
                  board: quoteBoard(grade, book),
                  machines: { gluing: true, jumboprint: true, tbd: true },
                  print: {
                    coverage: 20,
                    inks: [
                      { name: "Black", kind: "stock" },
                      { name: "ZZ red 186", kind: "custom" },
                      { name: "", kind: "stock" },
                      { name: "ZZ blue", kind: "stock" },
                      { name: "ZZ green", kind: "stock" },
                      { name: "ZZ gold", kind: "custom" },
                    ],
                  },
                  freight: { truck: 0, perPallet: 300, orderQty: null, bundleQty: 25 },
                  columns: { mode: "qty", values: [1000, 2500] },
                }),
                {
                  internalNotes: "ZZ watch the glue flap",
                  notesDoc: [
                    { id: "a", type: "h2", text: "Artwork" },
                    { id: "b", type: "bullet", text: "ZZ logo on two panels" },
                    { id: "c", type: "todo", text: "ZZ proof signed", checked: true },
                    { id: "d", type: "divider", text: "" },
                  ],
                },
              );
              const addressId = yield* firstId(sql`
              INSERT INTO delivery_addresses (customer_code, number, name, is_default)
              VALUES (${customerCode}, 1, 'ZZ Warehouse', true) RETURNING id
            `);

              // What the customer calls it, given on the quote before any item exists.
              yield* quotes.saveQuote({ quoteNo: quote.quoteNo, copy: { yourRef: " ZZBOX32 " } });
              // It needs a new die and new plates (Trello card 69): proposed on conversion.
              const ticked = yield* quotes.saveQuote({
                quoteNo: quote.quoteNo,
                tooling: { newDie: true, newPlates: true, plateColours: ["Black", "ZZ red 186"] },
              });
              expect(ticked.tooling).toEqual({
                newDie: true,
                newPlates: true,
                plateColours: ["Black", "ZZ red 186"],
              });

              const preview = yield* quotes.previewQuoteConversion({ quoteNo: quote.quoteNo });
              expect(preview.boardRequired).toBe(true);
              expect(preview.boardLabel).toContain(grade.replace("ECT", ""));
              expect(preview.suggestedBoard).toEqual({ kind: "supplier", id: millGrade });
              expect(preview.boards.filter((b) => b.matches).map((b) => b.id)).toEqual(
                expect.arrayContaining(board.supplierMaterialIds),
              );
              expect(preview.boards[0]?.matches).toBe(true);
              expect(preview.palletQty).toBe(300);
              const inks = ["Black", "ZZ red 186", "", "ZZ blue", "ZZ green", "ZZ gold"];
              expect(preview.colours).toBe(6);
              expect(preview.inkNames).toEqual(inks);
              // "To be decided" names no machine: the dialog warns of it.
              const byProblem = (p: string | null) =>
                preview.steps.filter((s) => s.problem === p).map((s) => s.machineCode);
              expect(byProblem(null).sort()).toEqual([glue, print].sort());
              expect(byProblem("no_machine")).toEqual([null]);

              // Who the quote was for is who ordered, until staff say otherwise.
              yield* sql`
                WITH c AS (
                  INSERT INTO contacts (customer_code, surname)
                  VALUES (${quote.customerCode}, 'ZZ Buyer') RETURNING id
                )
                UPDATE quotes SET contact_id = (SELECT id FROM c) WHERE quote_no = ${quote.quoteNo}
              `;
              const result = yield* quotes.convertQuote({
                quoteNo: quote.quoteNo,
                order: { breakSeq: 1, customerOrderRef: "ZZ-PO" },
              });
              expect(result.salesOrderNo).not.toBeNull();
              const spec = yield* specs.getSpec({ specNo: result.specNo });
              expect(spec.supplierMaterialId).toBe(millGrade);
              expect(spec.stockBoardPartId).toBeNull();
              expect(yield* styleOf(spec.styleId)).toMatch(/^0?201 C$/);
              expect(spec.blankWidth16ths).toBeGreaterThan(0);
              expect(spec.blankLength16ths).toBeGreaterThan(0);
              expect(spec.length16ths).toBeGreaterThan(0);
              expect(spec.palletQty).toBe(300);
              // The quote's bundles of 25 make the item bundled.
              expect([spec.bundled, spec.bundleQty]).toEqual([true, 25]);
              // The quote's "Your ref" becomes the item's customer ref.
              expect(spec.customerRef).toBe("ZZBOX32");
              expect(spec.closure).toBe("glue");
              expect(spec.joint).toBe("internal");
              expect(spec.printed).toBe(true);
              expect(spec.printMethod).toBe("flexo");
              // Every colour the quote names reaches the item; one it doesn't is named there.
              expect(spec.colours).toEqual(inks.map((name) => name || "Colour 3"));
              expect(spec.internalNotes).toContain(
                "Print: 6 colours: Black, ZZ red 186 (custom ink), Colour 3, ZZ blue, ZZ green, ZZ gold (custom ink)",
              );
              expect(spec.deliveryAddressId).toBe(addressId);
              expect(spec.route.map((r) => r.machineCode).sort()).toEqual([glue, print].sort());
              // What the quote worked out is for the office; the job sheet gets only the step
              // the route cannot show.
              expect(spec.internalNotes).toContain(`From quote ${quote.reference}`);
              expect(spec.internalNotes).toContain("ZZ watch the glue flap");
              expect(spec.internalNotes).toContain("Steps with no RL One machine:");
              expect(spec.jobNotes).toMatch(/^Not on the route \(no RL One machine\): /);
              expect(spec.jobNotes).not.toContain("From quote");
              expect(spec.specialRequirements).toBe(
                "Artwork\n- ZZ logo on two panels\n[x] ZZ proof signed",
              );

              const order = yield* orders.getSalesOrder({ orderNo: result.salesOrderNo! });
              expect(order.contactName).toBe("ZZ Buyer");
              expect(order.quotes).toEqual([
                { quoteNo: quote.quoteNo, reference: quote.reference },
              ]);
              expect(order.deliveryAddressId).toBe(addressId);
              expect(order.lines[0]?.customerRef).toBe("ZZBOX32");
              // The history tags the version won with its date and the quantity ordered.
              expect(result.quote.versions.at(-1)).toMatchObject({
                status: "won",
                wonAt: expect.any(Date),
                wonQuantity: order.lines[0]?.quantity,
              });
              const woNo = order.lines[0]?.worksOrderNo;
              expect(woNo).toBeTypeOf("number");
              const proposals = yield* purchasing.listJobBoardProposals({});
              const proposal = proposals.find((p) => p.worksOrderNo === woNo);
              expect(proposal?.materialId).toBe(board.materialId);
              expect(proposal?.problem).toBeNull();

              // The die and plates the quote needs wait on Tooling to order for the item.
              const needs = yield* sql<{ kind: string; colours: ReadonlyArray<string> }>`
                SELECT n.kind, n.colours FROM tooling_needs n JOIN specs s ON s.id = n.spec_id
                WHERE s.item_no = ${result.specNo} AND n.sales_order_no = ${result.salesOrderNo}
                  AND n.quote_id IS NOT NULL AND n.po_line_id IS NULL
                ORDER BY n.kind
              `;
              expect(needs).toEqual([
                { kind: "die", colours: [] },
                { kind: "plate", colours: ["Black", "ZZ red 186"] },
              ]);

              // The spec leads back to its quote (1.6).
              const source = yield* quotes.listQuotes({ specNo: result.specNo });
              expect(source.map((q) => [q.quoteNo, q.yourRef])).toEqual([
                [quote.quoteNo, "ZZBOX32"],
              ]);
            }),
          );
        }),
      60_000,
    );

    it.effect(
      "every quote type carries the board and what else it holds",
      () =>
        Effect.gen(function* () {
          const quotes = yield* RpcTest.makeClient(QuoteRpcs);
          const specs = yield* RpcTest.makeClient(SpecRpcs);
          const costing = yield* RpcTest.makeClient(SpecCostingRpcs);
          const grade = freshGrade();
          const mill = yield* fixtures.supplier();
          const book = yield* priceBook(grade, mill);
          const board = yield* material(`${grade} C`, [mill]);
          const millGrade = board.supplierMaterialIds[0]!;
          const b = quoteBoard(grade, book);

          const cases: ReadonlyArray<{
            readonly type: QuoteTypeId;
            readonly inputs: (d: Record<string, unknown>) => unknown;
            readonly board: boolean;
            readonly joint?: string;
            readonly dieRef?: string;
            readonly blank?: boolean;
          }> = [
            { type: "pad", inputs: (d) => withBoard({ ...d, L: 40, W: 48 }, b), board: true },
            {
              type: "tray",
              inputs: (d) => withBoard({ ...d, L: 15, W: 11, D: 3 }, b),
              board: true,
            },
            {
              type: "wrap",
              inputs: (d) => withBoard({ ...d, L: 24, W: 16, D: 6 }, b),
              board: true,
            },
            { type: "specialty", inputs: (d) => withBoard(d, b), board: true },
            {
              type: "diecut",
              inputs: (d) =>
                withBoard(
                  {
                    ...d,
                    L: 10,
                    W: 8,
                    D: 3,
                    dcShape: "mailer",
                    die: { cost: 0, number: "ZZDIE7" },
                  },
                  b,
                ),
              board: true,
              dieRef: "ZZDIE7",
            },
            {
              type: "partition",
              inputs: (d) => withBoard({ ...d, material: "board", cellType: "PAD" }, b),
              board: true,
              joint: "none",
            },
            {
              type: "partition",
              inputs: (d) => ({ ...d, material: "chip", cellType: "PAD" }),
              board: false,
              joint: "none",
            },
            { type: "sheeter", inputs: (d) => d, board: false, joint: "none" },
            { type: "lamination", inputs: (d) => withBoard(d, b), board: true },
            { type: "kitting", inputs: (d) => d, board: false, joint: "none", blank: false },
            {
              type: "custom",
              inputs: (d) => {
                const lines = Array.isArray(d.board) ? (d.board as Array<object>) : [];
                return {
                  ...d,
                  board: (lines.length > 0 ? lines.slice(0, 1) : [{}]).map((l) => ({
                    ...l,
                    // A sheet size, so the book prices the line by area.
                    sheetW: 22,
                    sheetL: 32,
                    board: b,
                  })),
                  blank: { w: 20, l: 30 },
                };
              },
              board: true,
            },
          ];

          for (const c of cases) {
            const { quote } = yield* quoteFor(c.type, (d) =>
              c.inputs(d as Record<string, unknown>),
            );
            const preview = yield* quotes.previewQuoteConversion({ quoteNo: quote.quoteNo });
            expect(preview.boardRequired, c.type).toBe(c.board);
            expect(preview.suggestedBoard, c.type).toEqual(
              c.board ? { kind: "supplier", id: millGrade } : null,
            );
            const result = yield* quotes.convertQuote({ quoteNo: quote.quoteNo });
            expect(result.salesOrderNo).toBeNull();
            const spec = yield* specs.getSpec({ specNo: result.specNo });
            // One item: a pad partition and a one-line custom quote are one piece.
            expect(preview.pieces, c.type).toEqual([]);
            expect(result.pieceSpecNos, c.type).toEqual([]);
            expect(preview.kit, c.type).toBe(c.type === "kitting");
            expect(preview.innerBoard !== null, c.type).toBe(c.type === "lamination");
            expect(spec.status, c.type).toBe("pending");
            expect(spec.supplierMaterialId, c.type).toBe(c.board ? millGrade : null);
            expect(spec.description, c.type).not.toBe("");
            expect(spec.altRef, c.type).toBe(`Quote ${quote.reference}`);
            // Its style is the quote's, and a style says its board's flute.
            expect(spec.styleId, c.type).not.toBeNull();
            if (c.board) expect(yield* styleOf(spec.styleId), c.type).toMatch(/ C$/);
            expect(spec.qtyBreaks.length, c.type).toBeGreaterThan(0);
            if (c.joint) expect(spec.joint, c.type).toBe(c.joint);
            if (c.dieRef) {
              expect(spec.dieCut, c.type).toBe(true);
              expect(spec.dieRef, c.type).toBe(c.dieRef);
            }
            if (c.blank !== false) expect(spec.blankWidth16ths, c.type).toBeGreaterThan(0);
            if (c.type === "sheeter") {
              // The 40 × 48 it starts at.
              expect([spec.width16ths, spec.length16ths]).toEqual([40 * 16, 48 * 16]);
            }
            // It keeps what it was costed from: recosted today it comes to the quoted cost, and
            // its blank and board stay (docs/quoting.md).
            const saved = yield* costing.getSpecCosting({ specNo: result.specNo });
            expect(saved, c.type).toMatchObject({ saved: true, quoteType: c.type, editable: true });
            const again = yield* costing.costSpec({
              specNo: result.specNo,
              quoteType: saved.quoteType,
              inputs: saved.inputs,
            });
            expect(
              again.qtyBreaks.map((q) => [q.quantity, q.priceEach]),
              c.type,
            ).toEqual(spec.qtyBreaks.map((q) => [q.quantity, q.priceEach]));
            for (const [i, q] of again.qtyBreaks.entries()) {
              expect(q.totalCostPer1000, c.type).toBeCloseTo(
                spec.qtyBreaks[i]!.totalCostPer1000!,
                1,
              );
            }
            expect(again, c.type).toMatchObject({
              blankWidth16ths: spec.blankWidth16ths,
              blankLength16ths: spec.blankLength16ths,
              millScores16ths: spec.millScores16ths,
              crossScores16ths: spec.crossScores16ths,
              supplierMaterialId: spec.supplierMaterialId,
            });
          }
        }).pipe(withQuoting({})),
      60_000,
    );

    it.effect(
      "every extra and every note a quote of any type carries reaches the job sheet",
      () =>
        Effect.gen(function* () {
          const quotes = yield* RpcTest.makeClient(QuoteRpcs);
          const production = yield* RpcTest.makeClient(ProductionRpcs);
          const specs = yield* RpcTest.makeClient(SpecRpcs);
          const sql = yield* SqlClient.SqlClient;
          const grade = freshGrade();
          const mill = yield* fixtures.supplier();
          const book = yield* priceBook(grade, mill);
          yield* material(`${grade} C`, [mill]);
          const b = quoteBoard(grade, book);
          const ao = yield* machine;
          // The machine a supplier's step stands on when the route names none (the first by code),
          // and the A&O, have work of their own: it is not what the supplier does.
          const own = yield* fixtures.referenceCode("operation_code", zz("OP"));
          const lent = yield* fixtures.machine(`0${zz("").slice(-5)}`);
          yield* sql`UPDATE machines SET operation_code = ${own} WHERE code IN ${sql.in([ao, lent])}`;
          type Fields = Record<string, unknown>;
          const on = (d: unknown, name: string, ...keys: ReadonlyArray<string>) => ({
            ...((d as Fields)[name] as Fields),
            ...Object.fromEntries(keys.map((key) => [key, true])),
          });
          const line = (d: unknown, name: string) =>
            ((d as Fields)[name] as Array<Fields>)[0] ?? {};

          // What each type has that the others don't, and the words it must put on the sheet. A
          // new quote type does not compile until it is here.
          const cases: Record<
            QuoteTypeId,
            {
              readonly inputs: (d: unknown) => object;
              readonly says?: ReadonlyArray<string>;
            }
          > = {
            slotted: {
              inputs: (d) => ({ machines: on(d, "machines", "jumbo"), scoreNote: "ZZ score 2 in" }),
              says: ["Extra scores: ZZ score 2 in"],
            },
            pad: {
              inputs: () => ({ L: 40, W: 48, scoreNote: "ZZ slot 3 in" }),
              says: ["Scores / slots: ZZ slot 3 in"],
            },
            tray: {
              inputs: (d) => ({
                L: 15,
                W: 11,
                D: 3,
                machines: on(d, "machines", "aopack", "jumbo"),
              }),
            },
            wrap: {
              inputs: (d) => ({
                L: 24,
                W: 16,
                D: 6,
                machines: on(d, "machines", "aopack", "jumbo"),
              }),
            },
            specialty: { inputs: (d) => ({ machines: on(d, "machines", "jumbo") }) },
            diecut: {
              inputs: () => ({
                L: 10,
                W: 8,
                D: 3,
                dcShape: "mailer",
                die: { cost: 0, number: "ZZDIE7" },
              }),
            },
            partition: {
              inputs: () => ({
                material: "chip",
                metric: true,
                mmL: 400,
                mmW: 300.5,
                mmH: 250,
                assembly: false,
                diecut: true,
                slotter: false,
              }),
              says: ["400 × 300.5 × 250 mm", "Ship knocked down"],
            },
            sheeter: { inputs: () => ({ laminate: true }), says: ["2 sheets glued face to face"] },
            lamination: { inputs: () => ({}) },
            custom_lamination: {
              inputs: () => {
                const layer = { board: b, msfOverride: null, machine: "none" };
                return {
                  blankW: 40,
                  blankL: 48,
                  layers: [layer, { ...layer, boardSupplied: true }],
                };
              },
            },
            kitting: {
              inputs: (d) => ({ lines: [{ ...line(d, "lines"), task: "ZZ fold and fill" }] }),
              says: ["ZZ fold and fill"],
            },
            custom: {
              inputs: (d) => ({
                board: [{ ...line(d, "board"), sheetW: 22, sheetL: 32, board: b }],
                blank: { w: 20, l: 30 },
              }),
            },
          };
          const extras = [
            {
              kind: "outside",
              label: "ZZ wax coating",
              cost: 0.1,
              per: "piece",
              markup: true,
              supplier: "ZZ Coater",
            },
            { kind: "bought_in", label: "ZZ handle", cost: 0.2, per: "piece", markup: true },
          ];

          // The slotted box, made first, goes in the kitted quote's kit.
          let box = "";
          const check = Effect.fn(function* (type: QuoteTypeId) {
            const c = cases[type];
            const { quote } = yield* quoteFor(type, (d) => {
              let inputs = {
                ...(withBoard(d, b) as object),
                ...c.inputs(d),
                priceExtras: extras,
              } as unknown as BaseInputs;
              for (const key of ["handholes", "band"]) {
                inputs = withExtraTick(type, inputs, key, true);
              }
              return inputs;
            });
            const result = yield* quotes.convertQuote({
              quoteNo: quote.quoteNo,
              order: { breakSeq: 1, customerOrderRef: `ZZ-${type}` },
              ...(type === "kitting"
                ? { components: [{ componentSpecNo: box as never, qtyPerKit: 1 }] }
                : {}),
            });
            if (type === "slotted") box = result.specNo;
            const items = [result.specNo, ...result.pieceSpecNos];
            const jobs = yield* sql<{ woNo: number; piece: boolean }>`
              SELECT w.wo_no AS "woNo", s.item_no <> ${result.specNo} AS piece
              FROM works_orders w JOIN parts p ON p.id = w.part_id
              JOIN spec_versions v ON v.id = p.spec_version_id JOIN specs s ON s.id = v.spec_id
              WHERE s.item_no IN ${sql.in(items)}
              ORDER BY piece, w.wo_no
            `;
            expect(jobs.length, type).toBe(items.length);
            const sheet = yield* production.getJobSheet({ woNo: jobs[0]!.woNo });
            const notes = sheet.jobNotes;
            for (const words of [
              "Count and band",
              "ZZ handle",
              "ZZ wax coating",
              ...(c.says ?? []),
            ]) {
              expect(notes, `${type}: ${words}`).toContain(words);
            }
            for (const job of jobs) {
              const its = yield* production.getJobSheet({ woNo: job.woNo });
              expect(its.handHoles, type).toBe("full_cut");
            }
            // Board the customer sends is named once, whichever sheet it is on.
            const supplied = yield* Effect.forEach(jobs, (job) =>
              Effect.map(
                production.getJobSheet({ woNo: job.woNo }),
                (its) => its.jobNotes.split(CUSTOMER_BOARD_TEXT).length - 1,
              ),
            );
            expect(
              supplied.filter((n) => n > 0),
              type,
            ).toEqual(type === "custom_lamination" ? [1] : []);
            // A supplier's step says what the work is, and comes once the product is made.
            const steps = sheet.operations.map((op) => op.outsideProcess);
            expect(steps, type).toContain("ZZ wax coating");
            expect(steps.indexOf("ZZ wax coating"), type).toBe(steps.length - 1);
            // The machine it stands on has an operation, which is not printed for the supplier's.
            const last = sheet.operations.at(-1)!;
            const [stands] = yield* sql<{ does: string | null }>`
              SELECT operation_code AS does FROM machines WHERE code = ${last.machineCode}
            `;
            expect(stands?.does, type).toBe(own);
            expect([last.operationCode, last.operationDescription], type).toEqual([null, ""]);
            // The item's page names it too.
            const item = yield* specs.getSpec({ specNo: result.specNo });
            expect(item.route.at(-1)?.outsideProcess, type).toBe("ZZ wax coating");
            if (type === "tray" || type === "wrap") {
              expect(sheet.operations[0]!.machineCode, type).toBe(ao);
            }
          });
          yield* Effect.forEach(QuoteTypeIds.literals, check).pipe(withQuoting({ aopack: ao }));
        }),
      120_000,
    );

    it.effect(
      "takes the board from the supplier Auto priced it at, or says it is another's",
      () =>
        Effect.gen(function* () {
          const quotes = yield* RpcTest.makeClient(QuoteRpcs);
          const specs = yield* RpcTest.makeClient(SpecRpcs);
          const [grade, unlisted] = [freshGrade(), freshGrade()];
          const other = yield* fixtures.supplier();
          const mill = yield* fixtures.supplier();
          yield* priceBook(grade, mill);
          yield* priceBook(unlisted, mill);
          const sql = yield* SqlClient.SqlClient;
          yield* sql`UPDATE suppliers SET name = 'ZZ Priced Mill' WHERE code = ${mill}`;
          // The other supplier is first on the board list, and has no price for either.
          const both = yield* material(`${grade} C`, [other, mill]);
          const theirs = yield* material(`${unlisted} C`, [other]);
          const quoted = (key: string) =>
            quoteFor("slotted", (d) => ({ ...(d as object), board: quoteBoard(key, "auto") }));

          const { quote } = yield* quoted(grade);
          const preview = yield* quotes.previewQuoteConversion({ quoteNo: quote.quoteNo });
          expect(preview.suggestedBoard?.id).toBe(both.supplierMaterialIds[1]);
          expect(preview.pricedBy[0]).toMatchObject({ seq: 1, supplierCode: mill });
          const { specNo } = yield* quotes.convertQuote({ quoteNo: quote.quoteNo });
          expect((yield* specs.getSpec({ specNo })).supplierMaterialId).toBe(
            both.supplierMaterialIds[1],
          );

          const second = yield* quoted(unlisted);
          const said = yield* quotes.previewQuoteConversion({ quoteNo: second.quote.quoteNo });
          expect(said.suggestedBoard?.id).toBe(theirs.supplierMaterialIds[0]);
          // The board is another supplier's than the one priced, which the dialog can tell.
          // It names the supplier, not what their price book is called.
          expect(said.pricedBy[0]).toMatchObject({
            supplier: "ZZ Priced Mill",
            supplierCode: mill,
            suggestedBoard: said.suggestedBoard,
          });
        }).pipe(withQuoting({})),
      60_000,
    );

    it.effect(
      "buys the board from whoever priced the quantity ordered, and owns up to a price list with no supplier",
      () =>
        Effect.gen(function* () {
          const quotes = yield* RpcTest.makeClient(QuoteRpcs);
          const specs = yield* RpcTest.makeClient(SpecRpcs);
          const [grade, loose] = [freshGrade(), freshGrade()];
          const [few, many] = [yield* fixtures.supplier(), yield* fixtures.supplier()];
          // One is cheaper for a little board, the other from 20 MSF.
          yield* priceBook(grade, few);
          yield* priceBook(grade, many, [
            [0, 150],
            [20, 60],
          ]);
          const board = yield* material(`${grade} C`, [few, many]);
          const quoted = (key: string) =>
            quoteFor("slotted", (d) => ({
              ...(d as object),
              board: quoteBoard(key, "auto"),
              columns: { mode: "qty", values: [500, 20000] },
            }));
          const { quote } = yield* quoted(grade);
          const { pricedBy } = yield* quotes.previewQuoteConversion({ quoteNo: quote.quoteNo });
          expect(pricedBy.map((p) => [p.seq, p.supplierCode, p.suggestedBoard?.id])).toEqual([
            [1, few, board.supplierMaterialIds[0]],
            [2, many, board.supplierMaterialIds[1]],
          ]);
          const { specNo } = yield* quotes.convertQuote({
            quoteNo: quote.quoteNo,
            order: { breakSeq: 2, customerOrderRef: "ZZ-PO" },
          });
          expect((yield* specs.getSpec({ specNo })).supplierMaterialId).toBe(
            board.supplierMaterialIds[1],
          );

          const book = yield* priceBook(loose, null);
          yield* material(`${loose} C`, [few]);
          const other = yield* quoted(loose);
          const about = yield* quotes.previewQuoteConversion({ quoteNo: other.quote.quoteNo });
          expect(about.pricedBy[0]).toMatchObject({
            supplier: `ZZ book ${book}`,
            supplierCode: null,
          });
        }).pipe(withQuoting({})),
      60_000,
    );

    it.effect(
      "a kit's parts cost what their own quotes say at each quantity",
      () =>
        Effect.gen(function* () {
          const quotes = yield* RpcTest.makeClient(QuoteRpcs);
          const { quote } = yield* quoteFor("partition", (d) => ({
            ...(d as object),
            columns: { mode: "qty", values: [500, 5000] },
          }));
          const costs = quotes.getKitPartCosts({
            itemNos: [],
            partIds: [],
            quoteNos: [quote.quoteNo],
          });
          const [part] = yield* costs;
          expect(part).toMatchObject({ quoteNo: quote.quoteNo, itemNo: null, partId: null });
          const columns = (
            quote.results as unknown as {
              readonly columns: ReadonlyArray<{ readonly costPerPc: number }>;
            }
          ).columns;
          expect(part!.costs.map((c) => c.qty)).toEqual([500, 5000]);
          part!.costs.forEach((c, i) => {
            expect(c.cost).toBeCloseTo(columns[i]!.costPerPc, 3);
          });
          expect(part!.costs[0]!.cost).toBeGreaterThan(part!.costs[1]!.cost);
          // What it costs is for those who see costs, or price quotes.
          const [barred] = yield* costs.pipe(asRoles(["readonly"]));
          expect(barred?.costs ?? []).toEqual([]);
        }).pipe(withQuoting({})),
      60_000,
    );

    it.effect(
      "asks for the board when no RL One board matches the quote's",
      () =>
        Effect.gen(function* () {
          const quotes = yield* RpcTest.makeClient(QuoteRpcs);
          const specs = yield* RpcTest.makeClient(SpecRpcs);
          const grade = freshGrade();
          const mill = yield* fixtures.supplier();
          const book = yield* priceBook(grade, mill);
          // A grade RL One does not stock under that name: the buyer picks this one.
          const picked = yield* material(`${zz("G")} special`, [mill]);
          const { quote } = yield* quoteFor("slotted", (d) => ({
            ...(d as object),
            board: quoteBoard(grade, book),
          }));
          const preview = yield* quotes.previewQuoteConversion({ quoteNo: quote.quoteNo });
          expect(preview.boardRequired).toBe(true);
          expect(preview.suggestedBoard).toBeNull();
          expect(preview.boards.some((x) => x.matches)).toBe(false);
          expect(preview.boards.map((x) => x.id)).toContain(picked.supplierMaterialIds[0]);

          const refused = yield* quotes.convertQuote({ quoteNo: quote.quoteNo }).pipe(Effect.flip);
          expect(refused._tag).toBe("ValidationFailed");
          expect(String((refused as { message?: string }).message)).toContain("Pick the board");
          const both = yield* quotes
            .convertQuote({ quoteNo: quote.quoteNo, supplierMaterialId: 1, stockBoardPartId: 1 })
            .pipe(Effect.flip);
          expect(both._tag).toBe("ValidationFailed");

          const result = yield* quotes.convertQuote({
            quoteNo: quote.quoteNo,
            supplierMaterialId: picked.supplierMaterialIds[0]!,
            styleId: null,
            palletQty: 120,
            deliveryAddressId: null,
          });
          const spec = yield* specs.getSpec({ specNo: result.specNo });
          expect(spec.supplierMaterialId).toBe(picked.supplierMaterialIds[0]);
          expect(spec.styleId).toBeNull();
          expect(spec.palletQty).toBe(120);
          expect(spec.deliveryAddressId).toBeNull();
        }).pipe(withQuoting({})),
      60_000,
    );

    it.effect(
      "cuts a pad from the stock board of the sheet size it was quoted on",
      () =>
        Effect.gen(function* () {
          const quotes = yield* RpcTest.makeClient(QuoteRpcs);
          const specs = yield* RpcTest.makeClient(SpecRpcs);
          const grade = freshGrade();
          const mill = yield* fixtures.supplier();
          const book = yield* priceBook(grade, mill);
          yield* material(`${grade} C`, [mill]);
          // The same grade in another spelling: material grades are unique text.
          const sheet = yield* fixtures.boardPart(`${grade.replace("ECT", "ECT ")} C`, 768, 1280);
          const { quote } = yield* quoteFor("pad", (d) => ({
            ...(d as object),
            L: 24,
            W: 20,
            board: quoteBoard(grade, book),
            padSheet: { mode: "stock", stockW: 48, stockL: 80 },
          }));
          const preview = yield* quotes.previewQuoteConversion({ quoteNo: quote.quoteNo });
          expect(preview.suggestedBoard).toEqual({ kind: "stock", id: sheet.partId });
          const result = yield* quotes.convertQuote({ quoteNo: quote.quoteNo });
          const spec = yield* specs.getSpec({ specNo: result.specNo });
          expect(spec.stockBoardPartId).toBe(sheet.partId);
          expect(spec.supplierMaterialId).toBeNull();
          expect(spec.joint).toBe("none");
        }).pipe(withQuoting({})),
      60_000,
    );

    it.effect(
      "cuts a slotted box from the stock sheet it was quoted on",
      () =>
        Effect.gen(function* () {
          const quotes = yield* RpcTest.makeClient(QuoteRpcs);
          const specs = yield* RpcTest.makeClient(SpecRpcs);
          const ect = 100000 + Math.floor(Math.random() * 899999);
          const mill = yield* fixtures.supplier();
          yield* material(`ECT ${ect} C KRAFT`, [mill]);
          const sheet = yield* fixtures.boardPart(`ECT ${ect} C`, 768, 1536);
          const { quote } = yield* quoteFor("slotted", (d) => ({
            ...(d as object),
            msfOverride: 100,
            board: {
              wall: "SW",
              flute: "C",
              grade: `ECT${ect}`,
              liner: "kraft",
              upgrades: {},
              supplier: "auto",
            },
            orderSheets: [
              { auto: false, stock: true, sheetW: 48, sheetL: 96, up: 1, oversPct: null },
            ],
          }));
          const result = yield* quotes.convertQuote({ quoteNo: quote.quoteNo });
          const spec = yield* specs.getSpec({ specNo: result.specNo });
          expect(spec.stockBoardPartId).toBe(sheet.partId);
          expect(spec.supplierMaterialId).toBeNull();
        }).pipe(withQuoting({})),
      60_000,
    );

    it.effect(
      "cuts a hex pad from the hex stock sheet the quote was priced from",
      () =>
        Effect.gen(function* () {
          const quotes = yield* RpcTest.makeClient(QuoteRpcs);
          const specs = yield* RpcTest.makeClient(SpecRpcs);
          const thickness = 100000 + Math.floor(Math.random() * 899999);
          const mill = yield* fixtures.supplier();
          yield* material(`HEX ${thickness}.0 KRAFT`, [mill]);
          const sheet = yield* fixtures.boardPart(`HEX ${thickness} Kraft`, 768, 1536);
          const { quote } = yield* quoteFor("pad", (d) => ({
            ...(d as object),
            L: 24,
            W: 16,
            board: {
              wall: "SW",
              flute: "HC",
              grade: `HEX${thickness}`,
              liner: "kraft",
              upgrades: {},
              supplier: "auto",
              custom: { perMSF: 500, supplierName: "", stockPartNo: "ZZ-HEX" },
            },
            padSheet: { mode: "stock", stockW: 48, stockL: 96 },
          }));
          const result = yield* quotes.convertQuote({ quoteNo: quote.quoteNo });
          const spec = yield* specs.getSpec({ specNo: result.specNo });
          expect(spec.stockBoardPartId).toBe(sheet.partId);
          expect(spec.supplierMaterialId).toBeNull();
        }).pipe(withQuoting({})),
      60_000,
    );

    it.effect(
      "a custom quote's print, die, outside step, tooling and pallet go on its item, and its job to Board decisions",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const quotes = yield* RpcTest.makeClient(QuoteRpcs);
          const specs = yield* RpcTest.makeClient(SpecRpcs);
          const orders = yield* RpcTest.makeClient(SalesOrderRpcs);
          const grade = freshGrade();
          const mill = yield* fixtures.supplier();
          const book = yield* priceBook(grade, mill);
          yield* material(`${grade} C`, [mill]);
          const press = yield* machine;
          const process = zz("P");
          const pallet = zz("PT");
          // A size nothing else on this database has.
          const side = 1000 + Math.floor(Math.random() * 100_000);
          yield* sql`
            INSERT INTO reference_codes (kind, code, description)
            VALUES ('outside_process', ${process}, 'ZZ litho print'),
                   ('pallet_type', ${pallet}, ${`ZZ ${side} x 40`})
          `;
          yield* sql`
            INSERT INTO quoting_rates (rates_key, value)
            VALUES ('custom', ${JSON.stringify({
              workcenters: [
                {
                  key: "zzout",
                  name: "ZZ outside print",
                  kind: "outside",
                  ratePerHr: 100,
                  crew: 1,
                  defaultSetupMin: 10,
                  defaultRunPerHr: 1000,
                  unitLabel: "sheets",
                  active: true,
                  machineCode: press,
                  outsideProcessCode: process,
                },
              ],
            })}::jsonb)
            ON CONFLICT (rates_key) DO UPDATE SET value = excluded.value
          `;
          const inputs = (d: unknown) => ({
            ...(d as object),
            columns: { mode: "qty", values: [500, 1000] },
            blank: { w: 20, l: 30 },
            board: [
              {
                desc: "ZZ box",
                board: quoteBoard(grade, book),
                sheetW: 22,
                sheetL: 32,
                outs: 1,
                piecesPerUnit: 1,
                costPerSheet: null,
                msfOverride: null,
              },
            ],
            ops: [
              {
                workcenterId: "zzout",
                desc: "ZZ print",
                setupMin: 10,
                runPerHr: 1000,
                basis: "sheets",
                boardIdx: null,
                crew: null,
              },
            ],
            tooling: [
              { desc: "Printing plates", cost: 120, billing: "separate" },
              { desc: "Cutting die", cost: 300, billing: "separate" },
            ],
            print: {
              inks: [
                { name: "Black", kind: "stock" },
                { name: "ZZ Blue", kind: "custom" },
              ],
            },
            piecesPerPallet: 480,
          });
          const { quote } = yield* quoteFor("custom", inputs);
          expect(quote.breaks[0]!.unitPrice).toBeGreaterThan(0);
          yield* quotes.saveQuote({
            quoteNo: quote.quoteNo,
            copy: { palletSize: `40 × ${side}` },
          });
          const preview = yield* quotes.previewQuoteConversion({ quoteNo: quote.quoteNo });
          expect(preview).toMatchObject({
            palletQty: 480,
            suggestedPalletType: pallet,
            chargedTooling: { die: true, plates: true },
            colours: 2,
          });

          const result = yield* quotes.convertQuote({
            quoteNo: quote.quoteNo,
            order: { breakSeq: 1, sendForBoardDecision: true },
          });
          const spec = yield* specs.getSpec({ specNo: result.specNo });
          expect(spec).toMatchObject({
            palletQty: 480,
            palletTypeCode: pallet,
            colours: ["Black", "ZZ Blue"],
          });
          const steps = yield* sql`
            SELECT r.machine_code AS machine, r.outside_process_code AS process
            FROM spec_route_ops r JOIN spec_versions v ON v.id = r.spec_version_id
            JOIN specs s ON s.id = v.spec_id WHERE s.item_no = ${result.specNo}
          `;
          expect(steps).toEqual([{ machine: press, process }]);
          // Neither was ticked on the quote: a price is enough to buy it.
          const needs = yield* sql`
            SELECT n.kind, n.colours, n.charge::float8 AS charge
            FROM tooling_needs n JOIN specs s ON s.id = n.spec_id
            WHERE s.item_no = ${result.specNo} ORDER BY n.kind
          `;
          expect(needs).toEqual([
            { kind: "die", colours: [], charge: 300 },
            { kind: "plate", colours: ["Black", "ZZ Blue"], charge: 120 },
          ]);
          const order = yield* orders.getSalesOrder({ orderNo: result.salesOrderNo! });
          const decisions = yield* sql`
            SELECT d.status FROM board_decisions d JOIN works_orders w ON w.wo_no = d.wo_no
            WHERE w.sales_order_line_id = ${order.lines[0]!.id}
          `;
          expect(decisions).toEqual([{ status: "awaiting_decision" }]);

          // A die there already is, is not made again, and nothing is sent that wasn't asked for.
          const again = yield* quoteFor("custom", inputs);
          const second = yield* quotes.convertQuote({
            quoteNo: again.quote.quoteNo,
            dieRef: "ZZDIE9",
            newTooling: { newDie: false, newPlates: true },
            palletTypeCode: null,
            order: { breakSeq: 1 },
          });
          const other = yield* specs.getSpec({ specNo: second.specNo });
          expect(other).toMatchObject({ dieRef: "ZZDIE9", palletTypeCode: null });
          const made = yield* sql`
            SELECT n.kind FROM tooling_needs n JOIN specs s ON s.id = n.spec_id
            WHERE s.item_no = ${second.specNo}
          `;
          expect(made).toEqual([{ kind: "plate" }]);
          const sent = yield* sql`
            SELECT 1 FROM board_decisions d JOIN works_orders w ON w.wo_no = d.wo_no
            JOIN sales_order_lines l ON l.id = w.sales_order_line_id
            WHERE l.order_no = ${second.salesOrderNo}
          `;
          expect(sent).toEqual([]);
        }).pipe(withQuoting({}), rolledBack),
      60_000,
    );

    it.effect(
      "a new die that has its number is on the item and still to order, on board with both liners upgraded",
      () =>
        rolledBack(
          Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient;
            const quotes = yield* RpcTest.makeClient(QuoteRpcs);
            const specs = yield* RpcTest.makeClient(SpecRpcs);
            const grade = freshGrade();
            const mill = yield* fixtures.supplier();
            const book = yield* priceBook(grade, mill);
            const adder = {
              id: "k42",
              label: "ZZ kraft 35K → 42K (per liner)",
              on: "extra",
              perMSF: 2.5,
              from: "35K",
              to: "42K",
              pos: "any",
            };
            yield* sql`
              UPDATE board_price_books
              SET body = jsonb_set(
                jsonb_set(body, '{adders}', ${JSON.stringify([adder])}::jsonb),
                '{grades,0,combo}', '"35K-23M-35K"')
              WHERE code = ${book}
            `;
            yield* material(`${grade} C`, [mill]);
            const convertOn = (extra: object) =>
              Effect.gen(function* () {
                const { quote } = yield* quoteFor("diecut", (d) =>
                  withBoard(
                    {
                      ...(d as object),
                      L: 10,
                      W: 8,
                      D: 3,
                      dcShape: "mailer",
                      columns: { mode: "qty", values: [1000] },
                      die: { cost: 350, number: "ZZDIE8" },
                    },
                    { ...quoteBoard(grade, book), extras: ["k42"], ...extra },
                  ),
                );
                const { specNo } = yield* quotes.convertQuote({ quoteNo: quote.quoteNo });
                return { quote, spec: yield* specs.getSpec({ specNo }) };
              });
            const { quote, spec } = yield* convertOn({
              linerUpgrades: { k42: ["outside", "inside"] },
            });
            expect(quote.results).toMatchObject({
              columns: [{ values: { perMSF: 105 } }],
              oneTime: expect.arrayContaining([
                expect.objectContaining({ kind: "die", amount: 350 }),
              ]),
            });
            expect(spec.dieRef).toBe("ZZDIE8");
            const needs = yield* sql`
              SELECT n.kind, n.charge::float8 AS charge
              FROM tooling_needs n JOIN specs s ON s.id = n.spec_id
              WHERE s.item_no = ${spec.specNo}
            `;
            expect(needs).toEqual([{ kind: "die", charge: 350 }]);
            // The board order and the job sheet print the item's own combination: both liners.
            expect(spec.boardCombination?.plies.map((p) => p.weightLbs)).toEqual([42, 23, 42]);

            const once = yield* convertOn({});
            expect(once.quote.results).toMatchObject({ columns: [{ values: { perMSF: 102.5 } }] });
            expect(once.spec.boardCombination).toMatchObject({
              note: "one 35K liner upgraded to 42K",
            });
          }).pipe(withQuoting({})),
        ),
      60_000,
    );

    it.effect(
      "an old quote's item says where it came from, with its letter's prices and files",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const quotes = yield* RpcTest.makeClient(QuoteRpcs);
          const specs = yield* RpcTest.makeClient(SpecRpcs);
          const grade = freshGrade();
          const mill = yield* fixtures.supplier();
          const book = yield* priceBook(grade, mill);
          yield* material(`${grade} C`, [mill]);
          const customerCode = yield* fixtures.customer();
          const sourceFile = "04 Quotes/Z/ZZ/ZZ1 Docket.xlsx";
          const quote = yield* quotes.createQuote({
            quoteType: "slotted",
            customerCode: customerCode as never,
            inputs: { L: 10, W: 8, D: 6, board: quoteBoard(grade, book) },
            aiConversion: { sourceFile, confidence: "high", notes: "ZZ note" },
          });
          const quoteId = yield* firstId(
            sql`SELECT id FROM quotes WHERE quote_no = ${quote.quoteNo}`,
          );
          yield* sql`
            INSERT INTO spec_price_history (quote_id, priced_on, quantity, price)
            VALUES (${quoteId}, '2026-05-06', 500, 1.2345)
          `;
          yield* sql`
            INSERT INTO attachments (quote_id, file_name, content_type, size_bytes, content,
                                     original_quote, source_path)
            VALUES (${quoteId}, 'ZZ1 Docket.xlsx', 'application/zip', 2, '\\x5a5a'::bytea, true,
                    ${sourceFile}),
                   (${quoteId}, 'ZZ email.pdf', 'application/pdf', 2, '\\x5a5a'::bytea, false, NULL),
                   (${quoteId}, 'ZZ artwork.png', 'image/png', 2, '\\x5a5a'::bytea, false, NULL)
          `;
          yield* quotes.markQuoteAiReviewed({ quoteNo: quote.quoteNo });
          const { specNo } = yield* quotes.convertQuote({ quoteNo: quote.quoteNo });
          expect(specNo).toBe(quote.reference);

          const spec = yield* specs.getSpec({ specNo });
          expect(spec.aiConversion).toMatchObject({ sourceFile, notes: "ZZ note" });
          // Checked as a quote, so the item doesn't wait for a second check.
          expect(spec.aiConversion?.reviewedAt).toBeInstanceOf(Date);
          expect(spec.priceHistory.map((h) => [h.pricedOn, h.quantity, h.price])).toEqual([
            ["2026-05-06", 500, 1.2345],
          ]);
          const files = yield* sql<{ name: string; originalQuote: boolean }>`
            SELECT a.file_name AS name, a.original_quote AS "originalQuote"
            FROM attachments a JOIN specs s ON s.id = a.spec_id WHERE s.item_no = ${specNo}
            ORDER BY a.file_name COLLATE "C"
          `;
          // Artwork is the shop floor's too; a letter or an email can show prices.
          expect(files).toEqual([
            { name: "ZZ artwork.png", originalQuote: false },
            { name: "ZZ email.pdf", originalQuote: true },
            { name: "ZZ1 Docket.xlsx", originalQuote: true },
          ]);
          // The quote keeps its own.
          const after = yield* quotes.getQuote({ quoteNo: quote.quoteNo });
          expect(after.priceHistory).toHaveLength(1);
        }).pipe(withQuoting({})),
      60_000,
    );

    it.effect(
      "a bought-in product gets a bought-in item and an order line with no job",
      () =>
        Effect.gen(function* () {
          const quotes = yield* RpcTest.makeClient(QuoteRpcs);
          const specs = yield* RpcTest.makeClient(SpecRpcs);
          const orders = yield* RpcTest.makeClient(SalesOrderRpcs);
          const grade = freshGrade();
          const mill = yield* fixtures.supplier();
          const book = yield* priceBook(grade, mill);
          const { quote } = yield* quoteFor("slotted", (d) => ({
            ...(d as object),
            board: quoteBoard(grade, book),
          }));
          // No board matches, but a bought-in product needs none.
          const result = yield* quotes.convertQuote({
            quoteNo: quote.quoteNo,
            boughtIn: "receive_to_stock",
            order: { breakSeq: 1 },
          });
          const spec = yield* specs.getSpec({ specNo: result.specNo });
          expect(spec.boughtIn).toBe(true);
          expect(spec.boughtInType).toBe("receive_to_stock");
          expect(spec.supplierMaterialId).toBeNull();
          expect(spec.route).toEqual([]);
          const order = yield* orders.getSalesOrder({ orderNo: result.salesOrderNo! });
          expect(order.lines[0]?.orderType).toBe("bought_in");
          expect(order.lines[0]?.worksOrderNo).toBeNull();
        }).pipe(withQuoting({})),
      60_000,
    );

    it.effect(
      "a US$ account's order is priced at the quote's US$ price, at the quote's own divisor",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const quotes = yield* RpcTest.makeClient(QuoteRpcs);
          const specs = yield* RpcTest.makeClient(SpecRpcs);
          const orders = yield* RpcTest.makeClient(SalesOrderRpcs);
          const grade = freshGrade();
          const mill = yield* fixtures.supplier();
          const book = yield* priceBook(grade, mill);
          // The quote is priced, and keeps its rates, while Setup's divisor is 1.25.
          yield* sql`
            UPDATE quoting_settings SET value = value || '{"usdSell": 1.25}'::jsonb WHERE id = 1
          `;
          const { quote, customerCode } = yield* quoteFor("slotted", (d) => ({
            ...(d as object),
            board: quoteBoard(grade, book),
          }));
          yield* sql`UPDATE customers SET currency_code = 'USD' WHERE code = ${customerCode}`;
          // Setup's divisor moves before the order: the order still takes the quote's.
          yield* sql`
            UPDATE quoting_settings SET value = value || '{"usdSell": 1.4}'::jsonb WHERE id = 1
          `;
          const result = yield* quotes.convertQuote({
            quoteNo: quote.quoteNo,
            boughtIn: "receive_to_stock",
            order: { breakSeq: 1 },
          });
          const spec = yield* specs.getSpec({ specNo: result.specNo });
          const order = yield* orders.getSalesOrder({ orderNo: result.salesOrderNo! });
          expect(order).toMatchObject({ currencyCode: "USD", exchangeRate: 1.25 });
          // The item keeps the Canadian dollar break; the order line has it ÷ 1.25, rounded
          // as the customer's copy of the quote rounds US$ prices.
          const cad = spec.qtyBreaks[0]!.priceEach!;
          const line = order.lines[0]!;
          expect(line.currencyCode).toBe("USD");
          expect(line.lineValue! / line.quantity).toBeCloseTo(roundUnitPrice(cad / 1.25), 3);
        }).pipe(withQuoting({})),
      60_000,
    );

    it.effect(
      "takes few trips to the database, each of which is 60 ms from the worker",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const quotes = yield* RpcTest.makeClient(QuoteRpcs);
          const grade = freshGrade();
          const mill = yield* fixtures.supplier();
          const book = yield* priceBook(grade, mill);
          yield* material(`${grade} C`, [mill]);
          yield* withQuoting({ gluing: yield* machine })(
            Effect.gen(function* () {
              const { quote } = yield* quoteFor("slotted", (d) => ({
                ...(d as object),
                board: quoteBoard(grade, book),
                machines: { gluing: true },
              }));
              const { result, trips, statements } = yield* countTrips(sql)(
                quotes.convertQuote({ quoteNo: quote.quoteNo, order: { breakSeq: 1 } }),
              );
              expect(result.salesOrderNo).not.toBeNull();
              // 109 statements, savepoints aside, each took a trip of its own before `fewerTrips`.
              expect(statements).toBeGreaterThan(90);
              expect(trips).toBeLessThanOrEqual(48);
            }),
          );
        }),
      60_000,
    );

    it.effect(
      "an order for a quantity quoted at the minimum comes to the minimum, in either currency",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const quotes = yield* RpcTest.makeClient(QuoteRpcs);
          const orders = yield* RpcTest.makeClient(SalesOrderRpcs);
          const grade = freshGrade();
          const book = yield* priceBook(grade, yield* fixtures.supplier());
          yield* sql`
            UPDATE quoting_settings
            SET value = value || '{"usdSell": 1.32, "minBreakValue": 1000001}'::jsonb WHERE id = 1
          `;
          // 4 decimals each would leave 160,000 dollars out, so they are one lot.
          for (const [currencyCode, amount, breakSeq, priceUnitCode] of [
            ["CAD", 1_000_001, 1, "EAC"],
            ["CAD", 1_000_001, 2, "LOT"],
            ["USD", 757_576.52, 1, "EAC"],
            ["USD", 757_576.52, 2, "LOT"],
          ] as const) {
            const { quote, customerCode } = yield* quoteFor("slotted", (d) => ({
              ...(d as object),
              board: quoteBoard(grade, book),
              columns: { mode: "qty", values: [500, 160_000] },
            }));
            expect(quote.breaks.map((b) => [b.total, b.atMinimum])).toEqual([
              [1_000_001, true],
              [1_000_001, true],
            ]);
            yield* sql`
              UPDATE customers SET currency_code = ${currencyCode} WHERE code = ${customerCode}
            `;
            const { salesOrderNo } = yield* quotes.convertQuote({
              quoteNo: quote.quoteNo,
              boughtIn: "receive_to_stock",
              order: { breakSeq },
            });
            const line = (yield* orders.getSalesOrder({ orderNo: salesOrderNo! })).lines[0]!;
            expect(line).toMatchObject({ currencyCode, priceUnitCode });
            const off = Math.abs(line.lineValue! - amount);
            expect(off).toBeLessThanOrEqual(priceUnitCode === "LOT" ? 0 : 0.05);
          }
        }).pipe(withQuoting({})),
      60_000,
    );

    it.effect(
      "an account on stop gets its item but no order",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const quotes = yield* RpcTest.makeClient(QuoteRpcs);
          const { quote, customerCode } = yield* quoteFor("kitting", (d) => d);
          yield* sql`UPDATE customers SET credit_status = 'on_stop' WHERE code = ${customerCode}`;
          const result = yield* quotes.convertQuote({ quoteNo: quote.quoteNo });
          expect(result.salesOrderNo).toBeNull();
        }).pipe(withQuoting({})),
      60_000,
    );

    it.effect(
      "a kitted quote becomes a kit of the components the dialog names, and is ordered",
      () =>
        Effect.gen(function* () {
          const quotes = yield* RpcTest.makeClient(QuoteRpcs);
          const specs = yield* RpcTest.makeClient(SpecRpcs);
          const orders = yield* RpcTest.makeClient(SalesOrderRpcs);
          const kits = yield* RpcTest.makeClient(KitRpcs);
          const { quote, customerCode } = yield* quoteFor("kitting", (d) => ({
            ...(d as object),
            desc: "ZZ box and two pads",
            columns: { mode: "qty", values: [100, 500] },
          }));
          const box = yield* fixtures.spec(customerCode);
          const pad = yield* fixtures.spec(customerCode);
          const preview = yield* quotes.previewQuoteConversion({ quoteNo: quote.quoteNo });
          expect(preview.kit).toBe(true);
          expect(preview.pieces).toEqual([]);

          // A kit is ordered with its components: none named is refused.
          const bare = yield* quotes
            .convertQuote({ quoteNo: quote.quoteNo, order: { breakSeq: 1 } })
            .pipe(Effect.flip);
          expect(bare._tag).toBe("ValidationFailed");
          expect(String((bare as { message?: string }).message)).toContain("components");

          const result = yield* quotes.convertQuote({
            quoteNo: quote.quoteNo,
            components: [
              { componentSpecNo: box.specNo as never, qtyPerKit: 1 },
              { componentSpecNo: pad.specNo as never, qtyPerKit: 2, notes: "ZZ top and bottom" },
            ],
            order: { breakSeq: 1 },
          });
          const spec = yield* specs.getSpec({ specNo: result.specNo });
          expect(spec.status).toBe("live");
          const kit = yield* kits.getSpecKit({ specNo: result.specNo });
          expect(kit.components.map((c) => [c.specNo, c.qtyPerKit])).toEqual([
            [box.specNo, 1],
            [pad.specNo, 2],
          ]);

          // The order's line is the kit job, with a job for each component.
          const [progress] = yield* kits.listOrderKits({ orderNo: result.salesOrderNo! });
          expect(progress?.quantity).toBe(100);
          expect(progress?.components.map((c) => c.requiredQty)).toEqual([100, 200]);
          const order = yield* orders.getSalesOrder({ orderNo: result.salesOrderNo! });
          expect(order.lines[0]?.worksOrderNo).toBe(progress!.woNo);
        }).pipe(withQuoting({})),
      60_000,
    );

    it.effect(
      "a kit converted without an order takes bought-in parts and can then be approved",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const quotes = yield* RpcTest.makeClient(QuoteRpcs);
          const specs = yield* RpcTest.makeClient(SpecRpcs);
          const kits = yield* RpcTest.makeClient(KitRpcs);
          const { quote, customerCode } = yield* quoteFor("kitting", (d) => d);
          const box = yield* fixtures.spec(customerCode);
          const supplier = yield* fixtures.supplier();
          const partId = yield* firstId(sql`
            INSERT INTO parts (part_no, kind, description)
            VALUES (${zz("P")}, 'other', 'ZZ foam insert') RETURNING id
          `);
          const result = yield* quotes.convertQuote({
            quoteNo: quote.quoteNo,
            components: [
              { componentSpecNo: box.specNo as never, qtyPerKit: 1 },
              {
                componentPartId: partId,
                qtyPerKit: 4,
                supplierCode: supplier as never,
                unitCost: 0.25,
              },
            ],
          });
          expect(result.salesOrderNo).toBeNull();
          const kit = yield* kits.getSpecKit({ specNo: result.specNo });
          expect(kit.components.map((c) => [c.specNo, c.partId, c.qtyPerKit])).toEqual([
            [box.specNo, null, 1],
            [null, partId, 4],
          ]);
          // A kit with its components is approved like any item.
          const approved = yield* specs.setSpecStatus({
            specNo: result.specNo,
            status: "approved",
          });
          expect(approved.status).toBe("approved");

          // Components belong to a kitted quote only.
          const other = yield* quoteFor("sheeter", (d) => d);
          const refused = yield* quotes
            .convertQuote({
              quoteNo: other.quote.quoteNo,
              components: [{ componentSpecNo: box.specNo as never, qtyPerKit: 1 }],
            })
            .pipe(Effect.flip);
          expect(refused._tag).toBe("ValidationFailed");
        }).pipe(withQuoting({})),
      60_000,
    );

    it.effect(
      "a partition cut separately is one item: long pieces its blank, short pieces component 2, each on Board to order",
      () =>
        Effect.gen(function* () {
          const quotes = yield* RpcTest.makeClient(QuoteRpcs);
          const specs = yield* RpcTest.makeClient(SpecRpcs);
          const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
          const production = yield* RpcTest.makeClient(ProductionRpcs);
          const grade = freshGrade();
          const mill = yield* fixtures.supplier();
          const book = yield* priceBook(grade, mill);
          const board = yield* material(`${grade} C`, [mill]);
          const millGrade = board.supplierMaterialIds[0]!;
          // Trello card 121's example: a 12 × 10 × 10, 12 cell, die cut separately on custom
          // sheets, the long pieces 6 out and the short pieces 8 out.
          const { quote } = yield* quoteFor("partition", (d) => {
            const defaults = d as { sheet: object; cutting: object };
            return withBoard(
              {
                ...(d as object),
                material: "board",
                cellType: "12 cell - 3 x 4",
                L: 12,
                W: 10,
                H: 10,
                columns: { mode: "qty", values: [1000] },
                sheet: { ...defaults.sheet, mode: "custom" },
                cutting: {
                  ...defaults.cutting,
                  method: "diecut",
                  together: false,
                  dies: { long: { out: 6, w: 0, l: 0 }, short: { out: 8, w: 0, l: 0 } },
                },
              },
              quoteBoard(grade, book),
            );
          });

          // One item, no kit of pieces.
          const preview = yield* quotes.previewQuoteConversion({ quoteNo: quote.quoteNo });
          expect(preview.pieces).toEqual([]);
          const result = yield* quotes.convertQuote({
            quoteNo: quote.quoteNo,
            order: { breakSeq: 1, customerOrderRef: "ZZ-PART" },
          });
          expect(result.pieceSpecNos).toEqual([]);
          const spec = yield* specs.getSpec({ specNo: result.specNo });
          expect(spec.supplierMaterialId).toBe(millGrade);
          // The long pieces, 10 × 12, 6 out on a 25 × 31 sheet (the die and 0.5" round it); two
          // a partition.
          expect(spec.blankWidth16ths * spec.blankLength16ths).toBe(160 * 192);
          expect(spec.numberOutDeckle * spec.numberOutChop).toBe(6);
          expect([spec.sheetDeckle16ths, spec.sheetChop16ths]).toEqual([25 * 16, 31 * 16]);
          expect(spec.piecesPerUnit).toBe(2);
          // The short pieces, 10 × 10, 8 out on 21 × 41; three a partition.
          expect([spec.blank2Width16ths, spec.blank2Length16ths]).toEqual([160, 160]);
          expect(spec.numberOutDeckle2 * spec.numberOutChop2).toBe(8);
          expect([spec.sheet2Deckle16ths, spec.sheet2Chop16ths]).toEqual([21 * 16, 41 * 16]);
          expect(spec.pieces2PerUnit).toBe(3);
          expect(spec.partitionPieces?.method).toBe("diecut");
          expect(spec.partitionPieces?.together).toBe(false);
          expect(spec.partitionPieces?.pieces.map((p) => [p.key, p.perUnit])).toEqual([
            ["long", 2],
            ["short", 3],
          ]);

          // Board to order buys each piece's sheets: 2,000 ÷ 6 and 3,000 ÷ 8.
          const proposals = (yield* purchasing.listJobBoardProposals({}))
            .filter((p) => p.specNo === result.specNo)
            .sort((a, b) => a.component - b.component);
          expect(
            proposals.map((p) => [
              p.component,
              p.sheetDeckle16ths,
              p.sheetChop16ths,
              p.neededSheets,
            ]),
          ).toEqual([
            [1, 25 * 16, 31 * 16, 334],
            [2, 21 * 16, 41 * 16, 375],
          ]);
          for (const p of proposals) expect(p.materialId).toBe(board.materialId);

          // The job sheet lists each piece's sheets.
          const woNo = proposals[0]!.worksOrderNo;
          const sheet = yield* production.getJobSheet({ woNo });
          expect(sheet.board?.sheetsRequired).toBe(334);
          expect(sheet.secondComponent).toMatchObject({
            sheetDeckle16ths: 21 * 16,
            sheetChop16ths: 41 * 16,
            piecesPerBox: 3,
            sheetsRequired: 375,
          });
          expect(sheet.partition?.pieces).toHaveLength(2);
        }).pipe(withQuoting({})),
      60_000,
    );

    it.effect(
      "a partition priced both ways is sent and sold at the price its copy gives, or the one picked",
      () =>
        Effect.gen(function* () {
          const quotes = yield* RpcTest.makeClient(QuoteRpcs);
          const specs = yield* RpcTest.makeClient(SpecRpcs);
          const orders = yield* RpcTest.makeClient(SalesOrderRpcs);
          const bothWays = () =>
            quoteFor("partition", (d) => ({
              ...(d as object),
              material: "chip",
              assembly: true,
              bothWays: true,
              columns: { mode: "qty", values: [2000] },
            }));
          const { quote } = yield* bothWays();
          const own = quote.breaks[0]!;
          const other = storedOtherPrice(quote.results)!;
          const flat = otherUnitPrice(other, 2000, own.unitPrice!)!;
          expect(flat).toBeLessThan(own.unitPrice!);
          // Saved as the difference of the two prices as sold, so the copy says what the screen did.
          expect(other.addByQty["2000"]).toBeCloseTo(flat - own.unitPrice!, 9);

          // The copy gives the unassembled price only: it is what was sent, and what converts.
          yield* quotes.saveQuote({ quoteNo: quote.quoteNo, copy: { prices: "other" } });
          const sent = yield* quotes.sendQuote({
            quoteNo: quote.quoteNo,
            method: "phone",
            recipients: [],
          });
          expect(sent.sends[0]?.prices).toMatchObject([{ quantity: 2000, unitPrice: flat }]);
          const result = yield* quotes.convertQuote({
            quoteNo: quote.quoteNo,
            order: { breakSeq: 1, customerOrderRef: "ZZ-FLAT" },
          });
          const spec = yield* specs.getSpec({ specNo: result.specNo });
          expect(spec.qtyBreaks[0]?.priceEach).toBeCloseTo(flat, 4);
          expect(spec.qtyBreaks[0]?.totalCostPer1000).toBeLessThan(own.unitCost! * 1000);
          expect(spec.internalNotes).toContain(
            "Also quoted assembled: this item is shipped unassembled",
          );
          const order = yield* orders.getSalesOrder({ orderNo: result.salesOrderNo! });
          expect(order.lines[0]?.price).toBeCloseTo(flat, 4);

          // Picked at conversion, whatever the copy gave.
          const { quote: second } = yield* bothWays();
          yield* quotes.saveQuote({ quoteNo: second.quoteNo, copy: { prices: "other" } });
          const assembled = yield* quotes.convertQuote({
            quoteNo: second.quoteNo,
            otherPrice: false,
          });
          const made = yield* specs.getSpec({ specNo: assembled.specNo });
          expect(made.qtyBreaks[0]?.priceEach).toBeCloseTo(own.unitPrice!, 4);
          const { quote: single } = yield* quoteFor("partition", (d) => ({
            ...(d as object),
            material: "chip",
          }));
          expect(
            yield* Effect.flip(quotes.convertQuote({ quoteNo: single.quoteNo, otherPrice: true })),
          ).toMatchObject({ _tag: "ValidationFailed" });
        }).pipe(withQuoting({})),
      60_000,
    );

    it.effect(
      "a second price stored before it was kept as sold reads the same everywhere",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const quotes = yield* RpcTest.makeClient(QuoteRpcs);
          const { quote } = yield* quoteFor("partition", (d) => ({
            ...(d as object),
            material: "chip",
            assembly: true,
            bothWays: true,
            columns: { mode: "qty", values: [2000] },
          }));
          const { quoteNo } = quote;
          const own = quote.breaks[0]!.unitPrice!;
          const flat = otherUnitPrice(storedOtherPrice(quote.results)!, 2000, own)!;
          yield* quotes.saveQuote({ quoteNo, copy: { prices: "other" } });
          // As it was stored: both prices unrounded, and the difference between those.
          const price = own - 0.0004;
          const add = flat + 0.0004 - price;
          expect(Math.round((own + add) * 1000) / 1000).not.toBe(flat);
          yield* sql`
            UPDATE quotes SET results = jsonb_set(
              jsonb_set(results, '{columns,0,pricePerPc}', to_jsonb(${price}::float8)),
              '{otherPrice,addByQty,2000}', to_jsonb(${add}::float8))
            WHERE quote_no = ${quoteNo}
          `;
          const stored = yield* quotes.getQuote({ quoteNo });
          expect(otherUnitPrice(storedOtherPrice(stored.results)!, 2000, own)).toBe(flat);
          // A set's prices are worked out in SQL.
          const [row] = yield* sql<{ price: number }>`
            SELECT ${sql.literal(SECOND_PRICE("q", "b"))}::float8 AS price
            FROM quotes q JOIN quote_breaks b ON b.quote_id = q.id WHERE q.quote_no = ${quoteNo}
          `;
          expect(row?.price).toBe(flat);
          const sent = yield* quotes.sendQuote({ quoteNo, method: "phone", recipients: [] });
          expect(sent.sends[0]?.prices).toMatchObject([{ quantity: 2000, unitPrice: flat }]);
        }).pipe(withQuoting({})),
      60_000,
    );

    it.effect(
      "whole partitions on one sheet convert to one item cut from that sheet, with its pallet",
      () =>
        Effect.gen(function* () {
          const quotes = yield* RpcTest.makeClient(QuoteRpcs);
          const specs = yield* RpcTest.makeClient(SpecRpcs);
          const grade = freshGrade();
          const mill = yield* fixtures.supplier();
          const book = yield* priceBook(grade, mill);
          yield* material(`${grade} C`, [mill]);
          // Trello card 54: 12 × 10 × 12, 12 cell, custom sheet: 4 rows of 2 long + 3 short on
          // 48 × 54, 4 up. Card 56: bundles of 10 on the pallet.
          const { quote } = yield* quoteFor("partition", (d) =>
            withBoard(
              {
                ...(d as object),
                material: "board",
                cellType: "12 cell - 3 x 4",
                L: 12,
                W: 10,
                H: 12,
                sheet: { ...(d as { sheet: object }).sheet, mode: "custom", layout: "sets" },
                // Slotted, pieces together: strips on one sheet (Trello card 121).
                cutting: {
                  ...(d as { cutting: object }).cutting,
                  method: "slotted",
                  together: true,
                },
                pallet: { perPallet: 0, bundleQty: 10 },
              },
              quoteBoard(grade, book),
            ),
          );
          const results = quote.results as {
            pallet?: { perPallet: number; bundleQty: number };
          };
          const perPallet = results.pallet?.perPallet ?? 0;
          expect(perPallet % 10).toBe(0);
          expect(perPallet).toBeGreaterThan(0);

          const preview = yield* quotes.previewQuoteConversion({ quoteNo: quote.quoteNo });
          expect(preview.pieces).toEqual([]);
          const result = yield* quotes.convertQuote({ quoteNo: quote.quoteNo });
          expect(result.pieceSpecNos).toEqual([]);
          const spec = yield* specs.getSpec({ specNo: result.specNo });
          expect(spec.numberOutDeckle * spec.numberOutChop).toBe(4);
          expect([spec.sheetDeckle16ths, spec.sheetChop16ths]).toEqual([48 * 16, 54 * 16]);
          expect(spec.palletQty).toBe(perPallet);
          // The pieces are tracked on the one item, and cut from the one sheet.
          expect(spec.partitionPieces?.together).toBe(true);
          expect(spec.partitionPieces?.sheets.map((x) => [x.key, x.up])).toEqual([["set", 4]]);
          expect(spec.blank2Width16ths).toBe(0);
        }).pipe(withQuoting({})),
      60_000,
    );

    it.effect(
      "a quote whose board has no price cannot be sent, won or converted",
      () =>
        Effect.gen(function* () {
          const quotes = yield* RpcTest.makeClient(QuoteRpcs);
          // No price book sells this grade, so the engine leaves the board out of cost.
          const board = { ...quoteBoard(freshGrade(), "auto") };
          const { quote } = yield* quoteFor("slotted", (d) => ({
            ...(d as object),
            board,
            columns: { mode: "qty", values: [1000, 2500] },
          }));
          const results = quote.results as { columns: Array<{ unpriced?: string }> };
          expect(results.columns.every((c) => typeof c.unpriced === "string")).toBe(true);

          for (const refused of [
            yield* quotes.sendQuote({ quoteNo: quote.quoteNo, recipients: [] }).pipe(Effect.flip),
            yield* quotes
              .setQuoteStatus({ quoteNo: quote.quoteNo, status: "won" })
              .pipe(Effect.flip),
            yield* quotes.convertQuote({ quoteNo: quote.quoteNo }).pipe(Effect.flip),
          ]) {
            expect(refused._tag).toBe("InvalidState");
            expect(String((refused as { message?: string }).message)).toContain(
              "The material has no price at 1,000, 2,500",
            );
          }

          // A typed $0 price is refused; a typed $/MSF prices the board and the quote can go.
          const zero = yield* quotes
            .saveQuote({ quoteNo: quote.quoteNo, priceOverrides: { "1000": 0 } })
            .pipe(Effect.flip);
          expect(zero._tag).toBe("ValidationFailed");
          const priced = yield* quotes.saveQuote({
            quoteNo: quote.quoteNo,
            inputs: { ...(quote.inputs as object), msfOverride: 450 },
          });
          const pricedCols = (priced.results as { columns: Array<{ unpriced?: string }> }).columns;
          expect(pricedCols.every((c) => c.unpriced === undefined)).toBe(true);
          const sent = yield* quotes.sendQuote({ quoteNo: quote.quoteNo, recipients: [] });
          expect(sent.status).toBe("sent");

          // Prices somebody typed convert once it is accepted that no cost is behind them.
          const { quote: agreed } = yield* quoteFor("slotted", (d) => ({
            ...(d as object),
            board,
            columns: { mode: "qty", values: [1000] },
          }));
          const q = { quoteNo: agreed.quoteNo };
          expect((yield* quotes.previewQuoteConversion(q)).unpriced[0]?.typed).toBe(false);
          yield* quotes.saveQuote({ ...q, priceOverrides: { "1000": 1.25 } });
          expect((yield* quotes.previewQuoteConversion(q)).unpriced[0]?.typed).toBe(true);
          expect((yield* quotes.convertQuote(q).pipe(Effect.flip))._tag).toBe("InvalidState");
          const kept = yield* quotes.convertQuote({
            ...q,
            acceptNoCost: true,
            stockBoardPartId: (yield* fixtures.boardPart()).partId,
          });
          expect(kept.quote.status).toBe("won");
        }).pipe(withQuoting({})),
      60_000,
    );

    it.effect(
      "what the quote says reaches the order and the job sheet: board, title, instructions, freight, address and lead time",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const quotes = yield* RpcTest.makeClient(QuoteRpcs);
          const specs = yield* RpcTest.makeClient(SpecRpcs);
          const orders = yield* RpcTest.makeClient(SalesOrderRpcs);
          const production = yield* RpcTest.makeClient(ProductionRpcs);
          const sheetOf = (orderNo: number | null) =>
            Effect.gen(function* () {
              const [job] = yield* sql<{ woNo: number }>`
                SELECT w.wo_no AS "woNo" FROM works_orders w
                JOIN sales_order_lines l ON l.id = w.sales_order_line_id
                WHERE l.order_no = ${orderNo} ORDER BY w.wo_no LIMIT 1
              `;
              return yield* production.getJobSheet({ woNo: job!.woNo });
            });
          const address = (customerCode: string, number: number) =>
            firstId(sql`
              INSERT INTO delivery_addresses (customer_code, number, name, is_default)
              VALUES (${customerCode}, ${number}, ${`ZZ Dock ${number}`}, false) RETURNING id
            `);

          // Chipboard with no roll grade set up, but on the board list under its own name.
          const name = zz("G");
          const listed = yield* material(`${name} 40PT CHIP`, [yield* fixtures.supplier()]);
          // The old system files a solid board under some flute; it still prints with none.
          yield* sql`UPDATE materials SET flute_code = 'C' WHERE id = ${listed.materialId}`;
          const { quote: pad, customerCode } = yield* quoteFor("partition", (d) => ({
            ...(d as object),
            material: "chip",
            chipLabel: `${name.toLowerCase()} 40pt chipboard`,
            priceExtras: [
              { kind: "extra", label: "ZZ insert at 500/h, $156/h", cost: 5, per: "order" },
            ],
          }));
          const only = yield* address(customerCode, 1);
          yield* quotes.saveQuote({
            quoteNo: pad.quoteNo,
            title: "ZZ bottle divider",
            copy: { specialInstructions: "ZZ deliver before noon" },
            ordering: { minQty: null, reorderFrequency: "", leadTimeDays: 12 },
          });
          const preview = yield* quotes.previewQuoteConversion({ quoteNo: pad.quoteNo });
          const supplierMaterialId = listed.supplierMaterialIds[0]!;
          expect(preview.suggestedBoard).toEqual({ kind: "supplier", id: supplierMaterialId });
          const divided = yield* quotes.convertQuote({
            quoteNo: pad.quoteNo,
            order: { breakSeq: 1 },
          });
          const divider = yield* specs.getSpec({ specNo: divided.specNo });
          expect(divider.supplierMaterialId).toBe(supplierMaterialId);
          expect(divider.description).toMatch(/^ZZ bottle divider/);
          const order = yield* orders.getSalesOrder({ orderNo: divided.salesOrderNo! });
          expect(order.specialInstructions).toBe("ZZ deliver before noon");
          expect(order.deliveryAddressId).toBe(only);
          // Twelve working days, as the customer was told: more than two weeks on.
          const [due] = yield* sql<{ day: string }>`
            SELECT max(day)::text AS day FROM (
              SELECT day::date FROM generate_series(${businessDate()}::date + 1,
                                                    ${businessDate()}::date + 90, '1 day') day
              WHERE plant_open_day(day::date) = day::date ORDER BY day LIMIT 12
            ) worked
          `;
          expect(order.lines[0]!.dueOn).toBe(due!.day);
          const sheet = yield* sheetOf(divided.salesOrderNo);
          expect(sheet.fluteCode).toBeNull();
          expect(sheet.board).toMatchObject({ grade: `${name} 40PT CHIP`, fluteCode: null });
          expect(sheet.specialRequirements).toContain("ZZ deliver before noon");
          expect(sheet.jobNotes).toContain("ZZ insert at 500/h");
          expect(sheet.jobNotes).not.toContain("$");

          // A box: truck freight beside its price, and two addresses with none the usual one.
          const grade = freshGrade();
          const mill = yield* fixtures.supplier();
          const book = yield* priceBook(grade, mill);
          yield* material(`${grade} C`, [mill]);
          const { quote: box, customerCode: boxed } = yield* quoteFor("slotted", (d) => ({
            ...(d as object),
            board: quoteBoard(grade, book),
            rateExtras: ["band"],
            freight: { truck: 400, perPallet: 250, orderQty: null },
            columns: { mode: "qty", values: [1000] },
          }));
          yield* address(boxed, 1);
          const second = yield* address(boxed, 2);
          const { freight } = yield* quotes.previewQuoteConversion({ quoteNo: box.quoteNo });
          expect(freight[0]!.each).toBeGreaterThan(0);
          const q = { quoteNo: box.quoteNo };
          const unsaid = yield* quotes
            .convertQuote({ ...q, order: { breakSeq: 1 } })
            .pipe(Effect.flip);
          expect(unsaid).toMatchObject({ _tag: "ValidationFailed" });
          const result = yield* quotes.convertQuote({
            ...q,
            deliveryAddressId: second,
            // Freight is part of the quote: it is charged unless somebody says not to.
            order: { breakSeq: 1 },
          });
          const shipped = yield* orders.getSalesOrder({ orderNo: result.salesOrderNo! });
          expect(shipped.deliveryAddressId).toBe(second);
          expect(shipped.charges.map((c) => c.value)).toEqual([
            expect.closeTo(freight[0]!.each * 1000, 2),
          ]);
          expect((yield* sheetOf(result.salesOrderNo)).jobNotes).toContain("Count and band");
        }).pipe(withQuoting({})),
      60_000,
    );

    it.effect(
      "an order raised at conversion is priced and dated as order entry would",
      () =>
        Effect.gen(function* () {
          const quotes = yield* RpcTest.makeClient(QuoteRpcs);
          const orders = yield* RpcTest.makeClient(SalesOrderRpcs);
          const grade = freshGrade();
          const mill = yield* fixtures.supplier();
          const book = yield* priceBook(grade, mill);
          yield* material(`${grade} C`, [mill]);
          const { quote } = yield* quoteFor("slotted", (d) => ({
            ...(d as object),
            board: quoteBoard(grade, book),
            columns: { mode: "qty", values: [1000, 5000] },
          }));
          const [small, large] = quote.breaks;
          expect(small!.unitPrice!).toBeGreaterThan(large!.unitPrice!);

          // Fewer than the smallest break: the quote has no price for it.
          const tooFew = yield* quotes
            .convertQuote({ quoteNo: quote.quoteNo, order: { breakSeq: 2, quantity: 500 } })
            .pipe(Effect.flip);
          expect(tooFew._tag).toBe("ValidationFailed");
          expect(String((tooFew as { message?: string }).message)).toContain(
            "its smallest break is 1000",
          );

          // Between breaks nothing was quoted: the break below is used only when it is chosen,
          // and never the one above.
          for (const chosen of [{}, { priceBreakSeq: 2 }]) {
            const between = yield* quotes
              .convertQuote({
                quoteNo: quote.quoteNo,
                order: { breakSeq: 2, quantity: 2000, ...chosen },
              })
              .pipe(Effect.flip);
            expect(between).toMatchObject({ _tag: "ValidationFailed" });
            expect(String((between as { message?: string }).message)).toContain(
              "use its price for 1000",
            );
          }
          // Due the sales lead time from today when no date is given.
          const sql = yield* SqlClient.SqlClient;
          yield* sql`UPDATE system_parameters SET sales_lead_days = 9`;
          const result = yield* quotes.convertQuote({
            quoteNo: quote.quoteNo,
            order: { breakSeq: 2, quantity: 2000, priceBreakSeq: 1 },
          });
          const order = yield* orders.getSalesOrder({ orderNo: result.salesOrderNo! });
          expect(order.lines.map((l) => [l.quantity, l.price])).toEqual([[2000, small!.unitPrice]]);
          const [due] = yield* sql<{ day: string }>`
            SELECT plant_due_on(${businessDate()}::date, 9)::text AS day
          `;
          expect(order.lines[0]!.dueOn).toBe(due!.day);
        }).pipe(withQuoting({}), rolledBack),
      60_000,
    );

    it.effect(
      "delivers to the quote's Ship to, and raises the prices by the increase since when asked",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const quotes = yield* RpcTest.makeClient(QuoteRpcs);
          const specs = yield* RpcTest.makeClient(SpecRpcs);
          const orders = yield* RpcTest.makeClient(SalesOrderRpcs);
          const { quote, customerCode } = yield* quoteFor("sheeter", (d) => ({
            ...(d as object),
            columns: { mode: "qty", values: [500, 1000] },
          }));
          const address = (number: number, isDefault: boolean) =>
            firstId(sql`
              INSERT INTO delivery_addresses (customer_code, number, name, is_default)
              VALUES (${customerCode}, ${number}, ${`ZZ Dock ${number}`}, ${isDefault})
              RETURNING id
            `);
          yield* address(1, true);
          const shipTo = yield* address(2, false);
          yield* quotes.saveQuote({
            quoteNo: quote.quoteNo,
            quoteDate: "2026-01-05" as IsoDate,
            copy: { shipToAddressId: shipTo },
          });

          const none = yield* quotes
            .convertQuote({ quoteNo: quote.quoteNo, withIncrease: true })
            .pipe(Effect.flip);
          expect(none._tag).toBe("InvalidState");

          const increaseId = yield* firstId(sql`
            INSERT INTO price_increases (kind, name, status, effective_date, default_pct)
            VALUES ('customer', 'ZZ spring increase', 'applied', '2026-03-01', 0) RETURNING id
          `);
          yield* sql`
            INSERT INTO price_increase_customers (increase_id, customer_code, pct)
            VALUES (${increaseId}, ${customerCode}, 10)
          `;
          // A draft of ours is priced at today's costs; one read in from an old letter is not.
          expect(
            (yield* quotes.getQuote({ quoteNo: quote.quoteNo })).priceIncreaseSince,
          ).toBeNull();
          yield* sql`
            UPDATE quotes SET ai_source_file = 'ZZ letter.pdf', ai_converted_at = now(),
              ai_confidence = 'high', ai_reviewed_at = now() WHERE quote_no = ${quote.quoteNo}
          `;
          const old = yield* quotes.getQuote({ quoteNo: quote.quoteNo });
          expect(old.priceIncreaseSince?.pct).toBeCloseTo(10, 9);

          // Each price raised once, to 3 decimals, on the item's breaks and on the order.
          const raised = old.breaks.map((b) => roundUnitPrice(b.unitPrice! * 1.1));
          expect(raised[0]).toBeGreaterThan(old.breaks[0]!.unitPrice!);
          const result = yield* quotes.convertQuote({
            quoteNo: quote.quoteNo,
            withIncrease: true,
            order: { breakSeq: 1 },
          });
          const spec = yield* specs.getSpec({ specNo: result.specNo });
          expect(spec.qtyBreaks.map((b) => [b.quantity, b.priceEach])).toEqual([
            [500, raised[0]],
            [1000, raised[1]],
          ]);
          expect(spec.internalNotes).toContain("Prices raised 10%");
          expect(spec.deliveryAddressId).toBe(shipTo);
          const order = yield* orders.getSalesOrder({ orderNo: result.salesOrderNo! });
          expect(order.deliveryAddressId).toBe(shipTo);
          expect(order.lines[0]!.price).toBe(raised[0]);
        }).pipe(withQuoting({})),
      60_000,
    );

    it.effect(
      "a job cut from a roll takes its roll grade, so it counts in roll demand and can have a roll planned",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const quotes = yield* RpcTest.makeClient(QuoteRpcs);
          const specs = yield* RpcTest.makeClient(SpecRpcs);
          const stock = yield* RpcTest.makeClient(StockRpcs);
          const rollStock = yield* RpcTest.makeClient(RollStockRpcs);
          const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
          const supplierCode = yield* fixtures.supplier();
          // Named as the roll grade is but for chip or chipboard, case and spacing.
          const name = zz("G");
          const code = `${name} 40PT CHIP`;
          const quoted = `${name.toLowerCase()} 40 pt chipboard`;
          const sheeter = (label: string) =>
            quoteFor("sheeter", (d) => ({
              ...(d as object),
              material: label,
              weightPerMSF: 110,
              costPerTon: 1000,
              sheetW: 20,
              sheetL: 30,
              laminate: true,
              columns: { mode: "qty", values: [1000] },
            }));

          // Nothing set up: the dialog can say so, and the quote still converts.
          const { quote: unmatched } = yield* sheeter(quoted);
          const before = yield* quotes.previewQuoteConversion({ quoteNo: unmatched.quoteNo });
          expect(before.rollGrade).toEqual({
            quoted,
            code: null,
            supplierCode: null,
            adds: false,
          });
          const bare = yield* quotes.convertQuote({ quoteNo: unmatched.quoteNo });
          expect((yield* specs.getSpec({ specNo: bare.specNo })).supplierMaterialId).toBeNull();

          yield* rollStock.upsertRollGrade({
            code,
            lbPerMsf: 120,
            supplierCode: supplierCode as never,
            widths: [{ widthIn: 42, minRolls: 1, rollLbs: 2000 }],
          });
          const { quote } = yield* sheeter(quoted);
          const materials = sql<{ n: number }>`
            SELECT count(*)::int AS n FROM materials WHERE grade = ${code}
          `.pipe(Effect.map((r) => r[0]!.n));
          const first = yield* quotes.previewQuoteConversion({ quoteNo: quote.quoteNo });
          expect(first.rollGrade).toEqual({ quoted, code, supplierCode, adds: true });
          expect(yield* materials).toBe(0);
          const result = yield* quotes.convertQuote({
            quoteNo: quote.quoteNo,
            order: { breakSeq: 1 },
          });
          const spec = yield* specs.getSpec({ specNo: result.specNo });
          expect(spec.supplierMaterialId).not.toBeNull();

          // A laminated piece is two sheets: 2,000 of 20 × 30.
          const [job] = yield* sql<{ woNo: number }>`
            SELECT w.wo_no AS "woNo" FROM works_orders w
            JOIN sales_order_lines l ON l.id = w.sales_order_line_id
            WHERE l.order_no = ${result.salesOrderNo}
          `;
          const rolls = yield* rollStock.jobRolls({ woNo: job!.woNo });
          expect([rolls.grade, rolls.sheets]).toEqual([code, 2000]);
          // The rolls to buy are of that grade, at its weight.
          const needs = yield* purchasing.rollNeeds({ quoteNo: quote.quoteNo });
          expect(needs.rolls.map((r) => [r.grade, r.lbPerMsf, r.sheets])).toEqual([
            [code, 120, 2000],
          ]);

          // The next quote takes the board grade the first one added; so does a partition.
          const { quote: partition } = yield* quoteFor("partition", (d) => ({
            ...(d as object),
            material: "chip",
            chipLabel: quoted,
          }));
          const second = yield* quotes.previewQuoteConversion({ quoteNo: partition.quoteNo });
          expect(second.suggestedBoard).toEqual({ kind: "supplier", id: spec.supplierMaterialId });
          expect(second.rollGrade?.adds).toBe(false);
          const divided = yield* quotes.convertQuote({ quoteNo: partition.quoteNo });
          expect((yield* specs.getSpec({ specNo: divided.specNo })).supplierMaterialId).toBe(
            spec.supplierMaterialId,
          );

          // Waiting for board until a roll is planned for it.
          const listed = () =>
            purchasing
              .listJobBoardProposals({})
              .pipe(Effect.map((all) => all.some((p) => p.worksOrderNo === job!.woNo)));
          expect(yield* listed()).toBe(true);
          const roll = yield* stock.createPart({
            kind: "roll",
            grade: code,
            rollWidthIn: 42,
            lbPerMsf: 120,
          });
          const palletId = yield* firstId(sql`
            INSERT INTO pallets (part_id, quantity, unit_cost)
            VALUES (${roll.id}, 2000, 0.5) RETURNING id
          `);
          yield* rollStock.planJobRoll({ woNo: job!.woNo, palletId });
          expect(yield* listed()).toBe(false);
        }).pipe(withQuoting({})),
      60_000,
    );

    it.effect(
      "a pad cut from a roll takes its roll grade and the rolls to buy, sheeted or die cut",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const quotes = yield* RpcTest.makeClient(QuoteRpcs);
          const specs = yield* RpcTest.makeClient(SpecRpcs);
          const rollStock = yield* RpcTest.makeClient(RollStockRpcs);
          const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
          const code = `${zz("G")} 40PT CHIP`;
          yield* rollStock.upsertRollGrade({
            code,
            lbPerMsf: 110,
            supplierCode: (yield* fixtures.supplier()) as never,
            widths: [{ widthIn: 48, minRolls: 1, rollLbs: 2000 }],
          });
          const stock = { material: code, costPerTon: 1000, weightPerMSF: 110, rollW: 48 };
          // 12 × 11: 4 across a 48 in roll; the die takes 4 out of a sheet of it.
          for (const [cut, up, sheets] of [
            ["sheeted", 1, 1000],
            ["die", 4, 250],
          ] as const) {
            const { quote } = yield* quoteFor("pad", (d) => ({
              ...(d as object),
              L: 11,
              W: 12,
              columns: { mode: "qty", values: [1000] },
              rollStock: { ...stock, cut, numberOut: 4 },
            }));
            const preview = yield* quotes.previewQuoteConversion({ quoteNo: quote.quoteNo });
            expect(preview.rollGrade).toMatchObject({ quoted: code, code });
            const result = yield* quotes.convertQuote({
              quoteNo: quote.quoteNo,
              order: { breakSeq: 1 },
            });
            const spec = yield* specs.getSpec({ specNo: result.specNo });
            expect(spec.supplierMaterialId).not.toBeNull();
            expect(spec.numberOutDeckle * spec.numberOutChop).toBe(up);
            const [job] = yield* sql<{ woNo: number }>`
              SELECT w.wo_no AS "woNo" FROM works_orders w
              JOIN sales_order_lines l ON l.id = w.sales_order_line_id
              WHERE l.order_no = ${result.salesOrderNo}
            `;
            const rolls = yield* rollStock.jobRolls({ woNo: job!.woNo });
            expect([rolls.grade, rolls.sheets]).toEqual([code, sheets]);
            const needs = yield* purchasing.rollNeeds({ quoteNo: quote.quoteNo });
            expect(needs.rolls.map((r) => [r.grade, r.rollWidthIn])).toEqual([[code, 48]]);
          }
        }).pipe(withQuoting({})),
      60_000,
    );

    it.effect(
      "a custom quote with two board lines becomes a kit of an item per line",
      () =>
        Effect.gen(function* () {
          const quotes = yield* RpcTest.makeClient(QuoteRpcs);
          const specs = yield* RpcTest.makeClient(SpecRpcs);
          const kits = yield* RpcTest.makeClient(KitRpcs);
          const grade = freshGrade();
          const mill = yield* fixtures.supplier();
          const book = yield* priceBook(grade, mill);
          const board = yield* material(`${grade} C`, [mill]);
          // The insert is on a board RL One does not stock: the dialog picks one for it.
          const other = yield* material(`${zz("G")} insert`, [mill]);
          const b = quoteBoard(grade, book);
          const line = {
            costPerSheet: null,
            msfOverride: null,
          };
          const { quote } = yield* quoteFor("custom", (d) => ({
            ...(d as object),
            style: "Box with insert",
            extras: [{ desc: "ZZ tape", cost: 0.05, basis: "unit" }],
            blank: { w: 30, l: 50 },
            board: [
              {
                ...line,
                desc: "ZZ box",
                sheetW: 32,
                sheetL: 52,
                outs: 1,
                piecesPerUnit: 1,
                board: b,
              },
              {
                ...line,
                desc: "ZZ insert",
                sheetW: 40,
                sheetL: 48,
                outs: 4,
                piecesPerUnit: 2,
                board: { ...b, grade: freshGrade() },
                // No book sells it: priced by hand, else the quote cannot be converted.
                msfOverride: 300,
              },
            ],
          }));
          const preview = yield* quotes.previewQuoteConversion({ quoteNo: quote.quoteNo });
          expect(preview.pieces.map((p) => [p.label, p.perUnit])).toEqual([
            ["ZZ box", 1],
            ["ZZ insert", 2],
          ]);
          expect(preview.pieces[0]?.suggestedBoard).toEqual({
            kind: "supplier",
            id: board.supplierMaterialIds[0],
          });
          expect(preview.pieces[1]?.suggestedBoard).toBeNull();

          const refused = yield* quotes.convertQuote({ quoteNo: quote.quoteNo }).pipe(Effect.flip);
          expect(refused._tag).toBe("ValidationFailed");
          expect(String((refused as { message?: string }).message)).toContain("zz insert");

          const result = yield* quotes.convertQuote({
            quoteNo: quote.quoteNo,
            pieceBoards: [null, { supplierMaterialId: other.supplierMaterialIds[0]! }],
          });
          const [boxNo, insertNo] = result.pieceSpecNos;
          const boxItem = yield* specs.getSpec({ specNo: boxNo! });
          const insert = yield* specs.getSpec({ specNo: insertNo! });
          expect(boxItem.supplierMaterialId).toBe(board.supplierMaterialIds[0]);
          expect([boxItem.blankWidth16ths, boxItem.blankLength16ths]).toEqual([480, 800]);
          expect(insert.supplierMaterialId).toBe(other.supplierMaterialIds[0]);
          expect(insert.numberOutDeckle * insert.numberOutChop).toBe(4);
          expect([insert.sheetDeckle16ths, insert.sheetChop16ths]).toEqual([640, 768]);
          expect(insert.status).toBe("pending");
          const kit = yield* kits.getSpecKit({ specNo: result.specNo });
          expect(kit.components.map((c) => [c.specNo, c.qtyPerKit])).toEqual([
            [boxNo, 1],
            [insertNo, 2],
          ]);
          const product = yield* specs.getSpec({ specNo: result.specNo });
          expect(product.jobNotes).toContain("Extras: ZZ tape");
        }).pipe(withQuoting({})),
      60_000,
    );

    it.effect(
      "a custom laminated quote becomes a kit of an item per layer, each cut to the blank",
      () =>
        Effect.gen(function* () {
          const quotes = yield* RpcTest.makeClient(QuoteRpcs);
          const specs = yield* RpcTest.makeClient(SpecRpcs);
          const kits = yield* RpcTest.makeClient(KitRpcs);
          const grade = freshGrade();
          const mill = yield* fixtures.supplier();
          const book = yield* priceBook(grade, mill);
          const board = yield* material(`${grade} C`, [mill]);
          const b = quoteBoard(grade, book);
          const layer = { board: b, msfOverride: null, machine: "none" };
          const { quote } = yield* quoteFor("custom_lamination", (d) => ({
            ...(d as object),
            blankW: 40,
            blankL: 48,
            layers: [
              {
                ...layer,
                machine: "jumboprint",
                print: {
                  coverage: 20,
                  inks: [
                    { name: "Black", kind: "stock" },
                    { name: "ZZ red", kind: "custom" },
                  ],
                },
              },
              layer,
              layer,
            ],
          }));
          const preview = yield* quotes.previewQuoteConversion({ quoteNo: quote.quoteNo });
          expect(preview.pieces.map((p) => [p.label, p.perUnit])).toEqual([
            ["Layer 1", 1],
            ["Layers 2 and 3", 2],
          ]);
          const result = yield* quotes.convertQuote({ quoteNo: quote.quoteNo });
          expect(result.pieceSpecNos).toHaveLength(2);
          const whole = yield* specs.getSpec({ specNo: result.specNo });
          expect([whole.length16ths, whole.width16ths]).toEqual([768, 640]);
          for (const specNo of result.pieceSpecNos) {
            const item = yield* specs.getSpec({ specNo });
            expect(item.supplierMaterialId).toBe(board.supplierMaterialIds[0]);
            expect([item.blankWidth16ths, item.blankLength16ths]).toEqual([640, 768]);
            expect(item.jobNotes.includes(BOUGHT_TO_SIZE)).toBe(specNo !== result.pieceSpecNos[0]);
            // Only the outside layer is printed.
            expect(item.colours).toHaveLength(specNo === result.pieceSpecNos[0] ? 2 : 0);
          }
          const kit = yield* kits.getSpecKit({ specNo: result.specNo });
          expect(kit.components.map((c) => [c.specNo, c.qtyPerKit])).toEqual(
            result.pieceSpecNos.map((n, i) => [n, i + 1]),
          );
        }).pipe(withQuoting({})),
      60_000,
    );

    it.effect(
      "a laminated quote priced by its blank converts with that blank and the sleeve's board",
      () =>
        Effect.gen(function* () {
          const quotes = yield* RpcTest.makeClient(QuoteRpcs);
          const specs = yield* RpcTest.makeClient(SpecRpcs);
          const grade = freshGrade();
          const mill = yield* fixtures.supplier();
          const book = yield* priceBook(grade, mill);
          const board = yield* material(`${grade} C`, [mill]);
          const b = quoteBoard(grade, book);
          const { quote } = yield* quoteFor("lamination", (d) => {
            const i = withBoard(d as Record<string, unknown>, b) as Record<string, unknown>;
            return { ...i, sizeBy: "blank", blankW: 40, blankL: 48 };
          });
          const result = yield* quotes.convertQuote({ quoteNo: quote.quoteNo });
          expect(result.pieceSpecNos).toEqual([]);
          const spec = yield* specs.getSpec({ specNo: result.specNo });
          expect([spec.blankWidth16ths, spec.blankLength16ths]).toEqual([640, 768]);
          expect(spec.innerSleeve).toBe(true);
          expect(spec.innerSupplierMaterialId).toBe(board.supplierMaterialIds[0]);
          // No scores to cut the sleeve to: it keeps the blank it was quoted on.
          expect([spec.innerBlankWidth16ths, spec.innerBlankLength16ths]).toEqual([640, 768]);
          expect(spec.innerCrossScores16ths).toEqual([]);
        }).pipe(withQuoting({})),
      60_000,
    );

    it.effect(
      "a laminated quote die cut 4 out buys both boards at the sheet size, a sheet for every 4",
      () =>
        Effect.gen(function* () {
          const quotes = yield* RpcTest.makeClient(QuoteRpcs);
          const specs = yield* RpcTest.makeClient(SpecRpcs);
          const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
          const production = yield* RpcTest.makeClient(ProductionRpcs);
          const grade = freshGrade();
          const mill = yield* fixtures.supplier();
          const book = yield* priceBook(grade, mill);
          yield* material(`${grade} C`, [mill]);
          const { quote } = yield* quoteFor("lamination", (d) => {
            const i = withBoard(d as Record<string, unknown>, quoteBoard(grade, book));
            return {
              ...(i as Record<string, unknown>),
              sizeBy: "blank",
              blankW: 12,
              blankL: 20,
              columns: { mode: "qty", values: [2500] },
              dieCut: {
                machine: "flatbed",
                stripDiff: 1,
                die: { cost: 0, number: "ZZDIE8" },
                sheet: { across: 2, along: 2, trimW: 1, trimL: 1 },
              },
            };
          });
          const result = yield* quotes.convertQuote({
            quoteNo: quote.quoteNo,
            order: { breakSeq: 1 },
          });
          // Finished size 24 × 40 and an inch of trim: a 25 × 41 sheet.
          const spec = yield* specs.getSpec({ specNo: result.specNo });
          expect(spec).toMatchObject({
            blankWidth16ths: 12 * 16,
            blankLength16ths: 20 * 16,
            numberOutDeckle: 2,
            numberOutChop: 2,
            dieCutType: "full",
            dieWidth16ths: 24 * 16,
            dieLength16ths: 40 * 16,
            trimDeckle16ths: 16,
            trimChop16ths: 16,
            sheetDeckle16ths: 25 * 16,
            sheetChop16ths: 41 * 16,
            innerSleeve: true,
            innerBlankWidth16ths: 25 * 16,
            innerBlankLength16ths: 41 * 16,
          });

          // 2,500 pieces are 625 laminated sheets: 625 outer and 625 inner.
          const proposals = (yield* purchasing.listJobBoardProposals({})).filter(
            (p) => p.specNo === result.specNo,
          );
          expect(
            proposals.map((p) => [p.sheetDeckle16ths, p.sheetChop16ths, p.neededSheets]),
          ).toEqual([
            [25 * 16, 41 * 16, 625],
            [25 * 16, 41 * 16, 625],
          ]);
          const sheet = yield* production.getJobSheet({ woNo: proposals[0]!.worksOrderNo });
          expect(sheet.board).toMatchObject({ numberUp: 4, sheetsRequired: 625 });
          expect(sheet.innerSleeve?.board).toMatchObject({ sheetsRequired: 625 });
        }).pipe(withQuoting({})),
      60_000,
    );

    it.effect(
      "a laminated quote's inner cut from a stock sheet takes that stock board",
      () =>
        Effect.gen(function* () {
          const quotes = yield* RpcTest.makeClient(QuoteRpcs);
          const specs = yield* RpcTest.makeClient(SpecRpcs);
          const grade = freshGrade();
          const mill = yield* fixtures.supplier();
          const book = yield* priceBook(grade, mill);
          const board = yield* material(`${grade} C KRAFT`, [mill]);
          const sheet = yield* fixtures.boardPart(`${grade} C`, 768, 1536);
          const b = quoteBoard(grade, book);
          const { quote } = yield* quoteFor("lamination", (d) => {
            const i = withBoard(d as Record<string, unknown>, b) as Record<string, unknown>;
            const inner = i.inner as Record<string, unknown>;
            return { ...i, inner: { ...inner, stockSheet: { w: 48, l: 96 } } };
          });
          const preview = yield* quotes.previewQuoteConversion({ quoteNo: quote.quoteNo });
          expect(preview.innerBoard?.suggestedBoard).toEqual({ kind: "stock", id: sheet.partId });
          const result = yield* quotes.convertQuote({ quoteNo: quote.quoteNo });
          const spec = yield* specs.getSpec({ specNo: result.specNo });
          expect(spec.innerStockBoardPartId).toBe(sheet.partId);
          expect(spec.innerSupplierMaterialId).toBeNull();
          // The outer is still ordered from the mill.
          expect(spec.stockBoardPartId).toBeNull();
          expect(spec.supplierMaterialId).toBe(board.supplierMaterialIds[0]);
        }).pipe(withQuoting({})),
      60_000,
    );

    it.effect(
      "a laminated quote joined from two sheets, priced per set and die cut two ways, keeps all three",
      () =>
        Effect.gen(function* () {
          const quotes = yield* RpcTest.makeClient(QuoteRpcs);
          const specs = yield* RpcTest.makeClient(SpecRpcs);
          const grade = freshGrade();
          const mill = yield* fixtures.supplier();
          const book = yield* priceBook(grade, mill);
          yield* material(`${grade} C`, [mill]);
          const { quote } = yield* quoteFor(
            "lamination",
            (d) => {
              const i = withBoard(d as Record<string, unknown>, quoteBoard(grade, book)) as Record<
                string,
                Record<string, unknown>
              >;
              return {
                ...i,
                columns: { mode: "qty", values: [1000, 10_000] },
                outer: { ...i.outer, twoSheets: true },
                inner: { ...i.inner, twoSheets: true },
                dieCut: { machine: "flatbed", stripDiff: 1, die: { cost: 300, number: "" } },
                dieProcesses: [
                  {
                    fromQty: 10_000,
                    machine: "rotary",
                    stripDiff: 0,
                    die: { cost: 0, number: "", toConfirm: true },
                  },
                ],
              };
            },
            { copy: { priceUnit: "per_set" } },
          );
          expect(quote.copy.priceUnit).toBe("per_set");
          expect(quote.breaks.map((b) => b.quantity)).toEqual([1000, 10_000]);

          // The rotary die is not known yet, and only an order for 10,000 needs it.
          const preview = yield* quotes.previewQuoteConversion({ quoteNo: quote.quoteNo });
          expect(preview.unconfirmedCharges.map((c) => c.label)).toEqual([
            expect.stringMatching(/for 10,000$/),
          ]);

          const result = yield* quotes.convertQuote({ quoteNo: quote.quoteNo, breakSeqs: [1] });
          const spec = yield* specs.getSpec({ specNo: result.specNo });
          expect([spec.piecesPerUnit, spec.innerPieces]).toEqual([2, 2]);
          expect(spec.internalNotes).toContain("Quoted for other quantities only");
          expect(spec.internalNotes).not.toContain("Quoted to be confirmed");
        }).pipe(withQuoting({})),
      60_000,
    );

    it.effect(
      "a laminated quote's inner of its own size converts with the sleeve's own blank and panels",
      () =>
        Effect.gen(function* () {
          const quotes = yield* RpcTest.makeClient(QuoteRpcs);
          const specs = yield* RpcTest.makeClient(SpecRpcs);
          const grade = freshGrade();
          const mill = yield* fixtures.supplier();
          const book = yield* priceBook(grade, mill);
          yield* material(`${grade} C`, [mill]);
          const b = quoteBoard(grade, book);
          const { quote } = yield* quoteFor("lamination", (d) => {
            const i = withBoard(d as Record<string, unknown>, b) as Record<string, unknown>;
            const inner = i.inner as Record<string, unknown>;
            // The outer is the box inside, 12 × 10 × 8; the sleeve 11 × 9 × 7, a 1.5" tab.
            return {
              ...i,
              L: 12,
              W: 10,
              D: 8,
              inner: { ...inner, ownSize: true, L: 11, W: 9, D: 7, glueTab: 1.5 },
            };
          });
          const result = yield* quotes.convertQuote({ quoteNo: quote.quoteNo });
          const spec = yield* specs.getSpec({ specNo: result.specNo });
          expect(spec.innerSleeve).toBe(true);
          // As tall as its own depth, around its own panels; the outer's blank is its own.
          expect(spec.innerBlankWidth16ths).toBe(7 * 16);
          expect(spec.innerCrossScores16ths[0]).toBe(24);
          expect(spec.innerCrossScores16ths).toHaveLength(5);
          expect(spec.innerCrossScores16ths.reduce((a, x) => a + x, 0)).toBe(
            spec.innerBlankLength16ths,
          );
          expect(spec.innerBlankLength16ths).toBeLessThan(spec.blankLength16ths);
        }).pipe(withQuoting({})),
      60_000,
    );

    it.effect(
      "a second quote won on the same PO goes on the first one's order, with its charges and outside work",
      () =>
        Effect.gen(function* () {
          const quotes = yield* RpcTest.makeClient(QuoteRpcs);
          const specs = yield* RpcTest.makeClient(SpecRpcs);
          const orders = yield* RpcTest.makeClient(SalesOrderRpcs);
          const grade = freshGrade();
          const mill = yield* fixtures.supplier();
          const book = yield* priceBook(grade, mill);
          yield* material(`${grade} C`, [mill]);
          const inputs = (label: string) => (d: unknown) => ({
            ...(withBoard(d as Record<string, unknown>, quoteBoard(grade, book)) as object),
            columns: { mode: "qty", values: [1000] },
            oneTimeCharges: [{ label, amount: 150 }],
          });
          const { quote: first, customerCode } = yield* quoteFor("slotted", inputs("ZZ plates A"));
          const other = yield* quoteFor("slotted", inputs("ZZ plates B"));
          const second = yield* quotes
            .createQuote({ quoteType: "slotted", customerCode: customerCode as never })
            .pipe(
              Effect.flatMap((q) =>
                quotes.saveQuote({
                  quoteNo: q.quoteNo,
                  inputs: {
                    ...inputs("ZZ plates C")(q.inputs),
                    priceExtras: [
                      {
                        kind: "outside",
                        label: "ZZ coating",
                        cost: 0.1,
                        per: "piece",
                        markup: true,
                      },
                      {
                        kind: "outside",
                        label: "ZZ litho print",
                        cost: 0.36,
                        per: "piece",
                        markup: true,
                        supplier: "ZZ Printer",
                        currency: "CAD",
                        shipping: 150,
                      },
                      {
                        kind: "outside",
                        label: "Freight in",
                        cost: 40,
                        per: "order",
                        markup: false,
                      },
                    ],
                  },
                }),
              ),
            );
          expect(second.breaks[0]!.unitPrice).toBeGreaterThan(first.breaks[0]!.unitPrice!);

          const one = yield* quotes.convertQuote({
            quoteNo: first.quoteNo,
            order: { breakSeq: 1, customerOrderRef: "ZZ-PO-77" },
          });
          const orderNo = one.salesOrderNo!;
          const refused = yield* quotes
            .convertQuote({
              quoteNo: other.quote.quoteNo,
              order: { breakSeq: 1, addToOrderNo: orderNo },
            })
            .pipe(Effect.flip);
          expect(refused).toMatchObject({ _tag: "ValidationFailed" });

          const two = yield* quotes.convertQuote({
            quoteNo: second.quoteNo,
            order: { breakSeq: 1, addToOrderNo: orderNo, sendForBoardDecision: true },
          });
          expect(two.salesOrderNo).toBe(orderNo);
          const order = yield* orders.getSalesOrder({ orderNo });
          expect(order.lines.map((l) => [l.quantity, l.price, l.customerPo])).toEqual([
            [1000, first.breaks[0]!.unitPrice, "ZZ-PO-77"],
            [1000, second.breaks[0]!.unitPrice, "ZZ-PO-77"],
          ]);
          // The first quote's job, already on the order, is not sent with it.
          const decided = yield* (yield* SqlClient.SqlClient)`
            SELECT w.sales_order_line_id AS "lineId" FROM board_decisions d
            JOIN works_orders w ON w.wo_no = d.wo_no
            JOIN sales_order_lines l ON l.id = w.sales_order_line_id
            WHERE l.order_no = ${orderNo}
          `;
          expect(decided).toEqual([{ lineId: order.lines[1]!.id }]);
          // Each is the charge item Setup > Codes names for plates, so it bills to its account.
          const [plates] = yield* (yield* SqlClient.SqlClient)`
            SELECT code FROM reference_codes WHERE kind = 'charge_type' AND active
              AND attributes -> 'quoteCharges' ? 'plates'
          `;
          expect(plates).toBeDefined();
          expect(order.charges.map((c) => [c.description, c.value, c.chargeType])).toEqual([
            ["ZZ plates A", 150, plates!.code],
            ["ZZ plates C", 150, plates!.code],
          ]);
          const spec = yield* specs.getSpec({ specNo: two.specNo });
          expect(spec.jobNotes).toContain("Outside work: ZZ coating");
          // Each is a step a supplier does, printing before anything of ours; freight is no step.
          const processes = spec.route.map((op) => op.outsideProcessCode ?? null);
          expect(processes[0]).toBe("PRINT");
          expect(processes.filter((code) => code !== null)).toEqual(["PRINT", "OTHER"]);
          const [kept] = yield* (yield* SqlClient.SqlClient)`
            SELECT v.outside_work AS work FROM spec_versions v JOIN specs s ON s.id = v.spec_id
            WHERE s.item_no = ${two.specNo}
          `;
          expect(kept).toMatchObject({
            work: [
              { process: "OTHER", label: "ZZ coating", cost: 0.1, shipping: 0 },
              { process: "PRINT", supplier: "ZZ Printer", cost: 0.36, shipping: 150 },
            ],
          });
        }).pipe(withQuoting({})),
      60_000,
    );

    it.effect(
      "a quote with no size, or no price for its roll stock, is not sent",
      () =>
        Effect.gen(function* () {
          const quotes = yield* RpcTest.makeClient(QuoteRpcs);
          const refusals: ReadonlyArray<[QuoteTypeId, object, string]> = [
            ["partition", { metric: false, W: 0 }, "The partition has no width"],
            ["sheeter", { sheetL: 0 }, "The sheet has no length"],
            ["custom_lamination", { blankW: 0 }, "The blank has no width"],
            ["sheeter", { costPerTon: 0 }, "The material has no price"],
          ];
          for (const [type, patch, message] of refusals) {
            const { quote } = yield* quoteFor(type, (d) => ({
              ...(withBoard(d, { ...quoteBoard("ECT32", "auto") }) as object),
              ...patch,
            }));
            const refused = yield* quotes
              .sendQuote({ quoteNo: quote.quoteNo, recipients: [] })
              .pipe(Effect.flip);
            expect(refused, type).toMatchObject({
              _tag: "InvalidState",
              message: expect.stringContaining(message),
            });
          }
        }).pipe(withQuoting({})),
      60_000,
    );

    it.effect(
      "a requote at today's costs and a copy take Setup's rates as they are now, but not over a typed one",
      () =>
        rolledBack(
          Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient;
            const quotes = yield* RpcTest.makeClient(QuoteRpcs);
            const setChip = (prices: ReadonlyArray<number>) => {
              const value = JSON.stringify({ chip: { label: "ZZ chip", prices } });
              return sql`
                INSERT INTO quoting_rates (rates_key, value) VALUES ('partition', ${value}::jsonb)
                ON CONFLICT (rates_key) DO UPDATE SET value = excluded.value
              `;
            };
            yield* setChip([100, 90, 80, 70, 60]);
            const { quote } = yield* quoteFor("partition", (d) => {
              const i = d as { chipPrices: ReadonlyArray<number> };
              // The last bracket is this customer's own price.
              return { ...i, chipPrices: [...i.chipPrices.slice(0, 4), 41] };
            });
            yield* quotes.sendQuote({ quoteNo: quote.quoteNo, recipients: ["zz@example.com"] });
            yield* setChip([200, 190, 180, 170, 160]);
            const today = { chipPrices: [200, 190, 180, 170, 41] };
            const again = yield* quotes.requoteQuote({
              quoteNo: quote.quoteNo,
              reason: "pricing",
              prices: "today",
            });
            expect(again.inputs).toMatchObject(today);
            expect(again.breaks[0]!.unitPrice).toBeGreaterThan(quote.breaks[0]!.unitPrice!);
            const copy = yield* quotes.duplicateQuote({ quoteNo: quote.quoteNo });
            expect(copy.inputs).toMatchObject(today);
          }).pipe(withQuoting({})),
        ),
      60_000,
    );

    it.effect(
      "a board typed on the quote keeps its price through requotes and copies, and is put on the board list to convert",
      () =>
        rolledBack(
          Effect.gen(function* () {
            const quotes = yield* RpcTest.makeClient(QuoteRpcs);
            const specs = yield* RpcTest.makeClient(SpecRpcs);
            const ect = yield* freeEct;
            const mill = yield* fixtures.supplier();
            const custom = { perMSF: 238, supplierCode: mill, supplierName: "ZZ Board Co" };
            const board = {
              wall: "DW",
              flute: "BC",
              grade: `ECT${ect}`,
              liner: "kraft",
              upgrades: {},
              supplier: "auto",
              custom,
              // The mill's make-up, typed with the board: it travels with the quote.
              combination: {
                wall: "double",
                plies: [
                  { weightLbs: 56, paper: "kraft", flute: null },
                  { weightLbs: 23, paper: null, flute: "B" },
                  { weightLbs: 35, paper: "kraft", flute: null },
                  { weightLbs: 23, paper: null, flute: "C" },
                  { weightLbs: 56, paper: "white", flute: null },
                ],
                note: "ZZ combo from sample",
              },
            };
            const { quote } = yield* quoteFor("slotted", (d) =>
              withBoard({ ...(d as object), columns: { mode: "qty", values: [1000] } }, board),
            );
            const prices = (q: Quote) => q.breaks.map((b) => b.unitPrice);
            expect(prices(quote)[0]).toBeGreaterThan(0);
            expect(quote.inputs).toMatchObject({ board });
            expect(quote.results).toMatchObject({ columns: [{ values: { perMSF: 238 } }] });

            const copy = yield* quotes.duplicateQuote({ quoteNo: quote.quoteNo });
            expect(copy.inputs).toMatchObject({ board });
            expect(prices(copy)).toEqual(prices(quote));
            yield* quotes.sendQuote({ quoteNo: copy.quoteNo, recipients: ["zz@example.com"] });
            for (const how of ["as_sent", "today"] as const) {
              const next = yield* quotes.requoteQuote({
                quoteNo: copy.quoteNo,
                reason: "pricing",
                prices: how,
              });
              expect(next.inputs).toMatchObject({ board });
              expect(prices(next)).toEqual(prices(quote));
              yield* quotes.deleteQuote({ quoteNo: next.quoteNo });
            }

            // No grade on the board list is this board: the dialog is told what was typed.
            const before = yield* quotes.previewQuoteConversion({ quoteNo: quote.quoteNo });
            expect(before).toMatchObject({
              suggestedBoard: null,
              board: { grade: `ECT${ect}`, custom },
            });
            const refused = yield* quotes
              .convertQuote({ quoteNo: quote.quoteNo })
              .pipe(Effect.flip);
            expect(refused).toMatchObject({ _tag: "ValidationFailed" });

            const added = yield* quotes.addBoard({
              ect,
              wall: "DW",
              flute: "BC",
              liner: "kraft",
              supplierCode: mill as never,
              perMSF: 238,
              onlyMissing: true,
            });
            const after = yield* quotes.previewQuoteConversion({ quoteNo: quote.quoteNo });
            expect(after.suggestedBoard).toEqual({
              kind: "supplier",
              id: added.supplierMaterialId,
            });
            const result = yield* quotes.convertQuote({ quoteNo: quote.quoteNo });
            const spec = yield* specs.getSpec({ specNo: result.specNo });
            expect(spec.supplierMaterialId).toBe(added.supplierMaterialId);
            // The grade on the list has no make-up: the item carries the quote's.
            expect(spec.gradeBoardCombination).toBeNull();
            expect(spec.boardCombination).toEqual(board.combination);
            expect(prices(result.quote)).toEqual(prices(quote));
          }).pipe(withQuoting({})),
        ),
      60_000,
    );

    it.effect(
      "a style RL One has only in another flute is added in the quote's, like its neighbour",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const quotes = yield* RpcTest.makeClient(QuoteRpcs);
          const specs = yield* RpcTest.makeClient(SpecRpcs);
          const grade = freshGrade();
          const mill = yield* fixtures.supplier();
          const book = yield* priceBook(grade, mill);
          yield* material(`${grade} BC`, [mill]);
          // OrderlineBOX's D is BC, and RL's half slotted carton is only in that and C.
          yield* sql`DELETE FROM styles WHERE style_no IN ('200', '0200')`;
          yield* sql`
            INSERT INTO flutes (code, description, board_flutes, thickness_16ths)
            VALUES ('C', 'C flute', '{C}', 3), ('D', 'BC double wall', '{B,C}', 5)
            ON CONFLICT (code) DO NOTHING
          `;
          yield* sql`
            INSERT INTO styles (style_no, flute_code, description)
            VALUES ('200', 'C', 'C Half Slotted Carton'), ('200', 'D', 'D Half Slotted Carton')
          `;
          yield* sql`
            INSERT INTO style_components (style_id, component_no, description, quantity)
            SELECT id, 1, 'ZZ from ' || flute_code, 1 FROM styles WHERE style_no = '200'
          `;
          const { quote } = yield* quoteFor("slotted", (d) => ({
            ...(d as object),
            flaps: "HSC",
            board: { ...quoteBoard(grade, book), wall: "DW", flute: "BC" },
          }));
          const preview = yield* quotes.previewQuoteConversion({ quoteNo: quote.quoteNo });
          expect(preview.suggestedStyle).toMatchObject({
            id: null,
            styleNo: "200",
            fluteCode: "BC",
            description: "BC Half Slotted Carton",
          });
          const result = yield* quotes.convertQuote({ quoteNo: quote.quoteNo });
          const spec = yield* specs.getSpec({ specNo: result.specNo });
          expect(yield* styleOf(spec.styleId)).toBe("200 BC");
          const parts = yield* sql<{ description: string }>`
            SELECT description FROM style_components WHERE style_id = ${spec.styleId}
          `;
          expect(parts).toEqual([{ description: "ZZ from D" }]);
        }).pipe(withQuoting({}), rolledBack),
      60_000,
    );

    it.effect(
      "a one-piece tray goes on a tray style, not the telescope box of the same name",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const quotes = yield* RpcTest.makeClient(QuoteRpcs);
          const grade = freshGrade();
          const mill = yield* fixtures.supplier();
          const book = yield* priceBook(grade, mill);
          yield* material(`${grade} C`, [mill]);
          // Tray styles other test files left behind are not the ones to choose between.
          yield* sql`
            UPDATE styles SET description = 'ZZ set aside'
            WHERE style_no LIKE 'ZZ%' AND description ILIKE '%tray%'
          `;
          yield* sql`
            INSERT INTO styles (style_no, flute_code, description)
            VALUES ('300', 'C', 'C Telescopic Base & Lid')
            ON CONFLICT (style_no, flute_code) DO NOTHING
          `;
          const { quote } = yield* quoteFor("tray", (d) => ({
            ...(d as object),
            board: quoteBoard(grade, book),
          }));
          const preview = yield* quotes.previewQuoteConversion({ quoteNo: quote.quoteNo });
          expect(preview.suggestedStyle?.styleNo).toBe("TRAY");
        }).pipe(withQuoting({}), rolledBack),
      60_000,
    );

    it.effect(
      "steps left off for want of a machine go on the item and its jobs nobody has started",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const quotes = yield* RpcTest.makeClient(QuoteRpcs);
          const specs = yield* RpcTest.makeClient(SpecRpcs);
          const orders = yield* RpcTest.makeClient(SalesOrderRpcs);
          const queues = yield* RpcTest.makeClient(QueueRpcs);
          const production = yield* RpcTest.makeClient(ProductionRpcs);
          const grade = freshGrade();
          const mill = yield* fixtures.supplier();
          const book = yield* priceBook(grade, mill);
          yield* material(`${grade} C`, [mill]);
          const [print, glue, hand] = [yield* machine, yield* machine, yield* machine];
          yield* sql`
            UPDATE quoting_rates SET value = ${JSON.stringify({
              machines: [{ key: "jumboprint", machineCode: print }],
            })}::jsonb WHERE rates_key = 'boxes'
          `;
          const slotted = (d: unknown) => ({
            ...(d as object),
            board: quoteBoard(grade, book),
            machines: { jumboprint: true, gluing: true, tbd: true },
            columns: { mode: "qty", values: [1000] },
          });
          const { quote } = yield* quoteFor("slotted", slotted);

          // Gluing and "to be decided" name no machine; one that isn't RL's is refused.
          const preview = yield* quotes.previewQuoteConversion({ quoteNo: quote.quoteNo });
          const off = preview.steps.filter((st) => st.problem !== null);
          expect(off.map((st) => [st.step, st.remembered])).toEqual([
            ["gluing", true],
            ["tbd", false],
          ]);
          const [gluing, tbd] = off.map((st) => st.label);
          const wrong = yield* quotes
            .convertQuote({
              quoteNo: quote.quoteNo,
              machines: [{ step: "gluing", machineCode: "ZZNONE" }],
            })
            .pipe(Effect.flip);
          expect(wrong._tag).toBe("ValidationFailed");

          const { specNo, salesOrderNo } = yield* quotes.convertQuote({
            quoteNo: quote.quoteNo,
            order: { breakSeq: 1 },
          });
          const waiting = (yield* orders.getSalesOrder({ orderNo: salesOrderNo! })).lines[0]!
            .worksOrderNo!;
          const again = yield* orders.createOrderFromSpec({
            specNo,
            quantity: 1000,
            dueOn: businessDate(),
          });
          const started = again.line.worksOrderNo!;
          yield* sql`UPDATE works_orders SET status = 'in_progress' WHERE wo_no = ${started}`;
          yield* sql`UPDATE works_orders SET job_sheet_printed_at = now() WHERE wo_no = ${waiting}`;

          // Planning lists the job nobody has started, with the steps to choose a machine for.
          const toChoose = (yield* queues.listJobsWithoutRoute({})).filter((j) =>
            [waiting, started].includes(j.woNo),
          );
          expect(toChoose.map((j) => [j.woNo, j.hasRoute, j.machineToChoose])).toEqual([
            [waiting, true, `${gluing}, ${tbd}`],
          ]);

          const left = yield* quotes.getMissingRouteSteps({ specNo, versionNo: 1 });
          expect(left.steps.map((st) => st.label)).toEqual([gluing, tbd]);
          expect(left.jobs.map((j) => [j.woNo, j.leftAlone === null])).toEqual([
            [waiting, true],
            [started, false],
          ]);

          const job = (woNo: number) => production.getWorksOrder({ woNo });
          const route = (steps: ReadonlyArray<{ readonly machineCode: string }>) =>
            steps.map((st) => st.machineCode);
          const before = yield* job(started);
          const one = yield* quotes.addMissingRouteSteps({
            specNo,
            versionNo: 1,
            machines: [{ step: "gluing", machineCode: glue }],
          });
          expect(one.steps.map((st) => st.label)).toEqual([tbd]);
          const item = yield* specs.getSpec({ specNo });
          expect(route(item.route)).toEqual([print, glue]);
          expect(item.route[1]!.setupMinutes).toBeGreaterThan(0);
          expect(item.jobNotes).toBe(`Not on the route (no RL One machine): ${tbd}`);
          const now = yield* job(waiting);
          expect(route(now.operations)).toEqual([print, glue]);
          expect(now.jobNotes).toBe(item.jobNotes);
          expect(now.jobSheetPrintedAt).toBeNull();

          // The rest: the note is gone from both, and from the item's internal notes.
          yield* quotes.addMissingRouteSteps({
            specNo,
            versionNo: 1,
            machines: [{ step: "tbd", machineCode: hand }],
          });
          const done = yield* specs.getSpec({ specNo });
          expect(new Set(route(done.route))).toEqual(new Set([print, glue, hand]));
          expect(done.jobNotes).toBe("");
          expect(done.internalNotes).not.toContain("no RL One machine");
          expect((yield* job(waiting)).jobNotes).toBe("");
          // The job that had started is as it was, note and all.
          const after = yield* job(started);
          expect(route(after.operations)).toEqual([print]);
          expect(after.jobNotes).toBe(before.jobNotes);

          // The next quote's gluing goes on that machine by itself; "to be decided" asks again.
          const next = yield* quoteFor("slotted", slotted);
          const asked = yield* quotes.previewQuoteConversion({ quoteNo: next.quote.quoteNo });
          expect(asked.steps.map((st) => [st.step, st.machineCode])).toEqual([
            ["jumboprint", print],
            ["gluing", glue],
            ["tbd", null],
          ]);
          // A machine sent for a step whose rate has one by now wins, for that item only: with its
          // gluing off the route again, the item takes the hand bench and the rate keeps the gluer.
          const [other] = yield* sql<{ id: number }>`
            SELECT v.id FROM spec_versions v JOIN specs s ON s.id = v.spec_id
            WHERE s.item_no = ${specNo} AND v.version_no = 1
          `;
          const note = `Not on the route (no RL One machine): ${gluing}`;
          yield* sql`UPDATE spec_versions SET job_notes = ${note} WHERE id = ${other!.id}`;
          yield* sql`
            DELETE FROM spec_route_ops WHERE spec_version_id = ${other!.id} AND machine_code <> ${print}
          `;
          const known = yield* quotes.getMissingRouteSteps({ specNo, versionNo: 1 });
          expect(known.steps.map((st) => [st.machineCode, st.problem])).toEqual([[glue, null]]);
          yield* quotes.addMissingRouteSteps({
            specNo,
            versionNo: 1,
            machines: [{ step: "gluing", machineCode: hand }],
          });
          expect(route((yield* specs.getSpec({ specNo })).route)).toEqual([print, hand]);
          const unchanged = yield* quotes.previewQuoteConversion({ quoteNo: next.quote.quoteNo });
          expect(unchanged.steps.find((st) => st.step === "gluing")!.machineCode).toBe(glue);

          // Picked while converting, it goes straight on the route.
          const straight = yield* quotes.convertQuote({
            quoteNo: next.quote.quoteNo,
            machines: [{ step: "tbd", machineCode: hand }],
          });
          const second = yield* specs.getSpec({ specNo: straight.specNo });
          expect(new Set(route(second.route))).toEqual(new Set([print, glue, hand]));
          expect(second.jobNotes).toBe("");
        }).pipe(withQuoting({})),
      60_000,
    );

    it.effect(
      "a custom quote's step on a Boxes machine, or one only Setup has, lands on that machine",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const quotes = yield* RpcTest.makeClient(QuoteRpcs);
          const grade = freshGrade();
          const mill = yield* fixtures.supplier();
          const book = yield* priceBook(grade, mill);
          yield* material(`${grade} C`, [mill]);
          const ao = yield* machine;
          const saw = yield* machine;
          const setup = yield* quotes.getQuotingSetup();
          expect(setup.machines.map((m) => m.code)).toEqual(expect.arrayContaining([ao, saw]));
          // Production sees quotes, but no costs: the machines' rates stay out.
          const hidden = yield* quotes.getQuotingSetup().pipe(asRoles(["production"]));
          expect(hidden.machines).toEqual([]);

          yield* withQuoting({ aopack: ao })(
            Effect.gen(function* () {
              const step = { setupMin: 10, runPerHr: 500, basis: "sheets", boardIdx: null };
              const { quote } = yield* quoteFor("custom", (d) => ({
                ...(d as object),
                blank: { w: 20, l: 30 },
                board: [
                  {
                    desc: "ZZ tray",
                    board: quoteBoard(grade, book),
                    sheetW: 22,
                    sheetL: 32,
                    outs: 1,
                    piecesPerUnit: 1,
                  },
                ],
                ops: [
                  { ...step, workcenterId: "box:aopack", desc: "ZZ slot", crew: null },
                  { ...step, workcenterId: `machine:${saw}`, desc: "ZZ trim", crew: null },
                ],
              }));
              const { specNo } = yield* quotes.convertQuote({ quoteNo: quote.quoteNo });
              const steps = yield* sql`
                SELECT r.machine_code AS machine
                FROM spec_route_ops r JOIN spec_versions v ON v.id = r.spec_version_id
                JOIN specs s ON s.id = v.spec_id WHERE s.item_no = ${specNo} ORDER BY r.seq
              `;
              expect(steps).toEqual([{ machine: ao }, { machine: saw }]);
            }),
          );
        }),
      60_000,
    );

    // As an old quote was read in: two empty steps, the board only in words.
    const importedTray = (d: unknown) => ({
      ...(d as object),
      style: "Tray",
      dims: { L: 16, W: 12, D: 3 },
      columns: { mode: "qty", values: [500, 1000] },
      board: [{ desc: "ZZ DW kraft" }],
      ops: [{}, {}],
      tooling: [{ desc: "ZZ jig", cost: 60, billing: "absorb" }],
    });

    it.effect(
      "a tray quoted as Custom is found under trays, and moves there with its typed prices",
      () =>
        Effect.gen(function* () {
          const quotes = yield* RpcTest.makeClient(QuoteRpcs);
          const { quote, customerCode } = yield* quoteFor("custom", importedTray, {
            internalNotes: "ZZ call before shipping",
          });
          const q = { quoteNo: quote.quoteNo };
          const typed = { "500": 3.217, "1000": 2.85 };
          const before = yield* quotes.saveQuote({ ...q, priceOverrides: typed });
          const found = (quoteType: QuoteTypeId) =>
            quotes
              .listQuotes({ customerCode: customerCode as never, quoteType })
              .pipe(Effect.map((rows) => rows.map((r) => r.quoteNo)));
          expect(yield* found("tray")).toEqual([quote.quoteNo]);
          expect(yield* found("custom")).toEqual([quote.quoteNo]);
          expect(yield* found("slotted")).toEqual([]);

          const lost = "Tooling RL absorbs: ZZ jig, $60.00";
          const [preview] = yield* quotes.previewQuoteTypeChange({ quoteNos: [quote.quoteNo] });
          expect(preview).toMatchObject({
            ...q,
            style: "Tray",
            to: "tray",
            blocked: null,
            lost: [lost],
            clearsApproval: false,
          });
          expect(
            preview?.breaks.map((b) => [b.quantity, b.unitPrice, b.newUnitPrice, b.typed]),
          ).toEqual([
            [500, 3.217, 3.217, true],
            [1000, 2.85, 2.85, true],
          ]);
          // Only looked at: nothing is saved.
          expect((yield* quotes.getQuote(q)).quoteType).toBe("custom");

          const moved = yield* quotes.changeQuoteType({ ...q, to: "tray" });
          expect(moved).toMatchObject({
            ...q,
            reference: before.reference,
            quoteType: "tray",
            title: before.title,
            customerCode,
            internalNotes: "ZZ call before shipping",
            priceOverrides: typed,
            inputs: { L: 16, W: 12, D: 3, board: { wall: "DW" }, machines: { aopack: true } },
          });
          const prices = (x: Quote) => x.breaks.map((b) => [b.quantity, b.unitPrice, b.total]);
          expect(prices(moved)).toEqual(prices(before));
          const note = (x: Quote) => x.events.find((e) => e.action === "type_changed")?.note;
          expect(note(moved)).toBe(`From Custom to Trays. Not carried across: ${lost}`);
          // What was left behind names costs, which go with the workings.
          const seen = yield* quotes.getQuote(q).pipe(asRoles(["readonly"]));
          expect(note(seen)).toBe("From Custom to Trays");

          // Someone with it still open as Custom can't save those inputs over the tray's.
          const stale = yield* quotes
            .saveQuote({ ...q, quoteType: "custom", inputs: before.inputs })
            .pipe(Effect.flip);
          expect(stale).toMatchObject({ _tag: "InvalidState" });
          expect((yield* quotes.getQuote(q)).inputs).toEqual(moved.inputs);
          const twice = yield* quotes.changeQuoteType({ ...q, to: "pad" }).pipe(Effect.flip);
          expect(twice).toMatchObject({
            _tag: "InvalidState",
            message: "Only a Custom quote is moved to another type; this one is Trays",
          });
        }).pipe(withQuoting({})),
      60_000,
    );

    it.effect(
      "says why a quote can't be moved, in the order asked, and refuses to move it",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const quotes = yield* RpcTest.makeClient(QuoteRpcs);
          const display = (yield* quoteFor("custom", (d) => ({
            ...importedTray(d),
            style: "Display",
          }))).quote.quoteNo;
          const sent = (yield* quoteFor("custom", importedTray)).quote.quoteNo;
          yield* sql`UPDATE quotes SET status = 'sent' WHERE quote_no = ${sent}`;

          const changes = yield* quotes.previewQuoteTypeChange({ quoteNos: [sent, display] });
          expect(changes.map((c) => [c.quoteNo, c.to, c.blocked])).toEqual([
            [sent, "tray", "The quote is sent and kept as sent; requote it to change it"],
            [display, null, 'Pick its type: its style is "Display"'],
          ]);
          // A person may know better than its style.
          const [picked] = yield* quotes.previewQuoteTypeChange({
            quoteNos: [display],
            to: "diecut",
          });
          expect(picked).toMatchObject({ to: "diecut", blocked: null });

          const refused = yield* quotes
            .changeQuoteType({ quoteNo: sent, to: "tray" })
            .pipe(Effect.flip);
          expect(refused).toMatchObject({ _tag: "InvalidState" });
          expect((yield* quotes.getQuote({ quoteNo: sent })).quoteType).toBe("custom");
        }).pipe(withQuoting({})),
      60_000,
    );
  });
