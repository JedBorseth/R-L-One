import { afterAll, describe, expect, it } from "vitest";
import { inputSchema, isRpcTool, toolPayload } from "../src/server/mcp/tool.ts";
import { PRODUCTION_TOOLS } from "../src/server/mcp/tools/production.ts";
import {
  as,
  callRpc,
  callTool,
  day,
  insert,
  listed,
  newCustomer,
  newGrade,
  newItem,
  newMachine,
  newSupplier,
  nextNo,
  pool,
  refused,
  today,
  toolJson,
  zz,
} from "./support/mcp.ts";

const yesterday = day(-1);

/** A working week far ahead (the company works Tuesday to Friday), away from other tests. */
const [TUE, WED, THU, FRI] = ["2040-03-06", "2040-03-07", "2040-03-08", "2040-03-09"] as const;
const NEXT_TUE = "2040-03-13";

const planner = as("production");
const floor = as("shopfloor");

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
  const code = await newCustomer();
  customers.push(code);
  return code;
};
const machine = async () => {
  const code = await newMachine();
  machines.push(code);
  return code;
};

interface Step {
  readonly machine: string;
  readonly plannedOn?: string;
  readonly locked?: boolean;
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
  let board: { partId: number; supplierCode: string } | undefined;
  let supplierMaterialId: number | null = null;
  if (options.board) {
    const supplierCode = await newSupplier();
    const { grade, materialId } = await newGrade();
    supplierMaterialId = await insert("supplier_materials", {
      material_id: materialId,
      supplier_code: supplierCode,
    });
    const partId = await insert("parts", {
      part_no: `${grade}-0768x1280`,
      kind: "board",
      description: "ZZ MCP sheet",
      material_id: materialId,
      deckle_16ths: 768,
      chop_16ths: 1280,
    });
    board = { partId, supplierCode };
  }
  const { partId } = await newItem(options.customerCode, {
    supplier_material_id: supplierMaterialId,
  });
  const woNo = await nextNo("job");
  await insert(
    "works_orders",
    {
      wo_no: woNo,
      part_id: partId,
      quantity: 1000,
      due_on: options.dueOn,
      status: options.status ?? "open",
      job_sheet_printed_at: options.sheetPrinted ? new Date() : null,
    },
    "wo_no",
  );
  const steps: Array<number> = [];
  for (const [i, step] of (options.steps ?? []).entries()) {
    steps.push(
      await insert("job_operations", {
        wo_no: woNo,
        seq: 10 * (i + 1),
        machine_code: step.machine,
        setup_minutes: 30,
        run_speed: 1000,
        operators: 2,
        planned_qty: 1000,
        planned_on: step.plannedOn ?? null,
        date_locked: step.locked ?? false,
      }),
    );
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

const toolNamed = (name: string) =>
  PRODUCTION_TOOLS.filter(isRpcTool).find((t) => t.name === name)!;

/**
 * The answer of a tool that takes no filter to narrow it to this test's rows. Other tests' rows
 * can push it past the size a tool returns; its RPC then answers with the same payload.
 */
// biome-ignore lint/suspicious/noExplicitAny: a tool's JSON, whose shape each test checks.
const wholeList = async (name: string): Promise<any> => {
  const answer = await callTool(planner, name, {});
  if (!answer.isError) return JSON.parse(answer.text);
  expect(answer.text).toContain("too large");
  const tool = toolNamed(name);
  return callRpc(["production"], tool.rpc, toolPayload(tool, {}, { email: "", today }));
};

const woNos = (rows: ReadonlyArray<{ woNo: number }>) => rows.map((r) => r.woNo);
/** Each of a job's steps' planned days, in route order. */
const days = (steps: ReadonlyArray<{ plannedOn: string | null }>) => steps.map((s) => s.plannedOn);

describe("the production tools' defaults", () => {
  const defaultsOf = (name: string) => toolPayload(toolNamed(name), {}, { email: "", today: WED });

  it("fill in the plant's day, so the dates can be left out", () => {
    expect(defaultsOf("productionPlan")).toEqual({ dueTo: "2040-03-21", limit: 50 });
    expect(defaultsOf("weekCrew")).toEqual({ weekOf: "2040-03-05" });
    expect(defaultsOf("productionReport")).toEqual({ from: WED, to: WED });
    expect(defaultsOf("productionOee")).toEqual({ from: "2040-03-01", to: WED });
    expect(defaultsOf("rescheduleArrears")).toEqual({ before: WED });
    // Where the arrears go is the person's to say.
    expect(inputSchema(toolNamed("rescheduleArrears")).required).toEqual(["to"]);
  });
});

describe("finding jobs", () => {
  it("lists overdue jobs, and job sheets still to print", async () => {
    const customerCode = await customer();
    const late = await job({ customerCode, dueOn: yesterday, sheetPrinted: true });
    const dueToday = await job({ customerCode, dueOn: today });
    const lateDone = await job({ customerCode, dueOn: yesterday, status: "complete" });

    const jobs = (args: object) =>
      listed(planner, "listWorksOrders", { customerCode, ...args }, "woNo");
    expect(await jobs({ outstandingOnly: true, dueTo: yesterday })).toEqual([late.woNo]);
    expect(await jobs({ outstandingOnly: true, jobSheetPrinted: false })).toEqual([dueToday.woNo]);
    expect(await jobs({})).toEqual([late.woNo, lateDone.woNo, dueToday.woNo]);
  });
});

describe("board shortages", () => {
  it("lists jobs whose board is not here, ordered or not", async () => {
    const customerCode = await customer();
    const dueOn = day(7);
    const toOrder = await job({ customerCode, dueOn, board: true });
    const ordered = await job({ customerCode, dueOn, board: true });
    await boardPo(ordered, day(3));
    const held = await job({ customerCode, dueOn, board: true });
    await insert("pallets", {
      part_id: held.board!.partId,
      quantity: 1000,
      works_order_no: held.woNo,
    });
    const noBoard = await job({ customerCode, dueOn });
    await job({ customerCode, dueOn: day(15), board: true });

    const short = await toolJson(planner, "productionPlan", { customerCode, board: "short" });
    expect(short).toEqual([
      expect.objectContaining({
        woNo: toOrder.woNo,
        board: expect.objectContaining({ state: "to_order", inStock: false, dueOn: null }),
      }),
      expect.objectContaining({
        woNo: ordered.woNo,
        board: expect.objectContaining({ state: "ordered", dueOn: day(3) }),
      }),
    ]);
    const canRun = { customerCode, board: "in_stock" };
    expect(await listed(planner, "productionPlan", canRun, "woNo")).toEqual([
      held.woNo,
      noBoard.woNo,
    ]);
  });
});

describe("the plan", () => {
  it("shows days over capacity and steps planned after the due date", async () => {
    const customerCode = await customer();
    const code = await machine();
    const steps = (plannedOn: string) => [{ machine: code, plannedOn }];
    // Each step is half an hour's setup and an hour's run for two: 2.5 crew-hours.
    const jobs = [];
    for (let i = 0; i < 4; i++) {
      jobs.push(await job({ customerCode, dueOn: THU, steps: steps(THU) }));
    }
    const late = await job({ customerCode, dueOn: THU, steps: steps(FRI) });

    const week = { machineCode: code, from: TUE, to: FRI };
    const plan = await toolJson(planner, "machineSchedule", week);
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
  });

  it("gives the next days, a machine's work and its arrears without being told the date", async () => {
    const customerCode = await customer();
    const code = await machine();
    const steps = (plannedOn: string) => [{ machine: code, plannedOn }];
    const dueOn = day(30);
    const behind = await job({ customerCode, dueOn, steps: steps("1999-01-05") });
    const now = await job({ customerCode, dueOn, steps: steps(today), sheetPrinted: true });
    const soon = await job({ customerCode, dueOn, steps: steps(day(2)) });
    await job({ customerCode, dueOn, steps: steps(day(5)) });

    const schedule = await toolJson(planner, "machineSchedule", { machineCode: code });
    expect(schedule).toMatchObject({ from: today, to: day(2) });
    expect(woNos(schedule.operations)).toEqual([now.woNo, soon.woNo]);

    const work = await toolJson(floor, "machineJobs", { machineCode: code });
    expect(work).toEqual([
      expect.objectContaining({ woNo: behind.woNo, loadedQty: 0, bookable: false }),
      expect.objectContaining({ woNo: now.woNo, loadedQty: 1000, bookable: true }),
    ]);
    const arrears = woNos(await wholeList("planArrears"));
    expect(arrears).toContain(behind.woNo);
    expect(arrears).not.toContain(now.woNo);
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
      bookedAt: new Date(`${day(-10)}T20:00:00Z`),
    });

    const mine = { machineCode: code };
    expect(await toolJson(planner, "productionReport", mine)).toEqual([
      expect.objectContaining({
        day: today,
        woNo: made.woNo,
        operatorName: "ZZ Operator",
        goodQty: 900,
        runHours: 1,
      }),
    ]);

    expect(await toolJson(planner, "productionDowntime", mine)).toEqual([
      expect.objectContaining({
        reasonCode: "MACHINE",
        downHours: 0.5,
        stops: 1,
        downCost: null,
      }),
    ]);

    expect(await toolJson(planner, "productionWaste", mine)).toMatchObject({
      lines: [{ reasonCode: "SETUP", scrapQty: 100, woNo: made.woNo }],
      machines: [{ machineCode: code, goodQty: 900, scrapQty: 100 }],
    });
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

  it("move only the late steps agreed", async () => {
    const agreed = await planned({ plannedOn: "1999-01-05", locked: true }, { plannedOn: WED });
    const left = await planned({ plannedOn: "1999-01-05" });
    const moved = await toolJson(planner, "rescheduleArrears", {
      to: THU,
      operationIds: [agreed.steps[0]],
    });
    expect(woNos(moved.moved)).toEqual([agreed.woNo]);
    expect(await readDays(agreed.woNo)).toEqual([THU, FRI]);
    expect(await readDays(left.woNo)).toEqual(["1999-01-05"]);
  });

  it("change a job's quantity, due date and notes, and nothing around it", async () => {
    const made = await planned({ plannedOn: TUE });
    const change = { quantity: 1500, dueOn: NEXT_TUE, jobNotes: "ZZ split over two pallets" };
    const changed = await toolJson(planner, "updateWorksOrder", { woNo: made.woNo, ...change });
    expect(changed).toMatchObject({
      ...change,
      specialRequirements: "",
      operations: [{ plannedQty: 1500, plannedOn: TUE }],
    });
    await pool.query("UPDATE works_orders SET status = 'complete' WHERE wo_no = $1", [made.woNo]);
    const late = { woNo: made.woNo, quantity: 10 };
    await refused(planner, "updateWorksOrder", late, /InvalidState: .*complete/);
  });

  it("are refused for staff who may only look", async () => {
    const made = await planned({ plannedOn: TUE }, {});
    const [operationId] = made.steps;
    const calls: ReadonlyArray<readonly [string, object]> = [
      ["replanWorksOrder", { woNo: made.woNo, startOn: FRI }],
      ["rescheduleArrears", { before: FRI, to: FRI, operationIds: [operationId] }],
      ["acceptPlanSuggestions", { operationIds: [made.steps[1]] }],
    ];
    for (const [name, args] of calls) await refused(floor, name, args, '"production.edit"');
    expect(await toolJson(planner, "getWorksOrder", { woNo: made.woNo })).toMatchObject({
      quantity: 1000,
      operations: [{ plannedOn: TUE }, { plannedOn: null }],
    });
  });
});
