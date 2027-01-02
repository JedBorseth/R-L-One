import { expect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { ProductionHandlers } from "../src/production/handlers.ts";
import { QuoteHandlers } from "../src/quoting/handlers.ts";
import { ItemRebuildHandlers } from "../src/quoting/item-rebuild-handlers.ts";
import { OrderEntryHandlers, SalesOrderHandlers } from "../src/sales/handlers.ts";
import { SpecHandlers } from "../src/specs/handlers.ts";
import { firstId, freshGrade, material, priceBook, withQuoting } from "./quote-conversion.suite.ts";
import { asRoles, fixtures, layer, refusedAs, rpc, sql, testLayer, zz } from "./support.ts";

/**
 * Rebuilding an old item from a quote of it (docs/quoting.md, "Rebuild an item from a quote"),
 * with the real engines and made-up ZZ items. Run by `quoting-quotes.test.ts` beside the
 * conversion tests, whose shared settings and rate tables these change too.
 */

const TestLive = testLayer(
  Layer.mergeAll(
    ItemRebuildHandlers,
    QuoteHandlers,
    SpecHandlers,
    SalesOrderHandlers,
    OrderEntryHandlers,
    ProductionHandlers,
  ),
);

const machine = fixtures.machine();

/** Points the Boxes rate table's rows at `codes`, until `withQuoting` puts the table back. */
const machinesAre = (codes: Readonly<Record<string, string>>) =>
  Effect.gen(function* () {
    const machines = Object.entries(codes).map(([key, machineCode]) => ({ key, machineCode }));
    yield* sql`
      INSERT INTO quoting_rates (rates_key, value)
      VALUES ('boxes', ${JSON.stringify({ machines })}::jsonb)
      ON CONFLICT (rates_key) DO UPDATE SET value = excluded.value
    `;
  });

/**
 * An old die cut: its route is one guillotine step, its die number and references are kept as
 * text, it has 400 in stock and one open order whose job nobody has started.
 */
const oldDieCut = Effect.gen(function* () {
  const grade = freshGrade();
  const mill = yield* fixtures.supplier();
  // Bought from one mill and priced from another's list.
  const priced = yield* fixtures.supplier();
  yield* priceBook(grade, priced);
  const board = yield* material(`${grade} C`, [mill]);
  const [guillotine, rotary, sheeter] = [yield* machine, yield* machine, yield* machine];
  yield* machinesAre({ guillotine, rotary, sheeter });
  yield* sql`UPDATE machines SET description = 'ZZ Guillotine' WHERE code = ${guillotine}`;
  const customerCode = yield* fixtures.customer();
  const item = yield* fixtures.spec(customerCode, { machines: [guillotine] });
  yield* sql`
    UPDATE spec_versions SET
      description = 'ZZ old tray', joint = 'none', die_cut = true, die_ref = 'ZZ-D7',
      blank_width_16ths = 320, blank_length_16ths = 480,
      supplier_material_id = ${board.supplierMaterialIds[0]!},
      customer_ref = 'ZZ-REF 9', job_notes = 'ZZ stack face down',
      special_requirements = 'ZZ no print marks', pallet_qty = 600
    WHERE id = ${item.specVersionId}
  `;
  const { line } = yield* rpc.createOrderFromSpec({
    specNo: item.specNo as never,
    quantity: 1000,
    dueOn: "2030-01-15" as never,
  });
  const partId = yield* firstId(sql`
    SELECT id FROM parts WHERE spec_version_id = ${item.specVersionId} AND kind = 'finished'
  `);
  yield* sql`
    INSERT INTO pallets (part_id, quantity, unit_cost) VALUES (${partId}, 400, 0.5)
  `;
  return {
    ...item,
    specNo: item.specNo as never,
    woNo: line.worksOrderNo!,
    rotary,
    guillotine,
    priced,
    supplierMaterialId: board.supplierMaterialIds[0]!,
  };
}).pipe(Effect.orDie);

export const itemRebuildSuite = () =>
  layer(TestLive)("rebuilding an item from a quote", (it) => {
    it.within(withQuoting({}))(
      "an old die cut with only a guillotine step is the same item with every step timed",
      function* () {
        const item = yield* oldDieCut;
        const { specNo } = item;

        const start = yield* rpc.getItemRebuild({ specNo });
        expect(start).toMatchObject({ versionNo: 1, quoteType: "diecut", open: null });
        const quote = yield* rpc.startItemRebuild({
          specNo,
          versionNo: 1,
          quoteType: "diecut",
        });
        expect(quote.rebuild).toMatchObject({ specNo, versionNo: 1 });
        expect(quote.customerCode).toBe((yield* rpc.getSpec({ specNo })).customerCode);
        const seeded = quote.inputs as {
          readonly dcMachine: string;
          readonly columns: { readonly values: ReadonlyArray<number> };
        };
        expect(seeded.columns.values).toEqual([500, 1000]);
        // The item never said what cuts it, so the quote starts on the usual die cutter.
        expect(seeded.dcMachine).toBe("rotary");
        // It keeps its own board, and who was priced is told, so the dialog can say they differ.
        const converts = yield* rpc.previewQuoteConversion({ quoteNo: quote.quoteNo });
        expect(converts.suggestedBoard).toEqual({
          kind: "supplier",
          id: item.supplierMaterialId,
        });
        expect(converts.pricedBy[0]).toMatchObject({ supplierCode: item.priced });
        expect(converts.boards.find((b) => b.id === item.supplierMaterialId)?.matches).toBe(true);

        // One rebuild at a time, and it is not a quote to make a new item of.
        const again = yield* rpc
          .startItemRebuild({ specNo, versionNo: 1, quoteType: "diecut" })
          .pipe(Effect.flip);
        expect(again.message).toContain(quote.reference);
        yield* rpc.convertQuote({ quoteNo: quote.quoteNo }).pipe(refusedAs("InvalidState"));

        const keep = { quoteNo: quote.quoteNo, prices: "item", approve: true } as const;
        const preview = yield* rpc.previewItemRebuild({ ...keep, moveStock: false });
        expect(preview).toMatchObject({
          refusal: null,
          fromVersionNo: 1,
          toVersionNo: 2,
          stockVersionNo: 1,
          freeStock: 400,
          sizeChanged: false,
          jobsToStart: [item.woNo],
        });
        const row = (label: string) => preview.rows.find((r) => r.label === label);
        // A die cut's quote has no guillotine step: said, not dropped quietly.
        expect(preview.rows.filter((r) => r.state === "lost").map((r) => r.label)).toEqual([
          "ZZ Guillotine step",
        ]);
        expect(row("Die number")).toMatchObject({ before: "ZZ-D7", state: "same" });
        expect(row("Customer ref")).toMatchObject({ before: "ZZ-REF 9", state: "same" });
        expect(row("Price each")).toMatchObject({ state: "same" });
        // The item's own prices beside what it would cost now, for who sees both.
        const sells = preview.breaks;
        expect(sells.map((b) => b.quantity)).toEqual([500, 1000]);
        expect(sells.every((b) => b.priceEach !== null && b.totalCostPer1000! > 0)).toBe(true);
        expect(row("Sheet")).toMatchObject({ before: "", state: "added" });
        expect(row("Steps, set-up and speed")?.state).toBe("changed");
        // Looking saved nothing.
        expect((yield* rpc.getSpec({ specNo })).versions).toHaveLength(1);

        // Approving is for those who may, as on the item page.
        yield* rpc
          .applyItemRebuild({ ...keep, moveStock: false })
          .pipe(asRoles(["sales"]), refusedAs("Forbidden"));

        const applied = yield* rpc.applyItemRebuild({ ...keep, moveStock: true });
        expect(applied).toMatchObject({ specNo, versionNo: 2, jobsToStart: [item.woNo] });
        expect(applied.quote.specNo).toBe(specNo);

        const now = yield* rpc.getSpec({ specNo });
        expect(now).toMatchObject({
          versionNo: 2,
          status: "approved",
          description: "ZZ old tray",
          dieCut: true,
          dieRef: "ZZ-D7",
          customerRef: "ZZ-REF 9",
          specialRequirements: "ZZ no print marks",
          palletQty: 600,
        });
        expect(now.jobNotes).toContain("ZZ stack face down");
        expect([now.blankWidth16ths, now.blankLength16ths].sort()).toEqual([320, 480]);
        expect(now.sheetDeckle16ths * now.sheetChop16ths).toBeGreaterThan(0);
        expect(now.qtyBreaks.map((b) => [b.quantity, b.priceEach])).toEqual([
          [500, 2],
          [1000, 1.5],
        ]);
        const steps = now.route.map((op) => op.machineCode);
        expect(steps).toContain(item.rotary);
        for (const op of now.route) {
          expect(op.setupMinutes).toBeGreaterThan(0);
          expect(op.runSpeed).toBeGreaterThan(0);
        }
        // The stock came across because it was asked to; the old version is as it was.
        expect(now.versions.map((v) => [v.versionNo, v.stock])).toEqual([
          [1, 0],
          [2, 400],
        ]);
        const old = yield* rpc.getSpec({ specNo, versionNo: 1 });
        expect(old.route.map((op) => op.machineCode)).toEqual([item.guillotine]);

        // The order is still the item's, and its job can be switched to the new version.
        const [line] = yield* rpc.listOutdatedOrderLines({ specNo });
        expect(line).toMatchObject({ woNo: item.woNo, lockedReason: null });
        yield* rpc.changeOrderLineItem({
          lineId: line!.lineId,
          specNo,
          versionNo: 2,
        });
        const sheet = yield* rpc.getJobSheet({ woNo: item.woNo });
        expect(sheet.operations.map((op) => op.machineCode)).toEqual(steps);

        expect(now.versions.find((v) => v.versionNo === 2)?.versionReason).toBe(
          `Rebuilt from ${item.specNo} with quote ${quote.reference}`,
        );
        // Order entry knows it for an item they have ordered, though not this version.
        const [listed] = yield* rpc.listOrderItems({
          customerCode: now.customerCode,
          specNo,
        });
        expect(listed).toMatchObject({ versionNo: 2 });
        expect(listed!.lastOrderedOn).not.toBeNull();

        // A quote is applied once.
        yield* rpc.applyItemRebuild({ ...keep, moveStock: false }).pipe(refusedAs("InvalidState"));
        expect((yield* rpc.getItemRebuild({ specNo })).open).toBeNull();
      },
      60_000,
    );

    it.within(withQuoting({}))(
      "a partition held as one cell gets its piece list and the sheets its jobs need",
      function* () {
        const grade = freshGrade();
        const mill = yield* fixtures.supplier();
        const book = yield* priceBook(grade, mill);
        const board = yield* material(`${grade} C`, [mill]);
        const customerCode = yield* fixtures.customer();
        const { specNo: made, specVersionId } = yield* fixtures.spec(customerCode);
        const specNo = made as never;
        // One small square, one out of a sheet: a job for 1,000 asks for 1,000 small squares.
        yield* sql`
            UPDATE spec_versions SET
              description = 'ZZ 12 cell partition', length_16ths = 48, width_16ths = 48,
              depth_16ths = 160, blank_width_16ths = 48, blank_length_16ths = 48,
              supplier_material_id = ${board.supplierMaterialIds[0]!}
            WHERE id = ${specVersionId}
          `;
        const start = yield* rpc.getItemRebuild({ specNo });
        expect(start.quoteType).toBe("partition");
        const quote = yield* rpc.startItemRebuild({
          specNo,
          versionNo: 1,
          quoteType: "partition",
        });
        expect(quote.rebuild!.notes.join(" ")).toContain("is one cell");
        expect(quote.inputs).toMatchObject({ cellType: "12 cell - 3 x 4", H: 10 });

        const inputs = quote.inputs as { readonly board: object; readonly cutting: object };
        yield* rpc.saveQuote({
          quoteNo: quote.quoteNo,
          inputs: {
            ...inputs,
            L: 12,
            W: 10,
            board: { ...inputs.board, supplier: book },
            cutting: {
              ...inputs.cutting,
              method: "diecut",
              together: false,
              dies: { long: { out: 6, w: 0, l: 0 }, short: { out: 8, w: 0, l: 0 } },
            },
          },
        });
        const preview = yield* rpc.previewItemRebuild({
          quoteNo: quote.quoteNo,
          prices: "item",
          approve: true,
          moveStock: false,
        });
        // Its pieces slot together: a joint is nothing it could lose.
        expect(preview.rows.map((r) => r.label)).not.toContain("Joint");
        const applied = yield* rpc.applyItemRebuild({
          quoteNo: quote.quoteNo,
          prices: "quote",
          approve: true,
          moveStock: false,
        });
        expect(applied).toMatchObject({ specNo, versionNo: 2 });
        const now = yield* rpc.getSpec({ specNo });
        expect(now.partitionPieces?.pieces.map((p) => [p.key, p.perUnit])).toEqual([
          ["long", 2],
          ["short", 3],
        ]);
        // The quote's prices were asked for.
        const saved = yield* rpc.getQuote({ quoteNo: quote.quoteNo });
        expect(now.qtyBreaks.map((b) => b.priceEach)).toEqual(saved.breaks.map((b) => b.unitPrice));

        const { line } = yield* rpc.createOrderFromSpec({
          specNo,
          quantity: 1000,
          dueOn: "2030-01-15" as never,
        });
        const sheet = yield* rpc.getJobSheet({ woNo: line.worksOrderNo! });
        expect(sheet.partition?.pieces).toHaveLength(2);
        // 2,000 long pieces 6 out, 3,000 short pieces 8 out.
        expect(sheet.board?.sheetsRequired).toBe(334);
        expect(sheet.secondComponent?.sheetsRequired).toBe(375);
      },
      60_000,
    );

    it.within(withQuoting({}))(
      "a later version nobody approved is named, and is rebuilt from or discarded",
      function* () {
        const item = yield* oldDieCut;
        const { specNo } = item;
        yield* rpc.raiseSpecVersion({ specNo, versionReason: "ZZ wrong size" });

        // It starts from the version orders use, and says there is a later one.
        const start = yield* rpc.getItemRebuild({ specNo });
        expect(start).toMatchObject({
          versionNo: 1,
          newer: [{ versionNo: 2, status: "pending", reason: "ZZ wrong size" }],
        });
        const begin = { specNo, versionNo: 1, quoteType: "diecut" } as const;
        const quote = yield* rpc.startItemRebuild(begin);
        expect(quote.rebuildsItem).toBe(true);
        expect(quote.rebuild!.notes[0]).toContain('("ZZ wrong size")');
        yield* rpc.deleteQuote({ quoteNo: quote.quoteNo });

        // Rebuilt from the pending one, the stock asked about is the approved one's.
        expect((yield* rpc.getItemRebuild({ specNo, versionNo: 2 })).newer).toEqual([]);
        const pending = yield* rpc.startItemRebuild({ ...begin, versionNo: 2 });
        const choices = {
          quoteNo: pending.quoteNo,
          prices: "item",
          approve: true,
          moveStock: true,
        } as const;
        expect(yield* rpc.previewItemRebuild(choices)).toMatchObject({
          refusal: null,
          fromVersionNo: 2,
          stockVersionNo: 1,
          freeStock: 400,
        });
        yield* rpc.deleteQuote({ quoteNo: pending.quoteNo });

        // Discarded, it is marked dead and the quote has nothing to say of it.
        const alone = yield* rpc.startItemRebuild({ ...begin, discardNewer: true });
        expect(alone.rebuild!.notes.join(" ")).not.toContain("ZZ wrong size");
        expect((yield* rpc.getSpec({ specNo, versionNo: 2 })).status).toBe("dead");
        const applied = yield* rpc.applyItemRebuild({ ...choices, quoteNo: alone.quoteNo });
        const made = yield* rpc.getSpec({ specNo, versionNo: applied.versionNo });
        expect(made.versions.find((v) => v.versionNo === applied.versionNo)?.stock).toBe(400);
      },
      60_000,
    );

    it.within(withQuoting({}))(
      "an old slotted box or pad whose style is keyed by hand opens as one, and keeps its style",
      function* () {
        const grade = freshGrade();
        const mill = yield* fixtures.supplier();
        yield* priceBook(grade, mill);
        const board = yield* material(`${grade} C`, [mill]);
        const customerCode = yield* fixtures.customer();
        for (const [styleNo, quoteType, depth] of [
          ["0201", "slotted", 160],
          ["0901", "pad", 0],
        ] as const) {
          // As Setup has them: no layout, sizes entered by hand. Not live, so no other test
          // picks it.
          const styleId = yield* firstId(sql`
              INSERT INTO styles (style_no, flute_code, description, dims_mode, manual_dimensions, live)
              VALUES (${styleNo}, 'C', 'ZZ keyed', 'manual', true, false)
              ON CONFLICT (style_no, flute_code) DO UPDATE SET description = styles.description
              RETURNING id
            `);
          const { specNo: made, specVersionId } = yield* fixtures.spec(customerCode);
          const specNo = made as never;
          yield* sql`
              UPDATE spec_versions SET
                description = 'ZZ old item', style_id = ${styleId}, joint = 'internal',
                length_16ths = 320, width_16ths = 240, depth_16ths = ${depth},
                blank_width_16ths = 400, blank_length_16ths = 1146,
                supplier_material_id = ${board.supplierMaterialIds[0]!}
              WHERE id = ${specVersionId}
            `;
          expect((yield* rpc.getItemRebuild({ specNo })).quoteType).toBe(quoteType);
          const quote = yield* rpc.startItemRebuild({ specNo, versionNo: 1, quoteType });
          expect(quote.inputs).toMatchObject({ L: 20, W: 15 });
          const { versionNo } = yield* rpc.applyItemRebuild({
            quoteNo: quote.quoteNo,
            prices: "item",
            approve: true,
            moveStock: false,
          });
          expect((yield* rpc.getSpec({ specNo, versionNo })).styleId).toBe(styleId);
        }
      },
      60_000,
    );

    it.within(withQuoting({}))(
      "what somebody corrected by hand is filled in, and can be kept over the quote's",
      function* () {
        const item = yield* oldDieCut;
        const { specNo, guillotine } = item;
        const about = { prices: "item", approve: true, moveStock: false } as const;
        const first = yield* rpc.startItemRebuild({
          specNo,
          versionNo: 1,
          quoteType: "diecut",
        });
        yield* rpc.applyItemRebuild({ ...about, quoteNo: first.quoteNo });
        const costed = yield* rpc.getSpec({ specNo });
        // Bigger sheet and trim, and a step put first, from before an item said its costing was
        // out of date.
        const versionId = yield* firstId(sql`
            UPDATE spec_versions v SET
              sheet_deckle_16ths = sheet_deckle_16ths + 16, sheet_chop_16ths = sheet_chop_16ths + 16,
              trim_deckle_16ths = trim_deckle_16ths + 16, trim_chop_16ths = trim_chop_16ths + 16
            FROM specs s WHERE s.id = v.spec_id AND s.item_no = ${specNo} AND v.version_no = 2
            RETURNING v.id
          `);
        yield* sql`
            INSERT INTO spec_route_ops (spec_version_id, seq, machine_code, setup_minutes, run_speed, operators)
            VALUES (${versionId}, 5, ${guillotine}, 7, 900, 1)
          `;
        const old = yield* rpc.getSpec({ specNo });

        const quote = yield* rpc.startItemRebuild({
          specNo,
          versionNo: 2,
          quoteType: "diecut",
        });
        expect(quote.rebuild!.notes.join(" ")).toMatch(/changed after it was costed.*sheet .* → /);
        const inputs = quote.inputs as {
          readonly dieSheet: { readonly trimW: number; readonly trimL: number };
        };
        const { quoteNo } = quote;
        const asFilled = yield* rpc.previewItemRebuild({ ...about, quoteNo });
        const row = (label: string) => asFilled.rows.find((r) => r.label === label);
        expect(row("Sheet")).toMatchObject({ state: "same", keep: null });
        expect(row("Trim")).toMatchObject({ state: "same" });
        // The step the quote has no place for is named, with what to ask for to keep it.
        expect(row("ZZ Guillotine step")).toMatchObject({ state: "lost", keepStep: guillotine });

        // Somebody takes the trim off the quote: the item can keep its own.
        yield* rpc.saveQuote({
          quoteNo,
          inputs: { ...inputs, dieSheet: { ...inputs.dieSheet, trimW: 0, trimL: 0 } },
        });
        const trimmed = yield* rpc.previewItemRebuild({ ...about, quoteNo });
        expect(trimmed.rows.find((r) => r.label === "Sheet")).toMatchObject({
          state: "changed",
          keep: "sheet",
        });
        expect(trimmed.rows.find((r) => r.label === "Trim")?.keep).toBe("sheet");
        const { versionNo } = yield* rpc.applyItemRebuild({
          ...about,
          quoteNo,
          keep: ["sheet"],
          keepSteps: [guillotine],
        });
        const now = yield* rpc.getSpec({ specNo, versionNo });
        expect(now).toMatchObject({
          sheetDeckle16ths: costed.sheetDeckle16ths + 16,
          trimDeckle16ths: old.trimDeckle16ths,
          trimChop16ths: old.trimChop16ths,
          numberOutDeckle: old.numberOutDeckle,
        });
        expect(now.route.map((op) => op.machineCode)).toEqual(
          old.route.map((op) => op.machineCode),
        );
        expect(now.route[0]).toMatchObject({ setupMinutes: 7, runSpeed: 900 });
      },
      60_000,
    );

    it.within(withQuoting({}))(
      "an item that is archived or bought in is not rebuilt, and one is not moved to another customer",
      function* () {
        const customerCode = yield* fixtures.customer();
        const bought = yield* fixtures.spec(customerCode, { boughtIn: true });
        const about = yield* rpc.getItemRebuild({ specNo: bought.specNo as never });
        expect(about.refusal).toContain("bought in");
        const refused = yield* rpc
          .startItemRebuild({
            specNo: bought.specNo as never,
            versionNo: 1,
            quoteType: "custom",
          })
          .pipe(Effect.flip);
        expect(refused.message).toBe(about.refusal);

        const item = yield* fixtures.spec(customerCode);
        const quote = yield* rpc.startItemRebuild({
          specNo: item.specNo as never,
          versionNo: 1,
          quoteType: "slotted",
        });
        const other = yield* fixtures.customer(zz("C"));
        yield* rpc
          .saveQuote({ quoteNo: quote.quoteNo, customerCode: other as never })
          .pipe(refusedAs("ValidationFailed"));
      },
      60_000,
    );
  });
