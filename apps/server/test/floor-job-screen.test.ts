import { expect } from "@effect/vitest";
import { businessDate } from "@rl-one/domain";
import { addDays } from "../src/production/Calendar.ts";
import { newStockJob, planStep } from "./records.ts";
import { as, refusedAs, rpc, staffNamed, suite } from "./support.ts";

/**
 * The shop floor job screen (Trello cards 102 and 106): where the job goes next, the item's
 * flags, the operator's own run order for the day, and notes for next time.
 */

const today = businessDate();

suite("shop floor job screen", (it) => {
  it("tells the operator the item, its flags and where the job goes next", function* () {
    const { woNo, m1, m2, specNo } = yield* newStockJob();
    const first = yield* rpc.floorJob({ machineCode: m1, woNo });
    expect(first).toMatchObject({ specNo, nextMachineCode: m2 });
    expect(first.flagIds ?? []).toEqual([]);
    expect(yield* rpc.floorJob({ machineCode: m2, woNo })).toMatchObject({ nextMachineCode: null });
  });

  it("saves the operator's run order for today, and brings a job forward to today", function* () {
    const a = yield* newStockJob();
    const { m1: machineCode, machines } = a;
    const b = yield* newStockJob({}, { machines });
    const c = yield* newStockJob({}, { machines });
    const later = yield* newStockJob({}, { machines });
    yield* planStep(a.op(machineCode), today, 1);
    yield* planStep(b.op(machineCode), today, 2);
    yield* planStep(c.op(machineCode), addDays(today, -2), 1);
    yield* planStep(later.op(machineCode), addDays(today, 3), 1);
    const before = yield* rpc.floorMachine({ machineCode });
    expect(before.jobs.map((j) => j.woNo)).toEqual([c.woNo, a.woNo, b.woNo]);

    // The operator drags b to the top; the rest keep their order after it.
    yield* rpc.reorderFloorJobs({ machineCode, operationIds: [b.op(machineCode)] });
    const after = yield* rpc.floorMachine({ machineCode });
    expect(after.jobs.map((j) => j.woNo)).toEqual([b.woNo, c.woNo, a.woNo]);
    expect(after.jobs.every((j) => j.plannedOn === today)).toBe(true);

    // A job not on today's list can't be slipped in.
    const step = a.op(machineCode);
    yield* rpc
      .reorderFloorJobs({ machineCode, operationIds: [later.op(machineCode), step] })
      .pipe(refusedAs("InvalidState"));
    yield* rpc
      .reorderFloorJobs({ machineCode, operationIds: [step, step] })
      .pipe(refusedAs("InvalidState"));
    yield* rpc
      .reorderFloorJobs({ machineCode: "ZZNONE", operationIds: [step] })
      .pipe(refusedAs("NotFound"));
  });

  it("keeps notes for next time; the writer and the office may change them", function* () {
    const { woNo, m1, specNo, operatorCode } = yield* newStockJob();
    const asWriter = as(yield* staffNamed("ZZ Operator", ["shopfloor"]));
    const asOther = as(yield* staffNamed("ZZ Operator", ["shopfloor"]));

    const wrote = {
      specNo,
      machineCode: m1,
      note: "Run slower on the last 100: the scores crack.",
      woNo,
    };
    const note = yield* rpc.addItemRunNote({ ...wrote, operatorCode }).pipe(asWriter);
    expect(note).toMatchObject({ ...wrote, canChange: true });
    expect(note.operatorName).toBeTruthy();
    const everywhere = yield* rpc.addItemRunNote({ specNo, note: "Bundles of 25." }).pipe(asWriter);
    expect(everywhere.machineCode).toBeNull();

    const seen = yield* rpc.itemRunNotes({ specNo }).pipe(asOther);
    expect(seen.map((n) => n.id)).toEqual([everywhere.id, note.id]);
    expect(seen.every((n) => !n.canChange)).toBe(true);
    yield* rpc
      .updateItemRunNote({ id: note.id, note: "Never mind" })
      .pipe(asOther, refusedAs("Forbidden"));
    yield* rpc.deleteItemRunNote({ id: note.id }).pipe(asOther, refusedAs("Forbidden"));

    const changed = yield* rpc
      .updateItemRunNote({ id: note.id, note: "Run slower on the last 200." })
      .pipe(asWriter);
    expect(changed).toMatchObject({ note: "Run slower on the last 200." });
    expect(changed.updatedAt).not.toBeNull();

    // The office (the test user is an admin) may put anyone's note right or remove it.
    const office = yield* rpc.itemRunNotes({ specNo });
    expect(office.every((n) => n.canChange)).toBe(true);
    yield* rpc.deleteItemRunNote({ id: everywhere.id });
    expect(yield* rpc.itemRunNotes({ specNo })).toMatchObject([{ id: note.id }]);

    yield* rpc.itemRunNotes({ specNo: "ZZNOITEM" }).pipe(refusedAs("NotFound"));
    yield* rpc
      .addItemRunNote({ specNo, note: "x", operatorCode: "ZZNOBODY" })
      .pipe(asWriter, refusedAs("UnknownReference"));
  });
});
