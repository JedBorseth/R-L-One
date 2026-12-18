import { businessDate } from "@rl-one/domain";
import { afterAll, describe, expect, it } from "vitest";
import { mondayOf } from "../src/components/planning/model.ts";
import { addDays } from "../src/lib/format.ts";
import { inputSchema, toolPayload } from "../src/server/mcp/tool.ts";
import { PRODUCTION_TOOLS } from "../src/server/mcp/tools/production.ts";
import { callRpc, callTool, handlerAs, pool, staff, toolJson, zz } from "./support/mcp.ts";

const today = businessDate();
const yesterday = addDays(today, -1);

/** A working week far ahead (the company works Tuesday to Friday), away from other tests. */
const [TUE, WED, THU, FRI] = ["2040-03-06", "2040-03-07", "2040-03-08", "2040-03-09"] as const;
const NEXT_TUE = "2040-03-13";

const planner = handlerAs(() => staff(["production"]));
const floor = handlerAs(() => staff(["shopfloor"]));

const one = async <T>(sql: string, values: ReadonlyArray<unknown> = []): Promise<T> =>
  (await pool.query(sql, [...values])).rows[0] as T;

/**
 * This run's customers and machines: their work is called off and they are retired at the end,
 * so they stop showing as late work and crowding the lists other tests read.
 */
const customers: Array<string> = [];
const machines: Array<string> = [];
afterAll(async () => {
  await pool.query(
    `UPDATE purchase_order_lines SET status = 'cancelled' WHERE works_order_no IN (
       SELECT w.wo_no FROM works_orders w JOIN parts p ON p.id = w.part_id
       WHERE p.customer_code = ANY ($1))`,
    [customers],
  );
  await pool.query(
    `UPDATE works_orders w SET status = 'cancelled' FROM parts p
     WHERE p.id = w.part_id AND p.customer_code = ANY ($1)`,
    [customers],
  );
  await pool.query("UPDATE machines SET active = false WHERE code = ANY ($1)", [machines]);
});

const customer = async () => {
  const code = zz();
  customers.push(code);
  await pool.query("INSERT INTO customers (code, name) VALUES ($1, 'ZZ MCP Customer')", [code]);
  return code;
};

/**
 * Two crew, 1,000 blanks an hour, 30 minutes' setup. A machine code is at most six characters,
 * so "ZZ" and four random ones sometimes land on a test machine already there: draw again.
 */
const machine = async (operationCode: string | null = null): Promise<string> => {
  const code = `ZZ${zz().slice(4, 8)}`;
  const inserted = await pool.query(
    `INSERT INTO machines (code, description, operators, run_speed, setup_minutes, operation_code)
     VALUES ($1, 'ZZ MCP machine', 2, 1000, 30, $2)
     ON CONFLICT (code) DO NOTHING`,
    [code, operationCode],
  );
  if (inserted.rowCount === 0) return machine(operationCode);
  machines.push(code);
  return code;
};

interface Step {
  readonly machine: string;
  readonly plannedOn?: string;
  readonly locked?: boolean;
  /** An outside process: a supplier does it. */
  readonly outside?: string;
}

/**
 * A stock job for 1,000 of a customer's item, its steps at 10, 20, ... `board`: its item is
 * made from a mill board, so it can be short of it.
 */
const job = async (options: {
  readonly customerCode: string;
  readonly dueOn: string;
  readonly steps?: ReadonlyArray<Step>;
  readonly status?: string;
  readonly sheetPrinted?: boolean;
  readonly board?: boolean;
}) => {
  const { customerCode } = options;
  const { id: specId } = await one<{ id: number }>(
    "INSERT INTO specs (item_no, customer_code) VALUES ($1, $2) RETURNING id",
    [`ZZS${zz().slice(3)}`, customerCode],
  );
  let board: { partId: number; supplierCode: string } | undefined;
  let supplierMaterialId: number | null = null;
  if (options.board) {
    const supplierCode = zz();
    await pool.query("INSERT INTO suppliers (code, name) VALUES ($1, 'ZZ MCP Mill')", [
      supplierCode,
    ]);
    const grade = `ZZG${zz().slice(3)}`;
    const { id: materialId } = await one<{ id: number }>(
      "INSERT INTO materials (grade, description) VALUES ($1, 'ZZ MCP board') RETURNING id",
      [grade],
    );
    supplierMaterialId = (
      await one<{ id: number }>(
        "INSERT INTO supplier_materials (material_id, supplier_code) VALUES ($1, $2) RETURNING id",
        [materialId, supplierCode],
      )
    ).id;
    const { id: partId } = await one<{ id: number }>(
      `INSERT INTO parts (part_no, kind, description, material_id, deckle_16ths, chop_16ths)
       VALUES ($1, 'board', 'ZZ MCP sheet', $2, 768, 1280) RETURNING id`,
      [`${grade}-0768x1280`, materialId],
    );
    board = { partId, supplierCode };
  }
  const { id: versionId } = await one<{ id: number }>(
    `INSERT INTO spec_versions (spec_id, version_no, status, description, length_16ths, width_16ths,
                                depth_16ths, blank_width_16ths, blank_length_16ths, supplier_material_id)
     VALUES ($1, 1, 'approved', 'ZZ MCP box', 192, 160, 128, 293, 736, $2) RETURNING id`,
    [specId, supplierMaterialId],
  );
  const { id: partId } = await one<{ id: number }>(
    `INSERT INTO parts (part_no, kind, description, spec_version_id, customer_code)
     VALUES ($1, 'finished', 'ZZ MCP box', $2, $3) RETURNING id`,
    [zz(), versionId, customerCode],
  );
  const { woNo } = await one<{ woNo: number }>(
    `INSERT INTO works_orders (wo_no, part_id, quantity, due_on, status, job_sheet_printed_at)
     VALUES (next_number('job'), $1, 1000, $2, $3, $4) RETURNING wo_no AS "woNo"`,
    [partId, options.dueOn, options.status ?? "open", options.sheetPrinted ? new Date() : null],
  );
  const steps: Array<number> = [];
  for (const [i, step] of (options.steps ?? []).entries()) {
    const { id } = await one<{ id: number }>(
      `INSERT INTO job_operations (wo_no, seq, machine_code, setup_minutes, run_speed, operators,
                                   planned_qty, planned_on, date_locked, outside_process_code)
       VALUES ($1, $2, $3, 30, 1000, 2, 1000, $4, $5, $6) RETURNING id`,
      [
        woNo,
        10 * (i + 1),
        step.machine,
        step.plannedOn ?? null,
        step.locked ?? false,
        step.outside ?? null,
      ],
    );
    steps.push(id);
  }
  return { woNo, steps, board };
};

const boardPo = (made: Awaited<ReturnType<typeof job>>, dueOn: string) =>
  callRpc(["admin"], "createPurchaseOrder", {
    type: "board",
    supplierCode: made.board!.supplierCode,
    lines: [
      {
        partId: made.board!.partId,
        quantity: 1000,
        price: 100,
        priceBasis: "per_msf",
        worksOrderNo: made.woNo,
        dueOn,
      },
    ],
  });

/**
 * The answer of a tool that takes no filter to narrow it to this test's rows. The tests share their database, so other tests' rows
 * can push it past the size a tool returns; its RPC then answers with the same payload.
 */
// biome-ignore lint/suspicious/noExplicitAny: a tool's JSON, whose shape each test checks.
const wholeList = async (name: string, args: object = {}): Promise<any> => {
  const answer = await callTool(planner, name, args);
  if (!answer.isError) return JSON.parse(answer.text);
  expect(answer.text).toContain("too large");
  const tool = PRODUCTION_TOOLS.find((t) => t.name === name)!;
  return callRpc(
    ["production"],
    tool.rpc,
    toolPayload(tool, { ...args }, { email: "zz-mcp@rlpackaging.ca", today }),
  );
};

const woNos = (rows: ReadonlyArray<{ woNo: number }>) => rows.map((r) => r.woNo);
/** Each of a job's steps' planned days, in route order. */
const days = (steps: ReadonlyArray<{ plannedOn: string | null }>) => steps.map((s) => s.plannedOn);

describe("the production tools' defaults", () => {
  const defaultsOf = (name: string) =>
    toolPayload(PRODUCTION_TOOLS.find((t) => t.name === name)!, {}, { email: "", today: WED });

  it("fill in the plant's day, so the dates can be left out", () => {
    expect(defaultsOf("machineSchedule")).toEqual({ from: WED, to: FRI });
    expect(defaultsOf("productionPlan")).toEqual({ dueTo: "2040-03-21", limit: 50 });
    expect(defaultsOf("weekCrew")).toEqual({ weekOf: "2040-03-05" });
    expect(defaultsOf("productionReport")).toEqual({ from: WED, to: WED });
    expect(defaultsOf("productionOee")).toEqual({ from: "2040-03-01", to: WED });
    expect(defaultsOf("rescheduleArrears")).toEqual({ before: WED });
    const required = (name: string) =>
      inputSchema(PRODUCTION_TOOLS.find((t) => t.name === name)!).required;
    expect(required("machineSchedule")).toBeUndefined();
    expect(required("machineJobs")).toEqual(["machineCode"]);
    // Where the arrears go is the person's to say.
    expect(required("rescheduleArrears")).toEqual(["to"]);
  });
});

describe("finding jobs", () => {
  it("lists overdue jobs, and job sheets still to print", async () => {
    const customerCode = await customer();
    const late = await job({ customerCode, dueOn: yesterday, sheetPrinted: true });
    const dueToday = await job({ customerCode, dueOn: today });
    const lateDone = await job({ customerCode, dueOn: yesterday, status: "complete" });

    const overdue = await toolJson(planner, "listWorksOrders", {
      customerCode,
      outstandingOnly: true,
      dueTo: yesterday,
    });
    expect(woNos(overdue)).toEqual([late.woNo]);

    const toPrint = await toolJson(planner, "listWorksOrders", {
      customerCode,
      outstandingOnly: true,
      jobSheetPrinted: false,
    });
    expect(woNos(toPrint)).toEqual([dueToday.woNo]);

    const all = await toolJson(planner, "listWorksOrders", { customerCode });
    expect(woNos(all)).toEqual([late.woNo, lateDone.woNo, dueToday.woNo]);
  });

  it("gives a job with its steps' ids, without costs for planners", async () => {
    const customerCode = await customer();
    const code = await machine();
    const made = await job({ customerCode, dueOn: FRI, steps: [{ machine: code }], board: true });
    const read = await toolJson(planner, "getWorksOrder", { woNo: made.woNo });
    expect(read).toMatchObject({
      customerCode,
      boardRequiredQty: 1000,
      boardIssuedQty: 0,
      costs: null,
      operations: [
        {
          id: made.steps[0],
          machineCode: code,
          plannedOn: null,
          remainingQty: 1000,
          step: { no: 1, of: 1, state: "current" },
        },
      ],
    });
  });

  it("lists jobs with no route", async () => {
    const customerCode = await customer();
    const bare = await job({ customerCode, dueOn: "2000-01-04" });
    const routed = await job({
      customerCode,
      dueOn: "2000-01-04",
      steps: [{ machine: await machine() }],
    });
    const listed = woNos(await wholeList("listJobsWithoutRoute"));
    expect(listed).toContain(bare.woNo);
    expect(listed).not.toContain(routed.woNo);
  });
});

describe("board shortages", () => {
  it("lists jobs whose board is not here, ordered or not", async () => {
    const customerCode = await customer();
    const dueOn = addDays(today, 7);
    const toOrder = await job({ customerCode, dueOn, board: true });
    const ordered = await job({ customerCode, dueOn, board: true });
    await boardPo(ordered, addDays(today, 3));
    const held = await job({ customerCode, dueOn, board: true });
    await pool.query(
      "INSERT INTO pallets (part_id, quantity, works_order_no) VALUES ($1, 1000, $2)",
      [held.board!.partId, held.woNo],
    );
    const noBoard = await job({ customerCode, dueOn });
    const beyondDefault = await job({ customerCode, dueOn: addDays(today, 15), board: true });

    const short = await toolJson(planner, "productionPlan", { customerCode, board: "short" });
    expect(short).toEqual([
      expect.objectContaining({
        woNo: toOrder.woNo,
        board: expect.objectContaining({ state: "to_order", inStock: false, dueOn: null }),
      }),
      expect.objectContaining({
        woNo: ordered.woNo,
        board: expect.objectContaining({ state: "ordered", dueOn: addDays(today, 3) }),
      }),
    ]);
    const canRun = await toolJson(planner, "productionPlan", { customerCode, board: "in_stock" });
    expect(woNos(canRun)).toEqual([held.woNo, noBoard.woNo]);
    const later = await toolJson(planner, "productionPlan", {
      customerCode,
      dueTo: addDays(today, 15),
    });
    expect(woNos(later)).toContain(beyondDefault.woNo);
  });

  it("says which jobs are planned before their stock arrives", async () => {
    const customerCode = await customer();
    const code = await machine();
    // The oldest due dates there are, so they lead the list whatever else is on order.
    const steps = [{ machine: code, plannedOn: "1999-01-05" }];
    const early = await job({ customerCode, dueOn: "1999-01-08", board: true, steps });
    const ready = await job({ customerCode, dueOn: "1999-01-08", board: true, steps });
    for (const made of [early, ready]) await boardPo(made, "1999-01-07");
    await pool.query(
      "INSERT INTO pallets (part_id, quantity, works_order_no) VALUES ($1, 1000, $2)",
      [ready.board!.partId, ready.woNo],
    );
    const { lines } = await wholeList("stockOnOrder");
    const of = (woNo: number) =>
      lines.find((l: { job: { woNo: number } | null }) => l.job?.woNo === woNo);
    expect(of(early.woNo)).toMatchObject({
      outstandingQty: 1000,
      late: true,
      job: { waiting: true, runsBeforeStock: true },
    });
    // Its board came some other way; it sorts after every job held up, so it may be past the cap.
    expect(of(ready.woNo)?.job.runsBeforeStock ?? false).toBe(false);
  });
});

describe("the plan", () => {
  it("shows days over capacity and steps planned after the due date", async () => {
    const customerCode = await customer();
    const code = await machine();
    const other = await machine();
    // Each step is half an hour's setup and an hour's run for two: 2.5 crew-hours.
    const jobs = [];
    for (let i = 0; i < 4; i++) {
      jobs.push(
        await job({ customerCode, dueOn: THU, steps: [{ machine: code, plannedOn: THU }] }),
      );
    }
    const late = await job({
      customerCode,
      dueOn: THU,
      steps: [{ machine: code, plannedOn: FRI }],
    });
    const elsewhere = await job({
      customerCode,
      dueOn: THU,
      steps: [{ machine: other, plannedOn: THU }],
    });

    const plan = await toolJson(planner, "machineSchedule", {
      machineCode: code,
      from: TUE,
      to: FRI,
    });
    expect(plan.days).toEqual([
      expect.objectContaining({ day: TUE, plannedHours: 0, capacityHours: 9.5 }),
      expect.objectContaining({ day: WED, plannedHours: 0 }),
      // More hours than the machine works.
      expect.objectContaining({
        day: THU,
        operationCount: 4,
        plannedHours: 10,
        capacityHours: 9.5,
      }),
      expect.objectContaining({ day: FRI, plannedHours: 2.5 }),
    ]);
    const lateOnes = plan.operations.filter((o: { late: boolean }) => o.late);
    expect(woNos(lateOnes)).toEqual([late.woNo]);
    expect(woNos(plan.operations)).toEqual([...woNos(jobs), late.woNo]);
    expect(woNos(plan.operations)).not.toContain(elsewhere.woNo);
  });

  it("gives the next days, a machine's work and its arrears without being told the date", async () => {
    const customerCode = await customer();
    const code = await machine();
    const steps = (plannedOn: string) => [{ machine: code, plannedOn }];
    const dueOn = addDays(today, 30);
    const behind = await job({ customerCode, dueOn, steps: steps("1999-01-05") });
    const now = await job({ customerCode, dueOn, steps: steps(today), sheetPrinted: true });
    const soon = await job({ customerCode, dueOn, steps: steps(addDays(today, 2)) });
    const later = await job({ customerCode, dueOn, steps: steps(addDays(today, 5)) });

    const schedule = await toolJson(planner, "machineSchedule", { machineCode: code });
    expect(schedule).toMatchObject({ from: today, to: addDays(today, 2) });
    expect(woNos(schedule.operations)).toEqual([now.woNo, soon.woNo]);

    const work = await toolJson(floor, "machineJobs", { machineCode: code });
    expect(work).toEqual([
      expect.objectContaining({ woNo: behind.woNo, loadedQty: 0, bookable: false }),
      expect.objectContaining({ woNo: now.woNo, loadedQty: 1000, bookable: true }),
    ]);
    const week = await toolJson(planner, "machineJobs", {
      machineCode: code,
      through: addDays(today, 5),
    });
    expect(woNos(week)).toContain(later.woNo);

    const oldest = woNos(await toolJson(planner, "planArrears", { before: "1999-01-06" }));
    expect(oldest).toContain(behind.woNo);
    const arrears = woNos(await wholeList("planArrears"));
    expect(arrears).toContain(behind.woNo);
    expect(arrears).not.toContain(now.woNo);
  });

  it("tries moves without saving them", async () => {
    const customerCode = await customer();
    const code = await machine();
    const made = await job({
      customerCode,
      dueOn: WED,
      steps: [
        { machine: code, plannedOn: TUE },
        { machine: code, plannedOn: WED },
      ],
    });
    const tried = await wholeList("planWhatIf", {
      from: TUE,
      to: FRI,
      moves: [{ operationId: made.steps[0], plannedOn: THU }],
    });
    const mine = tried.schedule.operations.filter((o: { woNo: number }) => o.woNo === made.woNo);
    // The second step is pushed after the first, and both are now past the due date.
    expect(mine).toEqual([
      expect.objectContaining({ plannedOn: THU, late: true }),
      expect.objectContaining({ plannedOn: FRI, late: true }),
    ]);
    const saved = await toolJson(planner, "getWorksOrder", { woNo: made.woNo });
    expect(days(saved.operations)).toEqual([TUE, WED]);
  });
});

describe("machines, crew, timers and outwork", () => {
  it("lists machines and this week's crew", async () => {
    const code = await machine();
    const idle = await machine();
    await pool.query("UPDATE machines SET active = false WHERE code = $1", [idle]);
    const inUse = await wholeList("listMachines");
    expect(inUse).toContainEqual(
      expect.objectContaining({ code, operators: 2, runSpeed: 1000, labourRate: null }),
    );
    expect(inUse.map((m: { code: string }) => m.code)).not.toContain(idle);

    const operatorCode = zz();
    await callRpc(["admin"], "upsertReferenceCode", {
      kind: "operator",
      code: operatorCode,
      description: "ZZ Operator",
    });
    const thisWeek = mondayOf(today);
    await callRpc(["production"], "setMachineCrew", {
      weekOf: thisWeek,
      machineCode: code,
      operatorCodes: [operatorCode],
    });
    const crew = await toolJson(planner, "weekCrew");
    expect(crew.weekOf).toBe(thisWeek);
    expect(crew.assignments).toContainEqual({
      machineCode: code,
      operatorCode,
      operatorName: "ZZ Operator",
    });
    const tuesday = await callTool(planner, "weekCrew", { weekOf: TUE });
    expect(tuesday.isError).toBe(true);
    expect(tuesday.text).toContain("ValidationFailed");
  });

  it("shows what is running, and what suppliers are doing", async () => {
    const customerCode = await customer();
    const code = await machine();
    const operatorCode = zz();
    await callRpc(["admin"], "upsertReferenceCode", {
      kind: "operator",
      code: operatorCode,
      description: "ZZ Operator",
    });
    const made = await job({
      customerCode,
      dueOn: FRI,
      sheetPrinted: true,
      steps: [{ machine: code }, { machine: code, outside: "PRINT" }],
    });
    const timer = await callRpc(["production"], "startTimer", {
      machineCode: code,
      operationId: made.steps[0],
      kind: "setup",
      operatorCode,
    });
    const running = await toolJson(floor, "runningTimers");
    expect(running).toContainEqual(
      expect.objectContaining({
        machineCode: code,
        woNo: made.woNo,
        kind: "setup",
        pausedAt: null,
      }),
    );
    await callRpc(["production"], "discardTimer", { timerId: timer.id });
    const after = await toolJson(floor, "runningTimers");
    expect(woNos(after)).not.toContain(made.woNo);

    const outwork = await toolJson(planner, "listOutwork", { woNo: made.woNo });
    expect(outwork).toEqual([
      expect.objectContaining({ kind: "step", status: "to_order", operationId: made.steps[1] }),
    ]);
  });
});

describe("the production reports", () => {
  it("give what was made, down and scrapped", async () => {
    const customerCode = await customer();
    const code = await machine();
    const quiet = await machine();
    const operatorCode = zz();
    await callRpc(["admin"], "upsertReferenceCode", {
      kind: "operator",
      code: operatorCode,
      description: "ZZ Operator",
    });
    const made = await job({
      customerCode,
      dueOn: today,
      sheetPrinted: true,
      steps: [{ machine: code }, { machine: quiet }],
    });
    const booking = {
      operationId: made.steps[0],
      goodQty: 900,
      scrapQty: 100,
      runHours: 1,
      downHours: 0.5,
      downtimeReasonCode: "MACHINE",
      wasteReasonCode: "SETUP",
      operatorCode,
    };
    await callRpc(["production"], "bookProduction", booking);
    // Ten days ago: outside the reports' default week.
    await callRpc(["production"], "bookProduction", {
      ...booking,
      goodQty: 50,
      scrapQty: 5,
      bookedAt: new Date(`${addDays(today, -10)}T20:00:00Z`),
    });

    const report = await toolJson(planner, "productionReport", { machineCode: code });
    expect(report).toEqual([
      expect.objectContaining({
        day: today,
        woNo: made.woNo,
        operatorName: "ZZ Operator",
        goodQty: 900,
        runHours: 1,
      }),
    ]);

    const downtime = await toolJson(planner, "productionDowntime", { machineCode: code });
    expect(downtime).toEqual([
      expect.objectContaining({
        reasonCode: "MACHINE",
        downHours: 0.5,
        stops: 1,
        downCost: null,
      }),
    ]);

    const waste = await toolJson(planner, "productionWaste", { machineCode: code });
    expect(waste.lines).toEqual([
      expect.objectContaining({ reasonCode: "SETUP", scrapQty: 100, woNo: made.woNo }),
    ]);
    expect(waste.machines).toEqual([
      expect.objectContaining({ machineCode: code, goodQty: 900, scrapQty: 100 }),
    ]);

    const oee = await toolJson(planner, "productionOee", { machineCode: code });
    expect(oee.machines).toEqual([
      expect.objectContaining({ machineCode: code, quality: 0.9, performance: 1, downHours: 0.5 }),
    ]);
    const month = await toolJson(planner, "productionOee", {
      machineCode: code,
      from: addDays(today, -30),
      to: today,
    });
    expect(month.machines[0].goodQty).toBe(950);
  });
});

describe("the planning write tools", () => {
  const planned = async (...steps: ReadonlyArray<Omit<Step, "machine">>) => {
    const code = await machine();
    const customerCode = await customer();
    const made = await job({
      customerCode,
      dueOn: FRI,
      steps: steps.map((s) => ({ machine: code, ...s })),
    });
    return { ...made, code, customerCode };
  };
  const readDays = async (woNo: number) =>
    days((await toolJson(planner, "getWorksOrder", { woNo })).operations);

  it("plan a step, pushing the job's later unlocked steps", async () => {
    const pushed = await planned({ plannedOn: TUE }, { plannedOn: WED });
    await toolJson(planner, "planOperation", {
      operationId: pushed.steps[0],
      plannedOn: "2040-03-10", // A Saturday: closed, and Monday is catch-up only.
    });
    expect(await readDays(pushed.woNo)).toEqual([NEXT_TUE, "2040-03-14"]);

    const locked = await planned({ plannedOn: TUE }, { plannedOn: WED, locked: true });
    await toolJson(planner, "planOperation", { operationId: locked.steps[0], plannedOn: THU });
    expect(await readDays(locked.woNo)).toEqual([THU, WED]);

    const alone = await planned({ plannedOn: TUE }, { plannedOn: WED });
    await toolJson(planner, "planOperation", {
      operationId: alone.steps[0],
      plannedOn: THU,
      pushLater: false,
    });
    expect(await readDays(alone.woNo)).toEqual([THU, WED]);
  });

  it("move a step to an alternate machine and a place in the day", async () => {
    const first = await planned({ plannedOn: WED });
    const alternate = await machine();
    const unrelated = await machine();
    await pool.query(
      "INSERT INTO machine_alternates (machine_code, alternate_code, position) VALUES ($1, $2, 1)",
      [first.code, alternate],
    );
    const there = await job({
      customerCode: first.customerCode,
      dueOn: FRI,
      steps: [{ machine: alternate, plannedOn: THU }],
    });
    const moved = await toolJson(planner, "moveOperation", {
      operationId: first.steps[0],
      machineCode: alternate,
      plannedOn: THU,
      position: 0,
    });
    expect(moved).toEqual([expect.objectContaining({ machineCode: alternate, plannedOn: THU })]);
    const order = await toolJson(planner, "machineSchedule", {
      machineCode: alternate,
      from: THU,
      to: THU,
    });
    expect(woNos(order.operations)).toEqual([first.woNo, there.woNo]);

    const refused = await callTool(planner, "moveOperation", {
      operationId: there.steps[0],
      machineCode: unrelated,
      plannedOn: THU,
    });
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain("ValidationFailed");
  });

  it("take a step off the plan and put it back on its suggested day", async () => {
    const made = await planned({ plannedOn: TUE }, { plannedOn: THU, locked: true });
    await toolJson(planner, "unplanOperation", { operationId: made.steps[0] });
    expect(await readDays(made.woNo)).toEqual([null, THU]);

    const drawer = await wholeList("unplannedOperations");
    const ids = drawer.map((o: { operationId: number }) => o.operationId);
    expect(ids).toContain(made.steps[0]);
    expect(ids).not.toContain(made.steps[1]);

    // The working day before the step after it.
    const suggestions = await toolJson(planner, "planSuggestions", { woNo: made.woNo });
    expect(suggestions).toEqual([
      expect.objectContaining({
        operationId: made.steps[0],
        suggestedOn: WED,
        late: false,
        finishesAfterDue: false,
      }),
    ]);
    expect(await readDays(made.woNo)).toEqual([null, THU]);
    // Steps already planned are skipped.
    const accepted = await toolJson(planner, "acceptPlanSuggestions", {
      operationIds: made.steps,
    });
    expect(accepted).toHaveLength(1);
    expect(await readDays(made.woNo)).toEqual([WED, THU]);
  });

  it("re-plan a job from a day, around its locked step", async () => {
    const made = await planned({ plannedOn: FRI }, { plannedOn: WED, locked: true }, {});
    const steps = await toolJson(planner, "replanWorksOrder", { woNo: made.woNo, startOn: TUE });
    expect(days(steps)).toEqual([TUE, WED, THU]);
  });

  it("move only the late steps agreed", async () => {
    const agreed = await planned({ plannedOn: "1999-01-05", locked: true }, { plannedOn: WED });
    const left = await planned({ plannedOn: "1999-01-05" });
    const moved = await toolJson(planner, "rescheduleArrears", {
      to: THU,
      operationIds: [agreed.steps[0]],
    });
    expect(woNos(moved)).toEqual([agreed.woNo]);
    expect(await readDays(agreed.woNo)).toEqual([THU, FRI]);
    expect(await readDays(left.woNo)).toEqual(["1999-01-05"]);
  });

  it("change a job's quantity, due date and notes, and nothing around it", async () => {
    const made = await planned({ plannedOn: TUE });
    const changed = await toolJson(planner, "updateWorksOrder", {
      woNo: made.woNo,
      quantity: 1500,
      dueOn: NEXT_TUE,
      jobNotes: "ZZ split over two pallets",
    });
    expect(changed).toMatchObject({
      quantity: 1500,
      dueOn: NEXT_TUE,
      jobNotes: "ZZ split over two pallets",
      specialRequirements: "",
      operations: [{ plannedQty: 1500, plannedOn: TUE }],
    });
    await pool.query("UPDATE works_orders SET status = 'complete' WHERE wo_no = $1", [made.woNo]);
    const closed = await callTool(planner, "updateWorksOrder", { woNo: made.woNo, quantity: 10 });
    expect(closed.isError).toBe(true);
    expect(closed.text).toMatch(/InvalidState: .*complete/);
  });

  it("are refused for staff who may only look", async () => {
    const made = await planned({ plannedOn: TUE }, {});
    const [operationId] = made.steps;
    const calls: ReadonlyArray<readonly [string, object]> = [
      ["planOperation", { operationId, plannedOn: FRI }],
      ["moveOperation", { operationId, plannedOn: FRI }],
      ["unplanOperation", { operationId }],
      ["replanWorksOrder", { woNo: made.woNo, startOn: FRI }],
      ["rescheduleArrears", { before: FRI, to: FRI, operationIds: [operationId] }],
      ["acceptPlanSuggestions", { operationIds: [made.steps[1]] }],
      ["updateWorksOrder", { woNo: made.woNo, quantity: 5 }],
    ];
    for (const [name, args] of calls) {
      const answer = await callTool(floor, name, args);
      expect(answer.isError, name).toBe(true);
      expect(answer.text, name).toContain('"production.edit"');
    }
    expect(await toolJson(planner, "getWorksOrder", { woNo: made.woNo })).toMatchObject({
      quantity: 1000,
      operations: [{ plannedOn: TUE }, { plannedOn: null }],
    });
  });
});
