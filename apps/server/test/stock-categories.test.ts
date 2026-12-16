import { expect, layer } from "@effect/vitest";
import { StockReportRpcs, StockRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { StockHandlers, StockReportHandlers } from "../src/stock/handlers.ts";
import { fixtures, testLayer, zz } from "./support.ts";

/** A works order for a part, open or complete; returns its number. */
const worksOrder = (partId: number, status = "open") =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ woNo: number }>`
      INSERT INTO works_orders (wo_no, part_id, quantity, due_on, status)
      VALUES (next_number('sales_order'), ${partId}, 100, current_date + 14, ${status})
      RETURNING wo_no AS "woNo"
    `.pipe(Effect.orDie);
    return rows[0]!.woNo;
  });

/** Records a completed job's leftover on a pallet, as completing the job does. */
const leftover = (
  woNo: number,
  pallet: { readonly id: number; readonly partId: number; readonly quantity: number },
  disposition: "stock" | "waste",
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      INSERT INTO job_leftovers (wo_no, pallet_id, part_id, quantity, disposition)
      VALUES (${woNo}, ${pallet.id}, ${pallet.partId}, ${pallet.quantity}, ${disposition})
    `.pipe(Effect.orDie);
  });

layer(testLayer(Layer.mergeAll(StockHandlers, StockReportHandlers)))("stock categories", (it) => {
  it.effect("sorts board into stock sheets, custom sheets and trim, and rolls apart", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(StockRpcs);
      const reports = yield* RpcTest.makeClient(StockReportRpcs);
      const grade = zz("G");
      const { materialId, partId: sheetId } = yield* fixtures.boardPart(grade);
      const sheet = yield* client.getPart({ id: sheetId });
      expect([sheet.category, sheet.isTrim]).toEqual(["stockSheets", false]);

      const custom = yield* client.createPart({
        kind: "board",
        materialId,
        deckle16ths: 800,
        chop16ths: 1280,
        isStockBoard: false,
      });
      expect(custom.category).toBe("customSheets");

      // Offcuts of the stock sheet's size are a part of their own.
      const trim = yield* client.createPart({
        kind: "board",
        materialId,
        deckle16ths: 768,
        chop16ths: 1280,
        isTrim: true,
      });
      expect(trim).toMatchObject({
        partNo: `TRIM ${grade}-48x80`,
        kind: "board",
        isTrim: true,
        isStockBoard: false,
        category: "trim",
      });
      expect(trim.description).toMatch(/^Trim /);
      const again = yield* client
        .createPart({ kind: "board", materialId, deckle16ths: 768, chop16ths: 1280, isTrim: true })
        .pipe(Effect.flip);
      expect(again._tag).toBe("AlreadyExists");

      // Trim is never a stock sheet, and only board is trim.
      const stockTrim = yield* client
        .createPart({
          kind: "board",
          materialId,
          deckle16ths: 400,
          chop16ths: 400,
          isTrim: true,
          isStockBoard: true,
        })
        .pipe(Effect.flip);
      expect(stockTrim._tag).toBe("ValidationFailed");
      const otherTrim = yield* client
        .createPart({ kind: "other", partNo: zz("O"), isTrim: true })
        .pipe(Effect.flip);
      expect(otherTrim._tag).toBe("ValidationFailed");
      const toStock = yield* client
        .updatePart({ id: trim.id, isStockBoard: true })
        .pipe(Effect.flip);
      expect(toStock._tag).toBe("ValidationFailed");

      const roll = yield* client.createPart({
        kind: "roll",
        grade: zz("40pt"),
        rollWidthIn: 42,
        lbPerMsf: 120,
      });
      expect(roll.category).toBe("rolls");
      const other = yield* client.createPart({ kind: "other", partNo: zz("O") });
      expect(other.category).toBe("other");

      // The material reports' options follow the same categories.
      const list = yield* reports.materialStockList({ show: "all", search: grade });
      expect(new Map(list.map((l) => [l.partId, l.category]))).toEqual(
        new Map([
          [sheetId, "stockSheets"],
          [custom.id, "customSheets"],
          [trim.id, "trim"],
        ]),
      );
      const sheetsOnly = yield* reports.materialStockList({
        show: "all",
        search: grade,
        stockBoardOnly: true,
      });
      expect(sheetsOnly.map((l) => l.partId)).toEqual([sheetId]);

      for (const id of [sheetId, custom.id, trim.id]) {
        yield* client.adjustStock({
          confirmSharedStock: true,
          partId: id,
          quantityDelta: 10,
          reasonText: "count",
        });
      }
      const customOnly = yield* reports.materialStockValuation({
        include: "bespoke",
        kind: "board",
      });
      const ids = customOnly.lines.map((l) => l.partId);
      expect(ids).toContain(custom.id);
      expect(ids).not.toContain(trim.id);
      expect(ids).not.toContain(sheetId);
    }),
  );

  it.effect("splits a finished part's overrun from the rest of its stock", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(StockRpcs);
      const customer = yield* fixtures.customer();
      const { specVersionId } = yield* fixtures.spec(customer);
      const partId = yield* fixtures.finishedPart(specVersionId, customer);

      const made = yield* client.adjustStock({ partId, quantityDelta: 100, reasonText: "count" });
      const over = yield* client.adjustStock({ partId, quantityDelta: 40, reasonText: "count" });
      const wasted = yield* client.adjustStock({ partId, quantityDelta: 5, reasonText: "count" });
      const done = yield* worksOrder(partId, "complete");
      yield* leftover(done, over, "stock");
      // Leftover written off is not overrun (here the pallet is still open, to show that).
      yield* leftover(done, wasted, "waste");

      const part = yield* client.getPart({ id: partId });
      expect(part).toMatchObject({
        category: "finished",
        physical: 145,
        overrun: 40,
        overrunAllocated: 0,
      });
      expect(part.pallets.map((p) => [p.id, p.overrun])).toEqual([
        [made.id, false],
        [over.id, true],
        [wasted.id, false],
      ]);

      // Overrun allocated to a new job is still overrun, and counted as allocated.
      const next = yield* worksOrder(partId);
      yield* client.allocatePallet({ palletId: over.id, worksOrderNo: next });
      const [listed] = yield* client.listParts({ customerCode: customer });
      expect(listed).toMatchObject({
        physical: 145,
        allocated: 40,
        overrun: 40,
        overrunAllocated: 40,
      });

      yield* client.updatePart({ id: partId, minStock: 10 });
      const lines = yield* client.minimumStockList({ mode: "all", customerCode: customer });
      expect(lines.map((l) => l.category)).toEqual(["finished"]);
    }),
  );
});
