import { expect, layer } from "@effect/vitest";
import {
  PurchasingRpcs,
  type Quote,
  QuoteRpcs,
  type QuoteTypeId,
  SalesOrderRpcs,
  SpecRpcs,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { PurchasingHandlers } from "../src/purchasing/handlers.ts";
import { QuoteHandlers } from "../src/quoting/handlers.ts";
import { SalesOrderHandlers } from "../src/sales/handlers.ts";
import { SpecHandlers } from "../src/specs/handlers.ts";
import { fixtures, testLayer, zz } from "./support.ts";

/**
 * Converting a quote of every type with the real engines (docs/quote-to-invoice-gaps.md 1.1
 * to 1.3, 1.6, 1.8, 2.5): the spec gets the board, style, sizes, packing and route the quote
 * holds, and the job a converted order raises reaches Board to order. Made-up ZZ data only.
 *
 * Board grades are free text matched on their grade key, and the database is shared by every
 * run, so each run quotes a grade key no one else has ("ECT" + a random number).
 *
 * These tests change the shared quoting settings and rate tables, as `quoting-quotes.test.ts`
 * does, so that file runs them (`quoteConversionSuite()`) after its own: two files changing
 * the same rows in parallel would see each other's settings.
 */

const TestLive = testLayer(
  Layer.mergeAll(QuoteHandlers, SpecHandlers, SalesOrderHandlers, PurchasingHandlers),
);

const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));
const firstId = <E, R>(rows: Effect.Effect<ReadonlyArray<unknown>, E, R>) =>
  rows.pipe(
    Effect.flatMap(decodeIds),
    Effect.map((r) => r[0]!.id),
    Effect.orDie,
  );

/** A grade key no other run quotes: "ECT" and six random digits. */
const freshGrade = () => `ECT${100000 + Math.floor(Math.random() * 899999)}`;

/** A price book for `grade` (single and double wall, every flute) sold by `supplierCode`. */
const priceBook = (grade: string, supplierCode: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const code = zz("B");
    const body = {
      source: "ZZ test list",
      tiers: [{ key: "t1", label: "Any", minMsf: 0 }],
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
          prices: [100],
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
          prices: [180],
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
const material = (text: string, supplierCodes: ReadonlyArray<string>) =>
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
const withQuoting =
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
  extra: { readonly internalNotes?: string; readonly notesDoc?: Quote["notesDoc"] } = {},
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

          yield* withQuoting({ gluing: glue, jumboprint: print })(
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
                  print: { colours: 2, coverage: 20 },
                  freight: { truck: 0, perPallet: 300, orderQty: null },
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

              const preview = yield* quotes.previewQuoteConversion({ quoteNo: quote.quoteNo });
              expect(preview.boardRequired).toBe(true);
              expect(preview.boardLabel).toContain(grade.replace("ECT", ""));
              expect(preview.suggestedBoard).toEqual({ kind: "supplier", id: millGrade });
              expect(preview.boards.filter((b) => b.matches).map((b) => b.id)).toEqual(
                expect.arrayContaining(board.supplierMaterialIds),
              );
              expect(preview.boards[0]?.matches).toBe(true);
              expect(preview.palletQty).toBe(300);
              expect(preview.colours).toBe(2);
              expect(preview.ratesKey).toBe("boxes");
              // "To be decided" names no machine: the dialog warns of it.
              const byProblem = (p: string | null) =>
                preview.steps.filter((s) => s.problem === p).map((s) => s.machineCode);
              expect(byProblem(null).sort()).toEqual([glue, print].sort());
              expect(byProblem("no_machine")).toEqual([null]);

              const result = yield* quotes.convertQuote({
                quoteNo: quote.quoteNo,
                order: { breakSeq: 1, customerOrderRef: "ZZ-PO" },
              });
              expect(result.salesOrderNo).not.toBeNull();
              const spec = yield* specs.getSpec({ specNo: result.specNo });
              expect(spec.supplierMaterialId).toBe(millGrade);
              expect(spec.stockBoardPartId).toBeNull();
              expect(spec.styleId).toBe(preview.suggestedStyleId);
              expect(spec.blankWidth16ths).toBeGreaterThan(0);
              expect(spec.blankLength16ths).toBeGreaterThan(0);
              expect(spec.length16ths).toBeGreaterThan(0);
              expect(spec.palletQty).toBe(300);
              expect(spec.closure).toBe("glue");
              expect(spec.joint).toBe("internal");
              expect(spec.printed).toBe(true);
              expect(spec.printMethod).toBe("flexo");
              expect(spec.colours).toEqual(["Colour 1", "Colour 2"]);
              expect(spec.deliveryAddressId).toBe(addressId);
              expect(spec.route.map((r) => r.machineCode).sort()).toEqual([glue, print].sort());
              expect(spec.jobNotes).toContain(`From quote ${quote.reference}`);
              expect(spec.jobNotes).toContain("ZZ watch the glue flap");
              expect(spec.jobNotes).toContain("Steps with no RL One machine:");
              expect(spec.specialRequirements).toBe(
                "Artwork\n- ZZ logo on two panels\n[x] ZZ proof signed",
              );

              const order = yield* orders.getSalesOrder({ orderNo: result.salesOrderNo! });
              expect(order.deliveryAddressId).toBe(addressId);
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

              // The spec leads back to its quote (1.6).
              const source = yield* quotes.listQuotes({ specNo: result.specNo });
              expect(source.map((q) => q.quoteNo)).toEqual([quote.quoteNo]);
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
                    die: { cost: 0, existingId: "ZZDIE7" },
                  },
                  b,
                ),
              board: true,
              dieRef: "ZZDIE7",
            },
            {
              type: "partition",
              inputs: (d) => withBoard({ ...d, material: "board" }, b),
              board: true,
              joint: "none",
            },
            {
              type: "partition",
              inputs: (d) => ({ ...d, material: "chip" }),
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
                  board: (lines.length > 0 ? lines : [{}]).map((l) => ({ ...l, board: b })),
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
            expect(spec.status, c.type).toBe("pending");
            expect(spec.supplierMaterialId, c.type).toBe(c.board ? millGrade : null);
            expect(spec.description, c.type).not.toBe("");
            expect(spec.altRef, c.type).toBe(`Quote ${quote.reference}`);
            expect(spec.qtyBreaks.length, c.type).toBeGreaterThan(0);
            if (c.joint) expect(spec.joint, c.type).toBe(c.joint);
            if (c.dieRef) {
              expect(spec.dieCut, c.type).toBe(true);
              expect(spec.dieRef, c.type).toBe(c.dieRef);
            }
            if (c.blank !== false && c.type !== "sheeter") {
              expect(spec.blankWidth16ths, c.type).toBeGreaterThan(0);
            }
          }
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
      "an account on stop gets its item but no order",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const quotes = yield* RpcTest.makeClient(QuoteRpcs);
          const { quote, customerCode } = yield* quoteFor("kitting", (d) => d);
          yield* sql`UPDATE customers SET credit_status = 'on_stop' WHERE code = ${customerCode}`;
          const refused = yield* quotes
            .convertQuote({ quoteNo: quote.quoteNo, order: { breakSeq: 1 } })
            .pipe(Effect.flip);
          expect(refused._tag).toBe("InvalidState");
          const result = yield* quotes.convertQuote({ quoteNo: quote.quoteNo });
          expect(result.salesOrderNo).toBeNull();
        }).pipe(withQuoting({})),
      60_000,
    );
  });
