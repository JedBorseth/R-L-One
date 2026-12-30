/**
 * The inventory import (docs/inventory-import.md) with made-up lists: what is already in stock
 * is set and revalued, what is new gets a part, and a second list changes the first one's
 * stock instead of adding to it.
 *
 * Tests share the database and never clean up, so each list has a source of its own: only that
 * source's earlier loads are emptied.
 */
import { describe, expect, layer } from "@effect/vitest";
import { CurrentUser } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { StockImport } from "../src/inventory-import/StockImport.ts";
import type { StockListItem, StockTarget } from "../src/inventory-import/StockList.ts";
import { StockLedger } from "../src/shared/StockLedger.ts";
import { StockRepo } from "../src/stock/StockRepo.ts";
import { fixtures, testLayer, testUser, zz } from "./support.ts";

const item = (
  no: string,
  target: StockTarget,
  quantity: number,
  unitCost: number | null = 1,
): StockListItem => ({ no, description: `Test ${no}`, quantity, unitCost, target });

const run = (
  source: string,
  items: ReadonlyArray<StockListItem>,
  options: { dryRun?: boolean; overwriteMoved?: boolean } = {},
) =>
  StockImport.use((s) =>
    s.run({ list: { source, asOf: "2026-12-29", items }, dryRun: false, ...options }),
  );

const Rows = Schema.Array(Schema.Struct({ n: Schema.Number, value: Schema.Number }));
/** A part's stock and its value, from the ledger as the valuation report works them out. */
const ledgerOf = (partNo: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql`
      SELECT coalesce(sum(m.quantity_delta), 0)::float8 AS n,
             coalesce(round(sum(m.quantity_delta * m.unit_cost), 2), 0)::float8 AS value
      FROM parts p LEFT JOIN stock_movements m ON m.part_id = p.id WHERE p.part_no = ${partNo}
    `.pipe(Effect.flatMap(Schema.decodeUnknownEffect(Rows)));
    return rows[0]!;
  }).pipe(Effect.orDie);
/** The same from its pallets: the two must always agree. */
const palletsOf = (partNo: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql`
      SELECT coalesce(sum(pl.quantity), 0)::float8 AS n,
             coalesce(round(sum(pl.quantity * pl.unit_cost), 2), 0)::float8 AS value
      FROM parts p LEFT JOIN pallets pl ON pl.part_id = p.id WHERE p.part_no = ${partNo}
    `.pipe(Effect.flatMap(Schema.decodeUnknownEffect(Rows)));
    return rows[0]!;
  }).pipe(Effect.orDie);
const expectStock = (partNo: string, n: number, value: number) =>
  Effect.gen(function* () {
    expect(yield* palletsOf(partNo)).toEqual({ n, value });
    expect(yield* ledgerOf(partNo)).toEqual({ n, value });
  });

const receive = (partId: number, quantity: number, unitCost = 0) =>
  StockLedger.use((l) =>
    l.receive({ type: "adjustment", partId, quantity, unitCost, reference: "Test" }),
  ).pipe(Effect.provideService(CurrentUser, testUser));

const board = (grade: string, width: number, length: number, flute?: string): StockTarget => ({
  kind: "board",
  grade,
  width16ths: width * 16,
  length16ths: length * 16,
  stockSheet: true,
  ...(flute === undefined ? {} : { flute }),
});

const TestLive = testLayer(StockImport.layer.pipe(Layer.provideMerge(StockRepo.layer)));

layer(TestLive, { timeout: "60 seconds" })("inventory import", (it) => {
  describe("a first list", () => {
    it.effect("sets stock RL One has, at the list's cost, and keeps its pallets", () =>
      Effect.gen(function* () {
        const source = zz("SRC");
        const grade = zz("G");
        const { partId } = yield* fixtures.boardPart(grade);
        yield* receive(partId, 300);
        yield* receive(partId, 200);
        const report = yield* run(source, [item("ZZ1", board(grade, 48, 80), 250, 2)]);
        expect(report.lines).toMatchObject([
          { no: "ZZ1", outcome: "set", madePart: false, before: 500, after: 250, value: 500 },
        ]);
        yield* expectStock(report.lines[0]!.partNo, 250, 500);
        const { pallets } = yield* StockRepo.use((s) => s.getPart(partId));
        // The oldest goes first, as stock does.
        expect(pallets.map((p) => p.quantity)).toEqual([50, 200]);
      }),
    );

    it.effect("makes the sheets, supplies and grades RL One lacks", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const source = zz("SRC");
        const grade = zz("G");
        const flute = zz("F").slice(0, 6);
        yield* sql`INSERT INTO flutes (code, description) VALUES (${flute}, 'Test')`;
        const report = yield* run(source, [
          item("ZZ1", board(grade, 40, 48, flute), 100, 1.5),
          item("ZZ2", board(grade, 48, 40, flute), 10, 1.5),
          // Two entries of one sheet: one part, one quantity, the cost between them.
          item("ZZ3", board(grade, 40, 48, flute), 300, 2.5),
          item("ZZ4", { kind: "other" }, 7, null),
          item("ZZ5", { kind: "item", itemNo: zz("I") }, 5, 3),
        ]);
        expect(report.newGrades).toEqual([grade]);
        const partOf = (no: string) => report.lines.find((l) => l.no === no)!;
        expect(partOf("ZZ1").partNo).toBe(`${grade}-40x48`);
        expect(partOf("ZZ3").partNo).toBe(partOf("ZZ1").partNo);
        expect(partOf("ZZ2").partNo).toBe(`${grade}-48x40`);
        expect(partOf("ZZ2").detail).toContain("the other way round");
        yield* expectStock(`${grade}-40x48`, 400, 900);
        expect(partOf("ZZ4")).toMatchObject({ partNo: `${source} ZZ4`, after: 7 });
        expect(partOf("ZZ4").detail).toContain("No cost on the list");
        expect(partOf("ZZ5").detail).toContain("held on a part of its own");
      }),
    );

    it.effect("leaves out what RL One needs something for first, and says what", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const source = zz("SRC");
        const rollGrade = zz("R");
        const roll: StockTarget = { kind: "roll", grade: rollGrade, widthIn: 32.8125 };
        const list = [
          item("ZZ1", roll, 1000.4567, 0.5),
          item("ZZ2", board(zz("G"), 40, 48), 5),
          item("ZZ3", { kind: "part", partNo: zz("P") }, 5),
        ];
        const first = yield* run(source, list);
        expect(first.lines.map((l) => l.outcome)).toEqual(["waiting", "waiting", "waiting"]);
        expect(first.lines[0]!.detail).toContain("Roll grades");

        yield* sql`INSERT INTO roll_grades (code, lb_per_msf) VALUES (${rollGrade}, 120)`;
        const second = yield* run(source, list);
        const line = second.lines.find((l) => l.no === "ZZ1")!;
        expect(line).toMatchObject({ outcome: "set", madePart: true, after: 1000.46 });
        yield* expectStock(line.partNo, 1000.46, 500.23);
        // A width in sixteenths is kept to a thousandth, and is still the same roll next time.
        const third = yield* run(source, list);
        expect(third.lines.find((l) => l.no === "ZZ1")).toMatchObject({
          outcome: "unchanged",
          partNo: line.partNo,
        });
      }),
    );
  });

  describe("a later list", () => {
    it.effect("changes what the first loaded, empties what is gone and repeats nothing", () =>
      Effect.gen(function* () {
        const source = zz("SRC");
        const list = [
          item("ZZ1", { kind: "other" }, 10, 2),
          item("ZZ2", { kind: "other" }, 20, 2),
          item("ZZ3", { kind: "other" }, 30, 2),
        ];
        yield* run(source, list);
        const again = yield* run(source, list);
        expect(again.lines.map((l) => l.outcome)).toEqual(["unchanged", "unchanged", "unchanged"]);
        yield* expectStock(`${source} ZZ1`, 10, 20);

        const later = yield* run(source, [
          item("ZZ1", { kind: "other" }, 15, 3),
          item("ZZ2", { kind: "other" }, 20, 2),
        ]);
        expect(later.lines).toMatchObject([
          { no: "ZZ1", outcome: "set", before: 10, after: 15 },
          { no: "ZZ2", outcome: "unchanged" },
          { no: "ZZ3", outcome: "emptied", before: 30, after: 0 },
        ]);
        yield* expectStock(`${source} ZZ1`, 15, 45);
        yield* expectStock(`${source} ZZ3`, 0, 0);
      }),
    );

    it.effect("leaves stock staff have moved since, unless told to set it", () =>
      Effect.gen(function* () {
        const source = zz("SRC");
        const { partId } = yield* fixtures.boardPart(zz("G"));
        const { partNo } = yield* StockRepo.use((s) => s.getPart(partId));
        const target: StockTarget = { kind: "part", partNo };
        yield* run(source, [item("ZZ1", target, 100, 1)]);
        yield* receive(partId, 25, 1);

        const list = [item("ZZ1", target, 90, 1)];
        const kept = yield* run(source, list);
        expect(kept.lines).toMatchObject([{ outcome: "moved since", before: 125, after: 125 }]);
        yield* expectStock(partNo, 125, 125);

        const set = yield* run(source, list, { overwriteMoved: true });
        expect(set.lines).toMatchObject([{ outcome: "set", before: 125, after: 90 }]);
        yield* expectStock(partNo, 90, 90);
      }),
    );

    it.effect("moves stock to the item once RL One has it, never to both parts", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const source = zz("SRC");
        const customer = yield* fixtures.customer();
        const { specVersionId, specNo } = yield* fixtures.spec(customer);
        const list = [item("ZZ1", { kind: "item", itemNo: specNo }, 40, 1)];
        yield* run(source, list);
        yield* expectStock(`${source} ZZ1`, 40, 40);
        yield* fixtures.finishedPart(specVersionId, customer);

        // Staff moved the old part's stock: it keeps it, so the new one must not get it too.
        const own = yield* sql<{ id: number }>`
          SELECT id FROM parts WHERE part_no = ${`${source} ZZ1`}
        `;
        const extra = yield* receive(own[0]!.id, 5, 1);
        const stuck = yield* run(source, list);
        expect(stuck.lines.map((l) => l.outcome)).toEqual(["moved since", "moved since"]);
        yield* expectStock(specNo, 0, 0);

        yield* StockLedger.use((l) =>
          l.take({ type: "adjustment", palletId: extra, quantity: 5, reference: "Test" }),
        ).pipe(Effect.provideService(CurrentUser, testUser));
        const done = yield* run(source, list);
        expect(done.lines.map((l) => l.outcome).sort()).toEqual(["emptied", "set"]);
        yield* expectStock(specNo, 40, 40);
        yield* expectStock(`${source} ZZ1`, 0, 0);
      }),
    );
  });

  it.effect(
    "takes nothing jobs hold, and leaves an entry where it is until its new part is free",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const source = zz("SRC");
        const { partId } = yield* fixtures.boardPart(zz("G"));
        const { partNo } = yield* StockRepo.use((s) => s.getPart(partId));
        const customer = yield* fixtures.customer();
        const { specVersionId } = yield* fixtures.spec(customer);
        const madeId = yield* fixtures.finishedPart(specVersionId, customer);
        const [job] = yield* sql<{ woNo: number }>`
          INSERT INTO works_orders (wo_no, part_id, quantity, due_on)
          VALUES (next_number('sales_order'), ${madeId}, 1, current_date + 14)
          RETURNING wo_no AS "woNo"
        `;
        yield* StockLedger.use((l) =>
          l.receive({
            type: "adjustment",
            partId,
            quantity: 60,
            unitCost: 1,
            worksOrderNo: job!.woNo,
            reference: "Test",
          }),
        ).pipe(Effect.provideService(CurrentUser, testUser));
        yield* run(source, [item("ZZ1", { kind: "other" }, 40, 1)]);
        const report = yield* run(source, [item("ZZ1", { kind: "part", partNo }, 40, 1)]);
        expect(report.lines.map((l) => l.outcome)).toEqual(["held for jobs", "held for jobs"]);
        yield* expectStock(partNo, 60, 60);
        yield* expectStock(`${source} ZZ1`, 40, 40);
      }),
  );

  it.effect("keeps the list's accounts on each item, and says which are not its style's", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const source = zz("SRC");
      const customerCode = yield* fixtures.customer();
      const { specNo, specVersionId } = yield* fixtures.spec(customerCode);
      const partId = yield* fixtures.finishedPart(specVersionId, customerCode);
      const income = yield* fixtures.referenceCode("income_account", zz("IA"));
      const unknown = zz("NO");
      const report = yield* run(source, [
        {
          ...item("ZZ1", { kind: "item", itemNo: specNo }, 5, 3),
          accounts: { asset: "ZZ-1530", revenue: income, cost: "ZZ-5010" },
        },
        {
          ...item("ZZ2", { kind: "other" }, 5, 3),
          accounts: { asset: "ZZ-1540", revenue: unknown },
        },
        item("ZZ3", { kind: "other" }, 5, 3),
      ]);
      expect(report.accounts).toMatchObject({ kept: 2, unknownIncome: [unknown], clashes: [] });
      const rows = yield* sql`
        SELECT own_income, own_asset, own_cost FROM part_accounts WHERE part_id = ${partId}
      `;
      expect(rows).toEqual([{ own_income: income, own_asset: "ZZ-1530", own_cost: "ZZ-5010" }]);

      // A list without accounts leaves them; no list has none to report.
      const later = yield* run(source, [item("ZZ1", { kind: "item", itemNo: specNo }, 6, 3)]);
      expect(later.accounts).toBeNull();
      expect(
        yield* sql`SELECT 1 FROM part_accounts WHERE part_id = ${partId} AND own_asset <> ''`,
      ).toHaveLength(1);
    }),
  );

  it.effect("a dry run says what it would do and leaves nothing behind", () =>
    Effect.gen(function* () {
      const source = zz("SRC");
      const report = yield* run(source, [item("ZZ1", { kind: "other" }, 10)], { dryRun: true });
      expect(report).toMatchObject({ dryRun: true, lines: [{ outcome: "set", madePart: true }] });
      const sql = yield* SqlClient.SqlClient;
      expect(yield* sql`SELECT id FROM parts WHERE part_no = ${`${source} ZZ1`}`).toEqual([]);
      expect(yield* sql`SELECT source FROM stock_import_items WHERE source = ${source}`).toEqual(
        [],
      );
    }),
  );

  it.effect("refuses a list with an item on it twice", () =>
    Effect.gen(function* () {
      const twice = [item("ZZ1", { kind: "other" }, 1), item("ZZ1", { kind: "other" }, 2)];
      const error = yield* run(zz("SRC"), twice).pipe(Effect.flip);
      expect(error.message).toContain("ZZ1");
    }),
  );
});
