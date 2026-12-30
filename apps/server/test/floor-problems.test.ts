import { expect, layer } from "@effect/vitest";
import {
  businessDate,
  type IsoDate,
  RlOneRpcs,
  type Role,
  type StaffUser,
  staffUserWithRoles,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { RpcHandlers } from "../src/handlers.ts";
import { as, fixtures, testLayer, zz } from "./support.ts";

/**
 * Problems reported from the shop floor tablets (Trello card 118): off until a line is turned
 * on; an operator reports a problem on the open job with a photo, the people set for the kind
 * are alerted on the bell, and the office answers Seen and Fixed with a reply the tablet shows.
 */

const today = businessDate();

const makeClient = RpcTest.makeClient(RlOneRpcs);

/** A member of staff with `roles` and a sign-in row. */
const staff = (name: string, roles: ReadonlyArray<Role>) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const id = `zz-${zz("P").toLowerCase()}`;
    const email = `${id}@rlpackaging.ca`;
    yield* sql`
      INSERT INTO auth_user (id, name, email, email_verified) VALUES (${id}, ${name}, ${email}, true)
    `;
    for (const role of roles) {
      yield* sql`INSERT INTO staff_roles (user_id, role) VALUES (${id}, ${role})`;
    }
    return staffUserWithRoles({ id, email, name }, roles);
  }).pipe(Effect.orDie);

/** A stock job for 1000 over a new machine, planned for today, with a die on its item. */
const newJob = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const client = yield* makeClient;
  const customerCode = yield* fixtures.customer();
  const machine = yield* fixtures.machine();
  const spec = yield* fixtures.spec(customerCode, { machines: [machine] });
  const partId = yield* fixtures.finishedPart(spec.specVersionId, customerCode);
  const dieRef = zz("D").slice(0, 12);
  yield* sql`
    UPDATE spec_versions SET die_cut = true, die_ref = ${dieRef} WHERE id = ${spec.specVersionId}
  `;
  const job = yield* client.createStockWorksOrder({
    partId,
    quantity: 1000,
    dueOn: "2033-03-03" as IsoDate,
  });
  yield* sql`
    UPDATE job_operations SET planned_on = ${today}::date, sequence_on_day = 1
    WHERE wo_no = ${job.woNo}
  `;
  const operationId = job.operations.find((o) => o.machineCode === machine)!.id;
  return { woNo: job.woNo, machine, dieRef, operationId };
}).pipe(Effect.orDie);

/** A photo kept in a job's Documents. */
const photoOn = (woNo: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
    const [row] = yield* sql<{ id: number }>`
      INSERT INTO attachments (wo_no, file_name, content_type, size_bytes, content)
      VALUES (${woNo}, 'Problem.jpg', 'image/jpeg', ${bytes.byteLength}, ${bytes})
      RETURNING id
    `;
    return row!.id;
  }).pipe(Effect.orDie);

/** What someone's bell shows about problems: "label: excerpt". */
const problemAlerts = (client: Effect.Success<typeof makeClient>, user: StaffUser) =>
  client.listNotifications({}).pipe(
    as(user),
    Effect.map((page) =>
      page.notifications
        .filter((n) => n.kind === "problem")
        .map((n) => ({ label: n.recordLabel, excerpt: n.excerpt, path: n.path })),
    ),
  );

layer(testLayer(RpcHandlers), { timeout: 30_000 })("problems from the shop floor", (it) => {
  it.effect("is off until a line is turned on", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const job = yield* newJob;

      expect((yield* client.machineFloorProblems({ machineCode: job.machine })).on).toBe(false);
      const refused = yield* client
        .reportFloorProblem({
          machineCode: job.machine,
          operationId: job.operationId,
          type: "machine",
          stopped: true,
        })
        .pipe(Effect.exit);
      expect(Exit.isFailure(refused)).toBe(true);
      expect(JSON.stringify(refused)).toContain("does not take problem reports");

      const on = yield* client.setFloorProblemsOn({ machineCode: job.machine, on: true });
      expect(on.machines.find((m) => m.machineCode === job.machine)?.on).toBe(true);
      expect((yield* client.machineFloorProblems({ machineCode: job.machine })).on).toBe(true);

      yield* client.setFloorProblemsOn({ machineCode: job.machine, on: false });
      expect((yield* client.machineFloorProblems({ machineCode: job.machine })).on).toBe(false);
    }),
  );

  it.effect("alerts Admin, Manager and Production when nobody is set for the kind", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const job = yield* newJob;
      yield* staff("ZZ Fallback admin", ["admin"]);
      yield* staff("ZZ Fallback manager", ["manager"]);
      yield* staff("ZZ Fallback planner", ["production"]);
      yield* staff("ZZ Fallback buyer", ["purchasing"]);
      yield* client.setFloorProblemsOn({ machineCode: job.machine, on: true });
      yield* client.setFloorProblemRecipients({ type: "quality", emails: [], roles: [] });

      const { alerted } = yield* client.reportFloorProblem({
        machineCode: job.machine,
        operationId: job.operationId,
        type: "quality",
        stopped: false,
      });
      expect(new Set(alerted.filter((name) => name.startsWith("ZZ Fallback")))).toEqual(
        new Set(["ZZ Fallback admin", "ZZ Fallback manager", "ZZ Fallback planner"]),
      );
    }),
  );

  it.effect("alerts the people set for the kind, with the job, the kind and the photo", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const job = yield* newJob;
      const buyer = yield* staff("ZZ Buyer", ["purchasing"]);
      const planner = yield* staff("ZZ Planner", ["production"]);
      const driver = yield* staff("ZZ Driver", ["driver"]);
      yield* client.setFloorProblemsOn({ machineCode: job.machine, on: true });

      // Board problems go to the buyer by name; die problems to everyone in Production.
      const settings = yield* client.setFloorProblemRecipients({
        type: "board",
        emails: [buyer.email, driver.email],
        roles: [],
      });
      expect(
        settings.recipients.find((r) => r.type === "board")?.people.map((p) => p.name),
      ).toEqual(["ZZ Buyer", "ZZ Driver"]);
      yield* client.setFloorProblemRecipients({ type: "die", emails: [], roles: ["production"] });

      // A photo from another job is refused.
      const other = yield* newJob;
      const stray = yield* client
        .reportFloorProblem({
          machineCode: job.machine,
          operationId: job.operationId,
          type: "board",
          stopped: false,
          attachmentId: yield* photoOn(other.woNo),
        })
        .pipe(Effect.exit);
      expect(Exit.isFailure(stray)).toBe(true);

      const photo = yield* photoOn(job.woNo);
      const board = yield* client.reportFloorProblem({
        machineCode: job.machine,
        operationId: job.operationId,
        type: "board",
        stopped: true,
        note: "  Sheets are warped  ",
        attachmentId: photo,
      });
      expect(board.status).toBe("sent");
      expect(board.woNo).toBe(job.woNo);
      expect(board.machineCode).toBe(job.machine);
      expect(board.stopped).toBe(true);
      expect(board.note).toBe("Sheets are warped");
      expect(board.attachmentId).toBe(photo);
      // The driver can't open jobs, so isn't alerted.
      expect(board.alerted).toEqual(["ZZ Buyer"]);

      const alerts = yield* problemAlerts(client, buyer);
      expect(alerts).toHaveLength(1);
      expect(alerts[0]?.label).toBe(`Job ${job.woNo} · ${job.machine}`);
      expect(alerts[0]?.excerpt).toContain("Board · machine stopped");
      expect(alerts[0]?.excerpt).toContain("photo");
      expect(alerts[0]?.excerpt).toContain("Sheets are warped");
      expect(alerts[0]?.path).toBe(`/floor-problems?problem=${board.id}`);
      expect(yield* problemAlerts(client, planner)).toEqual([]);
      expect(yield* problemAlerts(client, driver)).toEqual([]);

      // A die problem fills in the die's number and goes to Production.
      const die = yield* client.reportFloorProblem({
        machineCode: job.machine,
        operationId: job.operationId,
        type: "die",
        stopped: false,
      });
      expect(die.toolingNumber).toBe(job.dieRef);
      expect((yield* problemAlerts(client, planner)).map((a) => a.excerpt)[0]).toContain(
        `die ${job.dieRef}`,
      );

      // The office list puts the stopped machine first; the job's page shows both.
      const open = yield* client.listFloorProblems({});
      const mine = open.filter((p) => p.woNo === job.woNo).map((p) => p.id);
      expect(mine).toEqual([board.id, die.id]);
      expect((yield* client.listFloorProblems({ woNo: job.woNo })).map((p) => p.id)).toEqual([
        die.id,
        board.id,
      ]);
      const queues = yield* client.workQueues({ asOf: today as IsoDate });
      expect(queues.floorProblemsOpen).toBeGreaterThanOrEqual(2);
    }),
  );

  it.effect("goes from Sent to Seen to Fixed, with the reply shown on the tablet", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const job = yield* newJob;
      const supervisor = yield* staff("ZZ Supervisor", ["shopfloor"]);
      yield* client.setFloorProblemsOn({ machineCode: job.machine, on: true });

      const sent = yield* client.reportFloorProblem({
        machineCode: job.machine,
        operationId: job.operationId,
        type: "quality",
        stopped: false,
      });
      const seen = yield* client
        .answerFloorProblem({ problemId: sent.id, status: "seen", reply: "OK to run" })
        .pipe(as(supervisor));
      expect(seen.status).toBe("seen");
      expect(seen.seenByName).toBe("ZZ Supervisor");
      expect(seen.reply).toBe("OK to run");

      const fixed = yield* client.answerFloorProblem({ problemId: sent.id, status: "fixed" });
      expect(fixed.status).toBe("fixed");
      expect(fixed.fixedAt).not.toBeNull();
      // Fixing without a reply keeps the one given, and who saw it first.
      expect(fixed.reply).toBe("OK to run");
      expect(fixed.seenByName).toBe("ZZ Supervisor");

      const tablet = yield* client.machineFloorProblems({ machineCode: job.machine });
      expect(tablet.problems.find((p) => p.id === sent.id)?.status).toBe("fixed");
      expect((yield* client.listFloorProblems({})).some((p) => p.id === sent.id)).toBe(false);
      expect(
        (yield* client.listFloorProblems({ show: "fixed" })).some((p) => p.id === sent.id),
      ).toBe(true);

      const again = yield* client
        .answerFloorProblem({ problemId: sent.id, status: "seen" })
        .pipe(Effect.exit);
      expect(Exit.isFailure(again)).toBe(true);
    }),
  );
});
