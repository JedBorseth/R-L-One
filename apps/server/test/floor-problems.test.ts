import { expect } from "@effect/vitest";
import { businessDate, type ReportFloorProblemInput, type StaffUser } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { newStockJob, planStep } from "./records.ts";
import { as, insert, refusedAs, rpc, staffNamed, suite, zz } from "./support.ts";

/**
 * Problems reported from the shop floor tablets (Trello card 118): off until a line is turned
 * on; an operator reports a problem on the open job with a photo, the people set for the kind
 * are alerted on the bell, and the office answers Seen and Fixed with a reply the tablet shows.
 */

const today = businessDate();

/** A stock job for 1000 over a new machine, planned for today, with a die on its item. */
const newJob = Effect.gen(function* () {
  const dieRef = zz("D").slice(0, 12);
  const { woNo, m1, op } = yield* newStockJob(
    {},
    { machines: 1, version: { dieCut: true, dieRef } },
  );
  yield* planStep(op(m1), today, 1);
  /** Reports a problem on its step: one the machine still runs with, unless `more` says otherwise. */
  const report = (
    type: ReportFloorProblemInput["type"],
    more: Partial<ReportFloorProblemInput> = {},
  ) =>
    rpc.reportFloorProblem({
      machineCode: m1,
      operationId: op(m1),
      type,
      stopped: false,
      ...more,
    });
  const onTablet = rpc.machineFloorProblems({ machineCode: m1 });
  const turn = (on: boolean) => rpc.setFloorProblemsOn({ machineCode: m1, on });
  return { woNo, machine: m1, dieRef, report, onTablet, turn };
});

/** A photo kept in a job's Documents. */
const photoOn = (woNo: number) =>
  insert("attachments", {
    woNo,
    fileName: "Problem.jpg",
    contentType: "image/jpeg",
    sizeBytes: 7,
    content: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]),
  });

/** What someone's bell shows about problems: "label: excerpt". */
const problemAlerts = (user: StaffUser) =>
  rpc.listNotifications({}).pipe(
    as(user),
    Effect.map((page) =>
      page.notifications
        .filter((n) => n.kind === "problem")
        .map((n) => ({ label: n.recordLabel, excerpt: n.excerpt, path: n.path })),
    ),
  );

suite("problems from the shop floor", (it) => {
  it("is off until a line is turned on", function* () {
    const job = yield* newJob;

    expect((yield* job.onTablet).on).toBe(false);
    yield* job
      .report("machine", { stopped: true })
      .pipe(refusedAs("InvalidState", "does not take problem reports"));

    const on = yield* job.turn(true);
    expect(on.machines.find((m) => m.machineCode === job.machine)?.on).toBe(true);
    expect((yield* job.onTablet).on).toBe(true);

    yield* job.turn(false);
    expect((yield* job.onTablet).on).toBe(false);
  });

  it("alerts Admin, Manager and Production when nobody is set for the kind", function* () {
    const job = yield* newJob;
    yield* staffNamed("ZZ Fallback admin", ["admin"]);
    yield* staffNamed("ZZ Fallback manager", ["manager"]);
    yield* staffNamed("ZZ Fallback planner", ["production"]);
    yield* staffNamed("ZZ Fallback buyer", ["purchasing"]);
    yield* job.turn(true);
    yield* rpc.setFloorProblemRecipients({ type: "quality", emails: [], roles: [] });

    const { alerted } = yield* job.report("quality");
    expect(new Set(alerted.filter((name) => name.startsWith("ZZ Fallback")))).toEqual(
      new Set(["ZZ Fallback admin", "ZZ Fallback manager", "ZZ Fallback planner"]),
    );
  });

  it("alerts the people set for the kind, with the job, the kind and the photo", function* () {
    const job = yield* newJob;
    const buyer = yield* staffNamed("ZZ Buyer", ["purchasing"]);
    const planner = yield* staffNamed("ZZ Planner", ["production"]);
    const driver = yield* staffNamed("ZZ Driver", ["driver"]);
    yield* job.turn(true);

    // Board problems go to the buyer by name; die problems to everyone in Production.
    const settings = yield* rpc.setFloorProblemRecipients({
      type: "board",
      emails: [buyer.email, driver.email],
      roles: [],
    });
    expect(settings.recipients.find((r) => r.type === "board")?.people.map((p) => p.name)).toEqual([
      "ZZ Buyer",
      "ZZ Driver",
    ]);
    yield* rpc.setFloorProblemRecipients({ type: "die", emails: [], roles: ["production"] });

    // A photo from another job is refused.
    const other = yield* newJob;
    yield* job
      .report("board", { attachmentId: yield* photoOn(other.woNo) })
      .pipe(refusedAs("InvalidState", "that photo is not on job"));

    const photo = yield* photoOn(job.woNo);
    const board = yield* job.report("board", {
      stopped: true,
      note: "  Sheets are warped  ",
      attachmentId: photo,
    });
    expect(board).toMatchObject({
      status: "sent",
      woNo: job.woNo,
      machineCode: job.machine,
      stopped: true,
      note: "Sheets are warped",
      attachmentId: photo,
      // The driver can't open jobs, so isn't alerted.
      alerted: ["ZZ Buyer"],
    });

    const alerts = yield* problemAlerts(buyer);
    expect(alerts).toMatchObject([
      {
        label: `Job ${job.woNo} · ${job.machine}`,
        path: `/floor-problems?problem=${board.id}`,
      },
    ]);
    expect(alerts[0]!.excerpt).toContain("Board · machine stopped");
    expect(alerts[0]!.excerpt).toContain("photo");
    expect(alerts[0]!.excerpt).toContain("Sheets are warped");
    expect(yield* problemAlerts(planner)).toEqual([]);
    expect(yield* problemAlerts(driver)).toEqual([]);

    // A die problem fills in the die's number and goes to Production.
    const die = yield* job.report("die");
    expect(die.toolingNumber).toBe(job.dieRef);
    expect((yield* problemAlerts(planner)).map((a) => a.excerpt)[0]).toContain(`die ${job.dieRef}`);

    // The office list puts the stopped machine first; the job's page shows both.
    const open = yield* rpc.listFloorProblems({});
    const mine = open.filter((p) => p.woNo === job.woNo).map((p) => p.id);
    expect(mine).toEqual([board.id, die.id]);
    expect((yield* rpc.listFloorProblems({ woNo: job.woNo })).map((p) => p.id)).toEqual([
      die.id,
      board.id,
    ]);
    const queues = yield* rpc.workQueues({ asOf: today });
    expect(queues.floorProblemsOpen).toBeGreaterThanOrEqual(2);
  });

  it("goes from Sent to Seen to Fixed, with the reply shown on the tablet", function* () {
    const job = yield* newJob;
    const supervisor = yield* staffNamed("ZZ Supervisor", ["shopfloor"]);
    yield* job.turn(true);

    const { id: problemId } = yield* job.report("quality");
    const seen = yield* rpc
      .answerFloorProblem({ problemId, status: "seen", reply: "OK to run" })
      .pipe(as(supervisor));
    expect(seen).toMatchObject({ status: "seen", seenByName: "ZZ Supervisor", reply: "OK to run" });

    const fixed = yield* rpc.answerFloorProblem({ problemId, status: "fixed" });
    expect(fixed.status).toBe("fixed");
    expect(fixed.fixedAt).not.toBeNull();
    // Fixing without a reply keeps the one given, and who saw it first.
    expect(fixed).toMatchObject({ reply: "OK to run", seenByName: "ZZ Supervisor" });

    const ids = (problems: ReadonlyArray<{ readonly id: number }>) => problems.map((p) => p.id);
    const { problems } = yield* job.onTablet;
    expect(problems.find((p) => p.id === problemId)?.status).toBe("fixed");
    expect(ids(yield* rpc.listFloorProblems({}))).not.toContain(problemId);
    expect(ids(yield* rpc.listFloorProblems({ show: "fixed" }))).toContain(problemId);

    yield* rpc.answerFloorProblem({ problemId, status: "seen" }).pipe(refusedAs("InvalidState"));
  });
});
