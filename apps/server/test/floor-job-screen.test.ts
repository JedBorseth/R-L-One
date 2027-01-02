import { expect } from "@effect/vitest";
import {
  Authentication,
  businessDate,
  CurrentUser,
  FloorRpcs,
  type IsoDate,
  staffUserWithRoles,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { RpcTest } from "effect/rpc";
import { fixtures, refusedAs, rpc, sql, suite, zz } from "./support.ts";

/**
 * The shop floor job screen (Trello cards 102 and 106): where the job goes next, the item's
 * flags, the operator's own run order for the day, and notes for next time.
 */

const today = businessDate();
const daysFrom = (iso: string, days: number) => {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10) as IsoDate;
};

/** A stock job for 1000 over `machines` (two new ones unless given). */
const newJob = (machines?: readonly [string, string]) =>
  Effect.gen(function* () {
    const customerCode = yield* fixtures.customer();
    const [m1, m2] = machines ?? [yield* fixtures.machine(), yield* fixtures.machine()];
    const spec = yield* fixtures.spec(customerCode, { machines: [m1, m2] });
    const partId = yield* fixtures.finishedPart(spec.specVersionId, customerCode);
    const job = yield* rpc.createStockWorksOrder({
      partId,
      quantity: 1000,
      dueOn: "2033-03-03" as IsoDate,
    });
    const op = (code: string) => job.operations.find((o) => o.machineCode === code)!.id;
    return { woNo: job.woNo, m1, m2, op, spec };
  }).pipe(Effect.orDie);

const plan = (operationId: number, day: string, sequence: number | null) =>
  Effect.gen(function* () {
    yield* sql`
      UPDATE job_operations SET planned_on = ${day}::date, sequence_on_day = ${sequence}
      WHERE id = ${operationId}
    `;
  }).pipe(Effect.orDie);

const newStaff = () => {
  const code = zz("U").toLowerCase();
  return staffUserWithRoles({ id: code, email: `${code}@rlpackaging.ca`, name: "ZZ Operator" }, [
    "shopfloor",
  ]);
};

/** The floor client signed in as another member of staff. */
const floorAs = (user: ReturnType<typeof newStaff>) =>
  Effect.gen(function* () {
    yield* sql`
      INSERT INTO auth_user (id, name, email, email_verified)
      VALUES (${user.id}, ${user.name}, ${user.email}, true)
    `;
    return yield* RpcTest.makeClient(FloorRpcs).pipe(
      Effect.provideService(Authentication, (effect) =>
        Effect.provideService(effect, CurrentUser, user),
      ),
    );
  });

suite("shop floor job screen", (it) => {
  it("tells the operator the item, its flags and where the job goes next", function* () {
    const { woNo, m1, m2, spec } = yield* newJob();
    const first = yield* rpc.floorJob({ machineCode: m1, woNo });
    expect(first).toMatchObject({ specNo: spec.specNo, nextMachineCode: m2 });
    expect(first.flagIds ?? []).toEqual([]);
    const last = yield* rpc.floorJob({ machineCode: m2, woNo });
    expect(last.nextMachineCode).toBeNull();
  });

  it("saves the operator's run order for today, and brings a job forward to today", function* () {
    const a = yield* newJob();
    const machines = [a.m1, a.m2] as const;
    const b = yield* newJob(machines);
    const c = yield* newJob(machines);
    const later = yield* newJob(machines);
    yield* plan(a.op(a.m1), today, 1);
    yield* plan(b.op(a.m1), today, 2);
    yield* plan(c.op(a.m1), daysFrom(today, -2), 1);
    yield* plan(later.op(a.m1), daysFrom(today, 3), 1);
    const before = yield* rpc.floorMachine({ machineCode: a.m1 });
    expect(before.jobs.map((j) => j.woNo)).toEqual([c.woNo, a.woNo, b.woNo]);

    // The operator drags b to the top; the rest keep their order after it.
    yield* rpc.reorderFloorJobs({ machineCode: a.m1, operationIds: [b.op(a.m1)] });
    const after = yield* rpc.floorMachine({ machineCode: a.m1 });
    expect(after.jobs.map((j) => j.woNo)).toEqual([b.woNo, c.woNo, a.woNo]);
    expect(after.jobs.every((j) => j.plannedOn === today)).toBe(true);

    // A job not on today's list can't be slipped in.
    yield* rpc
      .reorderFloorJobs({ machineCode: a.m1, operationIds: [later.op(a.m1), a.op(a.m1)] })
      .pipe(refusedAs("InvalidState"));
    yield* rpc
      .reorderFloorJobs({ machineCode: a.m1, operationIds: [a.op(a.m1), a.op(a.m1)] })
      .pipe(refusedAs("InvalidState"));
    yield* rpc
      .reorderFloorJobs({ machineCode: "ZZNONE", operationIds: [a.op(a.m1)] })
      .pipe(refusedAs("NotFound"));
  });

  it("keeps notes for next time; the writer and the office may change them", function* () {
    const { woNo, m1, spec } = yield* newJob();
    const operatorCode = yield* fixtures.referenceCode("operator", zz("OP"));
    const writer = yield* floorAs(newStaff());
    const other = yield* floorAs(newStaff());

    const note = yield* writer.addItemRunNote({
      specNo: spec.specNo,
      machineCode: m1,
      note: "Run slower on the last 100: the scores crack.",
      woNo,
      operatorCode,
    });
    expect(note).toMatchObject({
      specNo: spec.specNo,
      machineCode: m1,
      note: "Run slower on the last 100: the scores crack.",
      woNo,
      canChange: true,
    });
    expect(note.operatorName).toBeTruthy();
    const everywhere = yield* writer.addItemRunNote({
      specNo: spec.specNo,
      note: "Bundles of 25.",
    });
    expect(everywhere.machineCode).toBeNull();

    const seen = yield* other.itemRunNotes({ specNo: spec.specNo });
    expect(seen.map((n) => n.id)).toEqual([everywhere.id, note.id]);
    expect(seen.every((n) => !n.canChange)).toBe(true);
    yield* other
      .updateItemRunNote({ id: note.id, note: "Never mind" })
      .pipe(refusedAs("Forbidden"));
    yield* other.deleteItemRunNote({ id: note.id }).pipe(refusedAs("Forbidden"));

    const changed = yield* writer.updateItemRunNote({
      id: note.id,
      note: "Run slower on the last 200.",
    });
    expect(changed).toMatchObject({ note: "Run slower on the last 200." });
    expect(changed.updatedAt).not.toBeNull();

    // The office (the test user is an admin) may put anyone's note right or remove it.
    const office = yield* rpc.itemRunNotes({ specNo: spec.specNo });
    expect(office.every((n) => n.canChange)).toBe(true);
    yield* rpc.deleteItemRunNote({ id: everywhere.id });
    const left = yield* rpc.itemRunNotes({ specNo: spec.specNo });
    expect(left.map((n) => n.id)).toEqual([note.id]);

    yield* rpc.itemRunNotes({ specNo: "ZZNOITEM" }).pipe(refusedAs("NotFound"));
    yield* writer
      .addItemRunNote({ specNo: spec.specNo, note: "x", operatorCode: "ZZNOBODY" })
      .pipe(refusedAs("UnknownReference"));
  });
});
