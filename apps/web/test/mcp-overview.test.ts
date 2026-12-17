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
    const { overdue, later, done } = await tasks(customer);
    const brief = await toolJson(as("admin"), "operationsBrief", { limit: 50 });
    expect(brief.asOf).toBe(today);
    expect(brief.nextWorkingDay > today).toBe(true);
    expect(brief.tasks.overdue.rows).toContainEqual(
      expect.objectContaining({
        id: overdue.id,
        customerCode: customer,
        customerName: "ZZ Brief Customer",
        notes: "ZZ call back",
      }),
    );
    expect(brief.tasks.recentlyCompleted.rows).toContainEqual(
      expect.objectContaining({ id: done.id, completionNote: "ZZ spoke" }),
    );
    const listed = [brief.tasks.overdue, brief.tasks.dueToday, brief.tasks.recentlyCompleted];
    expect(listed.flatMap((l) => l.rows.map((r: { id: number }) => r.id))).not.toContain(later.id);
    for (const section of Object.values(brief)) expect(section).not.toBeNull();
  });

  it("holds 15 rows a list unless asked for more, and still counts them all", async () => {
    const customer = await newCustomer();
    for (let i = 0; i < 16; i++) await tasks(customer);
    const { overdue } = (await toolJson(as("admin"), "operationsBrief")).tasks;
    expect(overdue.rows).toHaveLength(15);
    expect(overdue.count).toBeGreaterThanOrEqual(16);
  });

  it("leaves out what the person's role can't see, and refuses someone with no role", async () => {
    const floor = await toolJson(as("shopfloor"), "operationsBrief");
    expect(floor).toMatchObject({ tasks: null, overduePurchaseOrders: null });
    expect(floor.overdueJobs).not.toBeNull();
    const pending = await callTool(as(), "operationsBrief", {});
    expect(pending.isError).toBe(true);
    expect(pending.text).toContain("Forbidden");
  });
});

describe("the other overview tools", () => {
  it("count what waits on the person signed in", async () => {
    await tasks(await newCustomer());
    const sales = await toolJson(as("sales"), "workQueues");
    expect(sales.myCrmTasksDue).toBeGreaterThanOrEqual(1);
    expect(sales.invoicesToIssue).toBeNull();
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

  it("find a record whatever kind it is, less the kinds the person may not open", async () => {
    const code = await newCustomer();
    const found = await toolJson(as("sales"), "globalSearch", { query: code });
    expect(found.hits).toContainEqual(expect.objectContaining({ kind: "customer", key: code }));
    const driver = await toolJson(as("driver"), "globalSearch", { query: code });
    expect(driver.hits).toEqual([]);
  });

  it("give a colleague's email", async () => {
    const staffList = await toolJson(as("sales"), "listStaffDirectory");
    expect(staffList).toContainEqual(
      expect.objectContaining({ name: "ZZ MCP", email: "zz-mcp@rlpackaging.ca" }),
    );
  });
});
