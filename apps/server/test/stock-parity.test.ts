import { expect, layer } from "@effect/vitest";
import { StockReportRpcs, StockRpcs, StocktakeRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { StockHandlers, StockReportHandlers, StocktakeHandlers } from "../src/stock/handlers.ts";
import { fixtures, testLayer, zz } from "./support.ts";

/** A box style (with its own flute); returns its style number. */
const style = () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const flute = zz("").slice(0, 6);
    const styleNo = zz("").slice(0, 8);
    yield* sql`INSERT INTO flutes (code, description) VALUES (${flute}, 'Test flute')`.pipe(
      Effect.orDie,
    );
    yield* sql`
      INSERT INTO styles (style_no, flute_code, description) VALUES (${styleNo}, ${flute}, 'RSC')
    `.pipe(Effect.orDie);
    return styleNo;
  });

/** A finished part of a new spec in `styleNo` (if given); returns its id and part number. */
const finished = (customer: string, styleNo?: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const { specVersionId } = yield* fixtures.spec(customer);
    if (styleNo) {
      yield* sql`
        UPDATE spec_versions SET style_id = (SELECT id FROM styles WHERE style_no = ${styleNo})
        WHERE id = ${specVersionId}
      `.pipe(Effect.orDie);
    }
    const partId = yield* fixtures.finishedPart(specVersionId, customer);
    const [row] = yield* sql<{ partNo: string }>`
      SELECT part_no AS "partNo" FROM parts WHERE id = ${partId}
    `.pipe(Effect.orDie);
    return { partId, partNo: row!.partNo };
  });

/** An open works order for a part; returns its number. */
const worksOrder = (partId: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ woNo: number }>`
      INSERT INTO works_orders (wo_no, part_id, quantity, due_on)
      VALUES (next_number('sales_order'), ${partId}, 100, current_date + 14)
      RETURNING wo_no AS "woNo"
    `.pipe(Effect.orDie);
    return rows[0]!.woNo;
  });

layer(testLayer(Layer.mergeAll(StockHandlers, StockReportHandlers, StocktakeHandlers)))(
  "stock parity",
  (it) => {
    it.effect("filters the stock reports by part range and style", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const stock = yield* RpcTest.makeClient(StockRpcs);
        const reports = yield* RpcTest.makeClient(StockReportRpcs);
        const customer = yield* fixtures.customer(zz("C"));
        const styleNo = yield* style();
        const inStyle = yield* finished(customer, styleNo);
        const other = yield* finished(customer);
        for (const part of [inStyle, other]) {
          yield* sql`UPDATE parts SET min_stock = 50 WHERE id = ${part.partId}`.pipe(Effect.orDie);
          yield* stock.adjustStock({ partId: part.partId, quantityDelta: 10, reasonText: "found" });
        }
        yield* sql`
          UPDATE pallets SET created_at = now() - interval '200 days'
          WHERE part_id IN (${inStyle.partId}, ${other.partId})
        `.pipe(Effect.orDie);
        const ids = (rows: ReadonlyArray<{ readonly partId: number }>) =>
          rows.map((r) => r.partId).sort();

        // The style keeps only the part whose spec is in it.
        const minimum = yield* stock.minimumStockList({ customerCode: customer, styleNo });
        expect(ids(minimum)).toEqual([inStyle.partId]);
        const retained = yield* reports.customerStockRetention({ customerCode: customer, styleNo });
        expect(ids(retained)).toEqual([inStyle.partId]);
        const valued = yield* reports.finishedStockValuation({ customerCode: customer, styleNo });
        expect(ids(valued.lines)).toEqual([inStyle.partId]);

        // A range of one part number, and "to" taking the part numbers that start with it.
        const [first, second] = [inStyle.partNo, other.partNo].sort();
        const one = yield* reports.finishedStockValuation({
          customerCode: customer,
          partFrom: first!.toLowerCase(),
          partTo: first!,
        });
        expect(one.lines.map((l) => l.partNo)).toEqual([first]);
        const fromSecond = yield* stock.minimumStockList({
          customerCode: customer,
          partFrom: second!,
        });
        expect(fromSecond.map((l) => l.partNo)).toEqual([second]);
        const both = yield* reports.customerStockRetention({
          customerCode: customer,
          partTo: second!.slice(0, 3),
        });
        expect(ids(both)).toEqual(ids([inStyle, other]));

        // Material reports take a part range too.
        const board = yield* fixtures.boardPart();
        yield* stock.adjustStock({
          partId: board.partId,
          quantityDelta: 40,
          reasonText: "found",
          confirmSharedStock: true,
        });
        const [boardRow] = yield* sql<{ partNo: string }>`
          SELECT part_no AS "partNo" FROM parts WHERE id = ${board.partId}
        `.pipe(Effect.orDie);
        const list = yield* reports.materialStockList({
          partFrom: boardRow!.partNo,
          partTo: boardRow!.partNo,
        });
        expect(list.map((l) => l.partId)).toEqual([board.partId]);
        const valuation = yield* reports.materialStockValuation({
          partFrom: boardRow!.partNo,
          partTo: boardRow!.partNo,
        });
        expect(valuation.lines.map((l) => l.partId)).toEqual([board.partId]);
        expect(valuation.totalValue).toBe(128.8);
      }),
    );

    it.effect("flags parts at or below their re-order level to re-order", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const stock = yield* RpcTest.makeClient(StockRpcs);
        const customer = yield* fixtures.customer(zz("C"));
        const { partId } = yield* finished(customer);
        yield* stock.adjustStock({ partId, quantityDelta: 80, reasonText: "found" });

        // Above the minimum of 50 but at the re-order level of 80: time to re-order.
        yield* sql`UPDATE parts SET min_stock = 50, reorder_level = 80 WHERE id = ${partId}`.pipe(
          Effect.orDie,
        );
        const [due] = yield* stock.minimumStockList({ customerCode: customer });
        expect(due).toMatchObject({ partId, shortfall: -30, toReorder: true });

        // Above both: off the list, and flagged no on the full list.
        yield* sql`UPDATE parts SET reorder_level = 70 WHERE id = ${partId}`.pipe(Effect.orDie);
        expect(yield* stock.minimumStockList({ customerCode: customer })).toEqual([]);
        const [all] = yield* stock.minimumStockList({ customerCode: customer, mode: "all" });
        expect(all).toMatchObject({ partId, toReorder: false });

        // A re-order level without a minimum still puts the part on the list.
        yield* sql`UPDATE parts SET min_stock = 0, reorder_level = 100 WHERE id = ${partId}`.pipe(
          Effect.orDie,
        );
        const [noMinimum] = yield* stock.minimumStockList({ customerCode: customer });
        expect(noMinimum).toMatchObject({ partId, toReorder: true });
      }),
    );

    it.effect("sums stock per part per location and tells finished from material", () =>
      Effect.gen(function* () {
        const stock = yield* RpcTest.makeClient(StockRpcs);
        const customer = yield* fixtures.customer(zz("C"));
        const { partId } = yield* finished(customer);
        const bay = yield* fixtures.referenceCode("location", zz("L"));
        const job = yield* worksOrder(partId);
        yield* stock.adjustStock({ partId, quantityDelta: 10, reasonText: "found" });
        yield* stock.adjustStock({ partId, quantityDelta: 15, reasonText: "found" });
        yield* stock.adjustStock({
          partId,
          quantityDelta: 7,
          reasonText: "found",
          locationCode: bay,
          worksOrderNo: job,
        });

        const lines = yield* stock.locationStock({ partId });
        expect(
          lines.map((l) => [l.locationCode, l.pallets, l.physical, l.allocated, l.free]),
        ).toEqual(
          [
            [bay, 1, 7, 7, 0],
            ["WHSE", 2, 25, 0, 25],
          ].sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
        );
        expect(lines[0]).toMatchObject({ kind: "finished", description: "Test RSC" });
        expect(yield* stock.locationStock({ partId, stockClass: "material" })).toEqual([]);
        expect(yield* stock.locationStock({ partId, locationCode: bay })).toHaveLength(1);

        const pallets = yield* stock.listPallets({ partId, stockClass: "finished" });
        expect(pallets).toHaveLength(3);
        expect(pallets[0]).toMatchObject({ partKind: "finished", partDescription: "Test RSC" });
        expect(yield* stock.listPallets({ partId, stockClass: "material" })).toEqual([]);
      }),
    );

    it.effect(
      "adjusts several pallets and adds pallets in one step, confirmed for shared stock",
      () =>
        Effect.gen(function* () {
          const stock = yield* RpcTest.makeClient(StockRpcs);
          const { partId } = yield* fixtures.boardPart();
          const customer = yield* fixtures.customer(zz("C"));
          const { partId: boxId } = yield* finished(customer);
          const job = yield* worksOrder(boxId);

          // Board is shared stock: refused until confirmed.
          const unconfirmed = yield* stock
            .adjustStock({ partId, quantityDelta: 10, reasonText: "found" })
            .pipe(Effect.flip);
          expect(unconfirmed._tag).toBe("ValidationFailed");
          const a = yield* stock.adjustStock({
            partId,
            quantityDelta: 100,
            reasonText: "found",
            confirmSharedStock: true,
            reference: "ZZ REF",
            worksOrderNo: job,
          });
          expect(a).toMatchObject({ reference: "ZZ REF", worksOrderNo: job, quantity: 100 });
          const b = yield* stock.adjustStock({
            partId,
            quantityDelta: 50,
            reasonText: "found",
            confirmSharedStock: true,
          });
          expect(b.reference).toBe("Adjustment");

          const batch = {
            partId,
            pallets: [
              { palletId: a.id, quantity: 90 },
              { palletId: b.id, quantity: 0 },
            ],
            add: {
              pallets: 3,
              quantity: 20,
              reference: "ZZ NEW",
              worksOrderNo: job,
              unitCost: 1.5,
            },
            reasonText: "recount",
          };
          const refused = yield* stock.adjustPalletStock(batch).pipe(Effect.flip);
          expect(refused._tag).toBe("ValidationFailed");

          const part = yield* stock.adjustPalletStock({ ...batch, confirmSharedStock: true });
          expect(part.physical).toBe(150);
          const added = part.pallets.filter((p) => p.reference === "ZZ NEW");
          expect(added.map((p) => [p.quantity, p.worksOrderNo, p.unitCost])).toEqual([
            [20, job, 1.5],
            [20, job, 1.5],
            [20, job, 1.5],
          ]);
          expect(part.pallets.find((p) => p.id === b.id)).toBeUndefined();
          const moves = yield* stock.listStockMovements({ partId, type: "adjustment" });
          expect(moves.filter((m) => m.reasonText === "recount")).toHaveLength(5);

          // All or nothing: a pallet of another part fails the whole call, and nothing changes.
          const other = yield* fixtures.boardPart();
          const otherPallet = yield* stock.adjustStock({
            partId: other.partId,
            quantityDelta: 5,
            reasonText: "found",
            confirmSharedStock: true,
          });
          const mixed = yield* stock
            .adjustPalletStock({
              partId,
              pallets: [
                { palletId: a.id, quantity: 10 },
                { palletId: otherPallet.id, quantity: 1 },
              ],
              reasonText: "recount",
              confirmSharedStock: true,
            })
            .pipe(Effect.flip);
          expect(mixed._tag).toBe("ValidationFailed");
          expect((yield* stock.getPart({ id: partId })).physical).toBe(150);

          const nothing = yield* stock
            .adjustPalletStock({
              partId,
              pallets: [{ palletId: a.id, quantity: 90 }],
              reasonText: "recount",
              confirmSharedStock: true,
            })
            .pipe(Effect.flip);
          expect(nothing._tag).toBe("ValidationFailed");

          // A quantity typed when the pallet held something else is refused, not put back.
          const stale = yield* stock
            .adjustPalletStock({
              partId,
              pallets: [{ palletId: a.id, quantity: 95, was: 100 }],
              reasonText: "recount",
              confirmSharedStock: true,
            })
            .pipe(Effect.flip);
          expect(stale._tag).toBe("InvalidState");
          expect((yield* stock.getPart({ id: partId })).physical).toBe(150);
        }),
    );

    it.effect("puts transferred stock at the chosen location and warehouse", () =>
      Effect.gen(function* () {
        const stock = yield* RpcTest.makeClient(StockRpcs);
        const customer = yield* fixtures.customer(zz("C"));
        const from = yield* finished(customer);
        const to = yield* finished(customer);
        const bay = yield* fixtures.referenceCode("location", zz("L"));
        const warehouse = yield* fixtures.referenceCode("warehouse", zz("W"));
        const pallet = yield* stock.adjustStock({
          partId: from.partId,
          quantityDelta: 30,
          reasonText: "found",
        });

        const moved = yield* stock.transferStock({
          palletId: pallet.id,
          quantity: 10,
          toPartId: to.partId,
          locationCode: bay,
          warehouseCode: warehouse,
        });
        expect(moved.to).toMatchObject({ locationCode: bay, warehouseCode: warehouse });
        expect(moved.from).toMatchObject({ locationCode: "WHSE", warehouseCode: null });

        // Without a choice the new pallet keeps the source pallet's place.
        const same = yield* stock.transferStock({
          palletId: pallet.id,
          quantity: 5,
          toPartId: to.partId,
        });
        expect(same.to).toMatchObject({ locationCode: "WHSE", warehouseCode: null });

        const unknown = yield* stock
          .transferStock({
            palletId: pallet.id,
            quantity: 5,
            toPartId: to.partId,
            warehouseCode: "ZZNOWHERE",
          })
          .pipe(Effect.flip);
        expect(unknown._tag).toBe("UnknownReference");
      }),
    );

    it.effect("lists stock-board sizes only", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const stock = yield* RpcTest.makeClient(StockRpcs);
        const grade = zz("G");
        const stockBoard = yield* fixtures.boardPart(grade, 768, 1280);
        const jobBoard = yield* fixtures.boardPart(
          // A different last letter, so it never repeats the stock board's grade.
          `${grade.slice(0, 9)}${grade.endsWith("J") ? "K" : "J"}`,
          700,
          1000,
        );
        yield* sql`UPDATE parts SET is_stock_board = false WHERE id = ${jobBoard.partId}`.pipe(
          Effect.orDie,
        );
        const listed = yield* stock.listParts({
          search: grade.slice(0, 9),
          stockBoardOnly: true,
          kind: "board",
        });
        expect(listed.map((p) => p.id)).toEqual([stockBoard.partId]);
        const every = yield* stock.listParts({ search: grade.slice(0, 9), kind: "board" });
        expect(every.map((p) => p.id).sort()).toEqual([stockBoard.partId, jobBoard.partId].sort());
      }),
    );

    it.effect("splits a count list into numbered count sheets", () =>
      Effect.gen(function* () {
        const stock = yield* RpcTest.makeClient(StockRpcs);
        const takes = yield* RpcTest.makeClient(StocktakeRpcs);
        const customer = yield* fixtures.customer(zz("C"));
        const bay = yield* fixtures.referenceCode("location", zz("L"));
        const parts = [];
        for (let i = 0; i < 3; i++) parts.push(yield* finished(customer));
        for (const part of parts) {
          yield* stock.adjustStock({ partId: part.partId, quantityDelta: 5, reasonText: "found" });
        }
        yield* stock.adjustStock({
          partId: parts[0]!.partId,
          quantityDelta: 5,
          reasonText: "found",
          locationCode: bay,
        });

        // WHSE holds three lines (sheets of two: 2 + 1) and the bay one: three sheets.
        const take = yield* takes.createStocktake({
          scope: "finished",
          customerCode: customer as never,
          linesPerSheet: 2,
        });
        expect(take).toMatchObject({ lineCount: 4, sheets: 3, linesPerSheet: 2 });
        const sheetOf = (location: string) =>
          take.lines.filter((l) => l.locationCode === location).map((l) => l.sheetNo);
        const bayFirst = bay < "WHSE";
        expect(sheetOf(bay)).toEqual([bayFirst ? 1 : 3]);
        expect(sheetOf("WHSE")).toEqual(bayFirst ? [2, 2, 3] : [1, 1, 2]);
        yield* takes.cancelStocktake({ id: take.id });

        // Without a size, each location is one sheet.
        const whole = yield* takes.createStocktake({
          scope: "finished",
          customerCode: customer as never,
        });
        expect(whole).toMatchObject({ sheets: 2, linesPerSheet: null });
        yield* takes.cancelStocktake({ id: whole.id });
      }),
    );

    it.effect("costs a new finished pallet at the item's cost when no cost is given", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const stock = yield* RpcTest.makeClient(StockRpcs);
        const customer = yield* fixtures.customer(zz("C"));
        // The item costs 1.30 each at its 500 break and 1.00 each at its 1000 break.
        const { partId } = yield* finished(customer);
        const found = (quantity: number, unitCost?: number) =>
          stock.adjustStock({
            partId,
            quantityDelta: quantity,
            reasonText: "found",
            ...(unitCost === undefined ? {} : { unitCost }),
          });

        // The break at or below the pallet's quantity; a smaller pallet takes the smallest break.
        expect((yield* found(1200)).unitCost).toBe(1);
        expect((yield* found(600)).unitCost).toBe(1.3);
        expect((yield* found(40)).unitCost).toBe(1.3);
        // A cost that is given wins, 0 included.
        expect((yield* found(40, 0.5)).unitCost).toBe(0.5);
        expect((yield* found(40, 0)).unitCost).toBe(0);
        // More stock on a pallet leaves the pallet's cost alone.
        const pallet = yield* found(40, 0.5);
        const more = yield* stock.adjustStock({
          partId,
          palletId: pallet.id,
          quantityDelta: 2000,
          reasonText: "found",
        });
        expect(more).toMatchObject({ quantity: 2040, unitCost: 0.5 });

        // Adjust Pallet Stock's new pallets take the item's cost too, and the audit keeps it.
        const part = yield* stock.adjustPalletStock({
          partId,
          pallets: [],
          add: { pallets: 2, quantity: 1000, reference: "ZZ COSTED" },
          reasonText: "found two more",
        });
        const added = part.pallets.filter((p) => p.reference === "ZZ COSTED");
        expect(added.map((p) => [p.quantity, p.unitCost])).toEqual([
          [1000, 1],
          [1000, 1],
        ]);
        const moves = yield* stock.listStockMovements({ partId, type: "adjustment" });
        expect(
          moves.filter((m) => m.reasonText === "found two more").map((m) => m.unitCost),
        ).toEqual([1, 1]);

        // A break that was never costed is passed over for one that was.
        const half = yield* finished(customer);
        yield* sql`
          UPDATE spec_qty_breaks SET total_cost_per_1000 = NULL
          WHERE quantity = 500
            AND spec_version_id = (SELECT spec_version_id FROM parts WHERE id = ${half.partId})
        `.pipe(Effect.orDie);
        const onHalf = yield* stock.adjustStock({
          partId: half.partId,
          quantityDelta: 600,
          reasonText: "found",
        });
        expect(onHalf.unitCost).toBe(1);

        // An item that was never costed leaves the part's own unit cost, else 0.
        const uncosted = yield* finished(customer);
        yield* sql`
          UPDATE spec_qty_breaks SET total_cost_per_1000 = NULL
          WHERE spec_version_id = (SELECT spec_version_id FROM parts WHERE id = ${uncosted.partId})
        `.pipe(Effect.orDie);
        const plain = (id: number) =>
          stock.adjustStock({
            partId: id,
            quantityDelta: 40,
            reasonText: "found",
            confirmSharedStock: true,
          });
        expect((yield* plain(uncosted.partId)).unitCost).toBe(0);
        yield* sql`UPDATE parts SET sheet_cost = 0.8 WHERE id = ${uncosted.partId}`.pipe(
          Effect.orDie,
        );
        expect((yield* plain(uncosted.partId)).unitCost).toBe(0.8);

        // Board has no item: it still takes its sheet cost.
        const board = yield* fixtures.boardPart();
        expect((yield* plain(board.partId)).unitCost).toBe(3.22);
      }),
    );
  },
);
