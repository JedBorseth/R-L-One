import { expect, layer } from "@effect/vitest";
import {
  businessDate,
  FloorRpcs,
  type IsoDate,
  ProductionRpcs,
  SheetRequestRpcs,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { FloorHandlers } from "../src/floor/handlers.ts";
import { SheetRequestHandlers } from "../src/floor/sheetRequestHandlers.ts";
import { ProductionHandlers } from "../src/production/handlers.ts";
import { fixtures, testLayer, zz } from "./support.ts";

/**
 * Sheet requests and the Forklift screen (Trello card 1mJYpwWj): off until a line is turned on;
 * an operator asks for the job's sheets, the driver takes and delivers them, and the Forklift
 * screen shows the request, what each machine runs and what is next.
 */

const today = businessDate();

/**
 * A stock job for 1000 on a 48" x 80" stock sheet (or with no board), over two new machines
 * (m1, then m2), planned for today.
 */
const newJob = (options: { board?: boolean } = {}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const production = yield* RpcTest.makeClient(ProductionRpcs);
    const customerCode = yield* fixtures.customer();
    const m1 = yield* fixtures.machine();
    const m2 = yield* fixtures.machine();
    const spec = yield* fixtures.spec(customerCode, { machines: [m1, m2] });
    const partId = yield* fixtures.finishedPart(spec.specVersionId, customerCode);
    const board = yield* fixtures.boardPart();
    if (options.board !== false) {
      yield* sql`
        UPDATE spec_versions SET stock_board_part_id = ${board.partId}
        WHERE id = ${spec.specVersionId}
      `;
    }
    const job = yield* production.createStockWorksOrder({
      partId,
      quantity: 1000,
      dueOn: "2033-03-03" as IsoDate,
    });
    const op = (code: string) => job.operations.find((o) => o.machineCode === code)!.id;
    yield* sql`
      UPDATE job_operations SET planned_on = ${today}::date, sequence_on_day = 1
      WHERE wo_no = ${job.woNo}
    `;
    return { sql, production, woNo: job.woNo, m1, m2, op };
  }).pipe(Effect.orDie);

layer(testLayer(Layer.mergeAll(SheetRequestHandlers, FloorHandlers, ProductionHandlers)))(
  "sheet requests",
  (it) => {
    it.effect("is off until a line is turned on, and then nothing else is needed", () =>
      Effect.gen(function* () {
        const client = yield* RpcTest.makeClient(SheetRequestRpcs);
        const job = yield* newJob();

        const off = yield* client.machineSheetRequests({ machineCode: job.m1 });
        expect(off.on).toBe(false);
        const refused = yield* client
          .requestSheets({
            machineCode: job.m1,
            what: "load",
            operationId: job.op(job.m1),
            inMinutes: 0,
          })
          .pipe(Effect.exit);
        expect(Exit.isFailure(refused)).toBe(true);
        expect(JSON.stringify(refused)).toContain("does not take requests");
        const lines = yield* client.sheetRequestMachines();
        expect(lines.find((l) => l.machineCode === job.m1)?.on).toBe(false);

        const turnedOn = yield* client.setSheetRequestsOn({ machineCode: job.m1, on: true });
        expect(turnedOn.find((l) => l.machineCode === job.m1)?.on).toBe(true);
        expect((yield* client.machineSheetRequests({ machineCode: job.m1 })).on).toBe(true);
        // Each line on its own: the second machine is still off.
        expect((yield* client.machineSheetRequests({ machineCode: job.m2 })).on).toBe(false);

        yield* client.setSheetRequestsOn({ machineCode: job.m1, on: false });
        expect((yield* client.machineSheetRequests({ machineCode: job.m1 })).on).toBe(false);
      }),
    );

    it.effect("asks for the job's sheets, and the driver takes and delivers them", () =>
      Effect.gen(function* () {
        const client = yield* RpcTest.makeClient(SheetRequestRpcs);
        const job = yield* newJob();
        yield* client.setSheetRequestsOn({ machineCode: job.m1, on: true });

        const asked = yield* client.requestSheets({
          machineCode: job.m1,
          what: "load",
          operationId: job.op(job.m1),
          inMinutes: 15,
        });
        expect(asked.kind).toBe("sheets");
        expect(asked.status).toBe("requested");
        expect(asked.machineCode).toBe(job.m1);
        expect(asked.woNo).toBe(job.woNo);
        expect([asked.sheetWidth16ths, asked.sheetLength16ths]).toEqual([768, 1280]);
        // What Issue board issues, its extra sheets included.
        const { boardRequiredQty, boardTargetQty } = yield* job.production.getWorksOrder({
          woNo: job.woNo,
        });
        expect(boardTargetQty).toBeGreaterThan(boardRequiredQty!);
        expect(asked.quantity).toBe(boardTargetQty);
        expect(asked.grade).toMatch(/^ZZG/);
        expect(asked.neededAt.getTime() - asked.requestedAt.getTime()).toBe(15 * 60_000);

        // A second tap while the first waits for a driver is refused.
        const twice = yield* client
          .requestSheets({
            machineCode: job.m1,
            what: "load",
            operationId: job.op(job.m1),
            inMinutes: 0,
          })
          .pipe(Effect.exit);
        expect(Exit.isFailure(twice)).toBe(true);

        // The driver's screen shows it with the machine, job, sheet size and quantity.
        const board = yield* client.forkliftBoard();
        const shown = board.requests.find((r) => r.id === asked.id);
        expect(shown?.machineCode).toBe(job.m1);
        expect(shown?.quantity).toBe(asked.quantity);
        const machine = board.machines.find((m) => m.machineCode === job.m1);
        expect(machine?.requestsOn).toBe(true);
        expect(machine?.next[0]?.woNo).toBe(job.woNo);
        expect(machine?.next[0]?.fromMachineCode).toBeNull();
        expect(machine?.next[0]?.sheetsNeeded).toBe(asked.quantity);

        const taken = yield* client.takeSheetRequest({ requestId: asked.id });
        expect(taken.status).toBe("on_the_way");
        expect(taken.takenByName).toBeTruthy();
        expect(taken.takenAt).not.toBeNull();

        // Part loads: once one is on the way, the next can be asked for.
        const next = yield* client.requestSheets({
          machineCode: job.m1,
          what: "load",
          operationId: job.op(job.m1),
          inMinutes: 30,
        });
        expect(next.id).not.toBe(asked.id);
        const cancelled = yield* client.cancelSheetRequest({ requestId: next.id });
        expect(cancelled.status).toBe("cancelled");

        const delivered = yield* client.deliverSheetRequest({ requestId: asked.id });
        expect(delivered.status).toBe("delivered");
        expect(delivered.deliveredAt).not.toBeNull();

        // The operator's tablet sees it delivered; delivered can't be cancelled.
        const tablet = yield* client.machineSheetRequests({ machineCode: job.m1 });
        expect(tablet.requests.find((r) => r.id === asked.id)?.status).toBe("delivered");
        const late = yield* client.cancelSheetRequest({ requestId: asked.id }).pipe(Effect.exit);
        expect(Exit.isFailure(late)).toBe(true);
        const after = yield* client.forkliftBoard();
        const step = after.machines
          .find((m) => m.machineCode === job.m1)
          ?.next.find((j) => j.operationId === job.op(job.m1));
        expect(step?.deliveredAt).not.toBeNull();
      }),
    );

    it.effect("asks for board as it was bought: order sheets, not the press sheets in them", () =>
      Effect.gen(function* () {
        const client = yield* RpcTest.makeClient(SheetRequestRpcs);
        const job = yield* newJob({ board: false });
        const board = yield* fixtures.boardPart();
        const supplies = yield* fixtures.supplies(yield* fixtures.supplier(), board.materialId);
        yield* job.sql`
          UPDATE spec_versions v
          SET supplier_material_id = ${supplies}, sheet_deckle_16ths = 320,
              sheet_chop_16ths = 640, order_across = 2, number_out_deckle = 1, number_out_chop = 1
          FROM parts p JOIN works_orders w ON w.part_id = p.id
          WHERE v.id = p.spec_version_id AND w.wo_no = ${job.woNo}
        `;
        yield* client.setSheetRequestsOn({ machineCode: job.m1, on: true });
        const asked = yield* client.requestSheets({
          machineCode: job.m1,
          what: "load",
          operationId: job.op(job.m1),
          inMinutes: 0,
        });
        // 1,000 boxes, a press sheet each, 2 press sheets across an order sheet.
        expect(asked).toMatchObject({
          quantity: 500,
          sheetWidth16ths: 640,
          sheetLength16ths: 640,
        });
      }),
    );

    it.effect("drops sheets asked for a job that was cancelled, and keeps its scrap", () =>
      Effect.gen(function* () {
        const client = yield* RpcTest.makeClient(SheetRequestRpcs);
        const production = yield* RpcTest.makeClient(ProductionRpcs);
        const job = yield* newJob();
        yield* client.setSheetRequestsOn({ machineCode: job.m1, on: true });
        const ask = (what: "load" | "scrap") =>
          client.requestSheets({
            machineCode: job.m1,
            what,
            operationId: job.op(job.m1),
            inMinutes: 0,
          });
        const sheets = yield* ask("load");
        const scrap = yield* ask("scrap");
        const shown = client
          .forkliftBoard()
          .pipe(Effect.map((board) => board.requests.map((r) => r.id)));
        expect(yield* shown).toEqual(expect.arrayContaining([sheets.id, scrap.id]));

        yield* production.cancelWorksOrder({ woNo: job.woNo });
        const after = yield* shown;
        expect(after).not.toContain(sheets.id);
        expect(after).toContain(scrap.id);
      }),
    );

    it.effect("asks a later machine for the work of the machine before", () =>
      Effect.gen(function* () {
        const client = yield* RpcTest.makeClient(SheetRequestRpcs);
        const job = yield* newJob();
        yield* client.setSheetRequestsOn({ machineCode: job.m2, on: true });
        const asked = yield* client.requestSheets({
          machineCode: job.m2,
          what: "load",
          operationId: job.op(job.m2),
          inMinutes: 0,
        });
        expect(asked.kind).toBe("work");
        expect(asked.fromMachineCode).toBe(job.m1);
        expect(asked.sheetWidth16ths).toBeNull();

        // A step of another machine is refused.
        const wrong = yield* client
          .requestSheets({
            machineCode: job.m2,
            what: "load",
            operationId: job.op(job.m1),
            inMinutes: 0,
          })
          .pipe(Effect.exit);
        expect(Exit.isFailure(wrong)).toBe(true);

        // The other trips need no job.
        const scrap = yield* client.requestSheets({
          machineCode: job.m2,
          what: "scrap",
          inMinutes: 0,
        });
        expect(scrap.kind).toBe("scrap");
        expect(scrap.woNo).toBeNull();
      }),
    );

    it.effect("shows the job a machine is running on the Forklift screen", () =>
      Effect.gen(function* () {
        const client = yield* RpcTest.makeClient(SheetRequestRpcs);
        const floor = yield* RpcTest.makeClient(FloorRpcs);
        // No board, so nothing waits on it being issued.
        const job = yield* newJob({ board: false });
        const operatorCode = yield* fixtures.referenceCode("operator", zz("OP"));
        yield* floor.startTimer({
          machineCode: job.m1,
          operationId: job.op(job.m1),
          kind: "setup",
          operatorCode,
        });
        const board = yield* client.forkliftBoard();
        const machine = board.machines.find((m) => m.machineCode === job.m1);
        expect(machine?.running.map((r) => r.job.woNo)).toEqual([job.woNo]);
        expect(machine?.running[0]?.kind).toBe("setup");
        // The running step is not also listed as next.
        expect(machine?.next.some((j) => j.operationId === job.op(job.m1))).toBe(false);
      }),
    );
  },
);
