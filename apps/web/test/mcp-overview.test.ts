import { businessDate, type Role } from "@rl-one/domain";
import { describe, expect, it } from "vitest";
import { addDays } from "../src/lib/format.ts";
import { callRpc, callTool, handlerAs, pool, staff, toolJson, zz } from "./support/mcp.ts";

// The overview tools over the real handlers. What belongs in each section of the brief is
// tested in apps/server/test/brief.test.ts; here, that Claude gets it without saying the day.

const today = businessDate();
const as = (...roles: ReadonlyArray<Role>) => handlerAs(() => staff(roles));

const newCustomer = async () => {
  const code = zz();
  await pool.query("INSERT INTO customers (code, name) VALUES ($1, 'ZZ Brief Customer')", [code]);
  return code;
};

/** One task in each of the signed-in person's lists, and one that is in none. */
const tasks = async (customerCode: string) => {
  const { rows: types } = await pool.query<{ code: string }>(
    "SELECT code FROM reference_codes WHERE kind = 'crm_task_type' AND active LIMIT 1",
  );
  const add = (dueOn: string, fields: object = {}) =>
    callRpc(["sales"], "createCrmTask", {
      customerCode,
      taskTypeCode: types[0]!.code,
      dueOn,
      ...fields,
    });
  const overdue = await add(addDays(today, -4000), { notes: "ZZ call back" });
  const later = await add(addDays(today, 1));
  const done = await add(today);
  await callRpc(["sales"], "completeCrmTask", { id: done.id, completionNote: "ZZ spoke" });
  return { overdue, later, done };
};

describe("the brief", () => {
  it("runs for today, with the signed-in person's own tasks", async () => {
    const customer = await newCustomer();
    const { overdue } = await tasks(customer);
    const brief = await toolJson(as("admin"), "operationsBrief", { limit: 50 });
    expect(brief.asOf).toBe(today);
    expect(brief.tasks.overdue.rows).toContainEqual(
      expect.objectContaining({
        id: overdue.id,
        customerCode: customer,
        customerName: "ZZ Brief Customer",
        notes: "ZZ call back",
      }),
    );
    for (const section of Object.values(brief)) expect(section).not.toBeNull();
  });

  it("holds 15 rows a list unless asked for more, and still counts them all", async () => {
    const customer = await newCustomer();
    for (let i = 0; i < 16; i++) await tasks(customer);
    const { overdue } = (await toolJson(as("admin"), "operationsBrief")).tasks;
    expect(overdue.rows).toHaveLength(15);
    expect(overdue.count).toBeGreaterThanOrEqual(16);
  });
});

describe("the other overview tools", () => {
  it("count what waits on the person signed in", async () => {
    await tasks(await newCustomer());
    const sales = await toolJson(as("sales"), "workQueues");
    expect(sales.myCrmTasksDue).toBeGreaterThanOrEqual(1);
  });

  it("give the dashboard, morning and order book figures for today", async () => {
    const dashboard = await toolJson(as("admin"), "dashboardSummary");
    expect(dashboard.ordersTaken.today.from).toBe(today);
    expect(dashboard.jobs.load[0].day).toBe(today);
    const morning = await toolJson(as("admin"), "morningNumbers");
    expect(morning.onTime.month.from).toBe(`${today.slice(0, 7)}-01`);
    const book = await toolJson(as("admin"), "orderBookSummary");
    expect(book.months).toHaveLength(6);
    expect(book.months.at(-1).month).toBe(today.slice(0, 7));
  });
});

describe("a record's history and comments", () => {
  it("read as the person signed in, and only for records they may open", async () => {
    const code = await newCustomer();
    await callRpc(["sales"], "updateCustomer", { code, phone: "604-555-0199" });
    await callRpc(["sales"], "addComment", {
      kind: "customer",
      key: code,
      body: "ZZ likes a call first",
      mentions: [],
    });
    const history = await toolJson(as("sales"), "listRecordHistory", {
      kind: "customer",
      key: code,
    });
    const [comment, change] = history.entries;
    expect(comment.fields).toContainEqual(
      expect.objectContaining({ field: "body", after: "ZZ likes a call first" }),
    );
    expect(change.fields).toContainEqual(
      expect.objectContaining({ field: "phone", after: "604-555-0199" }),
    );
    const comments = await toolJson(as("sales"), "listComments", { kind: "customer", key: code });
    expect(comments).toEqual([expect.objectContaining({ body: "ZZ likes a call first" })]);

    for (const tool of ["listRecordHistory", "listComments"]) {
      const refused = await callTool(as("shopfloor"), tool, { kind: "customer", key: code });
      expect(refused).toEqual({ isError: true, text: expect.stringContaining("sales.view") });
    }
  });
});
