import { expect, layer } from "@effect/vitest";
import {
  type IsoDate,
  NO_PIECES_TEXT,
  partitionEntryDesign,
  partitionPiecesFor,
  RlOneRpcs,
} from "@rl-one/domain";
import { BOUGHT_TO_SIZE } from "@rl-one/domain/quoting";
import * as Effect from "effect/Effect";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { RpcHandlers } from "../src/handlers.ts";
import { asRoles, fixtures, testLayer, zz } from "./support.ts";

/**
 * An item brought over from the old system without its pieces, blank, board or route
 * (docs/departures.md, "An item with no blank or no pieces says so"): no sheets are worked out
 * from a stand-in size, and the item is completed in place.
 */

const DUE = "2033-06-01" as IsoDate;

/** An approved item on a board grade, with a job for 1,500: `design` is the item's own record. */
const jobFor = (design: {
  readonly description: string;
  readonly size: readonly [number, number, number];
  readonly blank: readonly [number, number];
  readonly out: readonly [number, number];
  readonly machines?: ReadonlyArray<string>;
}) =>
  Effect.gen(function* () {
    const client = yield* RpcTest.makeClient(RlOneRpcs);
    const sql = yield* SqlClient.SqlClient;
    const customerCode = yield* fixtures.customer();
    const { specNo, specVersionId } = yield* fixtures.spec(customerCode, {
      machines: design.machines ?? [],
    });
    const supplierCode = zz("S");
    yield* client.createSupplier({ code: supplierCode, name: "ZZ Mill" });
    const { materialId } = yield* fixtures.boardPart();
    const supplierMaterialId = yield* fixtures.supplies(supplierCode, materialId);
    const [length, width, depth] = design.size;
    yield* sql`
      UPDATE spec_versions
      SET description = ${design.description}, length_16ths = ${length}, width_16ths = ${width},
          depth_16ths = ${depth}, blank_width_16ths = ${design.blank[0]},
          blank_length_16ths = ${design.blank[1]}, number_out_deckle = ${design.out[0]},
          number_out_chop = ${design.out[1]}, supplier_material_id = ${supplierMaterialId}
      WHERE id = ${specVersionId}
    `;
    const { line } = yield* client.createOrderFromSpec({ specNo, quantity: 1500, dueOn: DUE });
    const woNo = line.worksOrderNo!;
    const proposal = client
      .listJobBoardProposals({})
      .pipe(Effect.map((all) => all.find((p) => p.worksOrderNo === woNo)));
    const gaps = client
      .listOrderItems({ customerCode })
      .pipe(Effect.map((items) => items.find((i) => i.specNo === specNo)?.gaps));
    return { client, specNo, specVersionId, woNo, proposal, gaps };
  });

/** As the old system kept one: a cell's size, and a count of cells for the number out. */
const oldPartition = {
  description: "ZZ partition 12 cells",
  size: [48, 40, 160],
  blank: [48, 40],
  out: [5, 7],
} as const;

layer(testLayer(RpcHandlers), { timeout: 30_000 })("what an item has no record of", (it) => {
  it.effect("works no sheets out for a partition with no pieces, until they are on file", () =>
    Effect.gen(function* () {
      const { client, specNo, woNo, proposal, gaps } = yield* jobFor(oldPartition);

      // 1,500 at "35 out" would be 43 sheets of nothing it is made of.
      expect(yield* gaps).toEqual(["pieces", "route"]);
      const before = yield* client.getJobSheet({ woNo });
      expect(before.gaps).toEqual(["pieces", "route"]);
      expect(before.board).toMatchObject({ sheetsRequired: 0 });
      // It stays on Board to order, which says why there is nothing to order.
      const waiting = yield* proposal;
      expect(waiting).toMatchObject({ neededSheets: 0, sheets: 0 });
      expect(waiting?.problem).toContain(NO_PIECES_TEXT);

      // A 4 × 3 partition, 12" × 9" and 10" high, one to a 50" × 12" sheet.
      const pieces = partitionPiecesFor(4, 3);
      yield* client.updateSpecVersion({
        specNo,
        reason: "Pieces taken from the old card",
        ...partitionEntryDesign({
          cellsAlong: 4,
          cellsAcross: 3,
          length16ths: 192,
          width16ths: 144,
          height16ths: 160,
          ...pieces,
          method: "slotted",
          sheetWidth16ths: 800,
          sheetLength16ths: 192,
          partitionsPerSheet: 1,
          stock: false,
        }),
      });
      expect(yield* gaps).toEqual(["route"]);
      const after = yield* client.getJobSheet({ woNo });
      expect(after.gaps).toEqual(["route"]);
      expect(after.board).toMatchObject({
        numberUp: 1,
        sheetsRequired: 1500,
        sheetDeckle16ths: 800,
        sheetChop16ths: 192,
      });
      expect(after.partition?.pieces.map((p) => [p.key, p.perUnit, p.slots])).toEqual([
        ["long", 2, 3],
        ["short", 3, 2],
      ]);
      expect(yield* proposal).toMatchObject({ neededSheets: 1500, problem: null });
    }),
  );

  it.effect("says a box has no blank, and gives an approved item with no steps its route", () =>
    Effect.gen(function* () {
      const { client, specNo, gaps } = yield* jobFor({
        description: "ZZ old box",
        size: [192, 160, 128],
        blank: [0, 0],
        out: [1, 1],
      });
      expect(yield* gaps).toEqual(["blank", "route"]);
      const machineCode = yield* fixtures.machine();
      const saved = yield* client.setSpecRoute({ specNo, route: [{ seq: 10, machineCode }] });
      expect(saved.gaps).toEqual(["blank"]);
      // With steps on file, whoever only estimates changes it by a new version again; Planning
      // may change it at any time (item-edits.test.ts).
      const again = yield* client
        .setSpecRoute({ specNo, route: [{ seq: 20, machineCode }] })
        .pipe(asRoles(["estimating"]), Effect.flip);
      expect(again._tag).toBe("InvalidState");
    }),
  );

  it.effect("asks no route of a piece bought cut to size", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { client, specNo, specVersionId, gaps } = yield* jobFor({
        description: "ZZ layer",
        size: [768, 640, 0],
        blank: [640, 768],
        out: [1, 1],
      });
      expect(yield* gaps).toEqual(["route"]);
      yield* sql`UPDATE spec_versions SET job_notes = ${`ZZ\n${BOUGHT_TO_SIZE}`}
                 WHERE id = ${specVersionId}`;
      expect(yield* gaps).toEqual([]);
      const { line } = yield* client.createOrderFromSpec({ specNo, quantity: 10, dueOn: DUE });
      expect(yield* client.getJobSheet({ woNo: line.worksOrderNo! })).toMatchObject({
        gaps: [],
        operations: [],
        jobNotes: expect.stringContaining(BOUGHT_TO_SIZE),
      });
    }),
  );

  it.effect("names the machines that might die cut, and takes no blank set-up for a yes", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const machineCode = yield* fixtures.machine();
      const { client, specVersionId, woNo } = yield* jobFor({
        description: "ZZ die cut pad",
        size: [400, 320, 0],
        blank: [320, 400],
        out: [2, 2],
        machines: [machineCode],
      });
      yield* sql`UPDATE spec_versions SET die_cut = true WHERE id = ${specVersionId}`;
      const can = (capabilities: string) =>
        Effect.gen(function* () {
          yield* sql`UPDATE machines SET capabilities = ${capabilities}::text[] WHERE code = ${machineCode}`;
          const { dieCutStep, dieCutUnknown } = yield* client.getJobSheet({ woNo });
          return { dieCutStep, dieCutUnknown };
        });
      expect(yield* can("{}")).toEqual({ dieCutStep: false, dieCutUnknown: [machineCode] });
      expect(yield* can("{gluer}")).toEqual({ dieCutStep: false, dieCutUnknown: undefined });
      expect(yield* can("{die_cutter}")).toEqual({ dieCutStep: true, dieCutUnknown: undefined });
    }),
  );

  it.effect("asks nothing of hand work, or of a divider pad", () =>
    Effect.gen(function* () {
      const bench = yield* fixtures.machine();
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE machines SET capabilities = '{hand_work}' WHERE code = ${bench}`;
      const labour = yield* jobFor({
        description: "ZZ repack",
        size: [0, 0, 0],
        blank: [0, 0],
        out: [1, 1],
        machines: [bench],
      });
      expect(yield* labour.gaps).toEqual([]);
      const pad = yield* jobFor({
        description: "ZZ divider pad",
        size: [400, 320, 0],
        blank: [320, 400],
        out: [2, 2],
        machines: [bench],
      });
      expect(yield* pad.gaps).toEqual([]);
      expect(yield* pad.proposal).toMatchObject({ neededSheets: 375 });
    }),
  );
});
