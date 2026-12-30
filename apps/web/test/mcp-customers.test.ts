import { randomBytes } from "node:crypto";
import { businessDate } from "@rl-one/domain";
import { beforeAll, describe, expect, it } from "vitest";
import { callRpc, callTool, handlerAs, pool, staff, toolJson, zz } from "./support/mcp.ts";

const ME = "zz-mcp@rlpackaging.ca";
const COLLEAGUE = "zz-mcp-colleague@rlpackaging.ca";
const sales = handlerAs(() => staff(["sales"]));
// Read-only staff see customers but may not change them.
const viewer = handlerAs(() => staff(["readonly"]));

const today = businessDate();
const addDays = (date: string, days: number) =>
  new Date(Date.parse(date) + days * 86_400_000).toISOString().slice(0, 10);
const yesterday = addDays(today, -1);
const tomorrow = addDays(today, 1);

const taskType = zz();
const outcome = zz();

beforeAll(async () => {
  for (const [kind, code] of [
    ["crm_task_type", taskType],
    ["outcome", outcome],
  ]) {
    await callRpc(["admin"], "upsertReferenceCode", { kind, code, description: "ZZ MCP" });
  }
});

const customer = async () => {
  const code = zz();
  await pool.query("INSERT INTO customers (code, name) VALUES ($1, 'ZZ MCP Customer')", [code]);
  return code;
};

const task = (customerCode: string, fields: object = {}) =>
  callRpc(["sales"], "createCrmTask", {
    customerCode,
    taskTypeCode: taskType,
    dueOn: today,
    ...fields,
  });

const ids = (rows: ReadonlyArray<{ id: number }>) => rows.map((row) => row.id);

const refusedEdit = async (name: string, args: object) => {
  const answer = await callTool(viewer, name, args);
  expect(answer.isError, name).toBe(true);
  expect(answer.text).toContain('"sales.edit"');
};

describe("the CRM task tools", () => {
  it("list the signed-in person's open tasks, most overdue first", async () => {
    const customerCode = await customer();
    const later = await task(customerCode, { dueOn: tomorrow });
    const due = await task(customerCode);
    const overdue = await task(customerCode, { dueOn: yesterday });
    const theirs = await task(customerCode, { assignedTo: COLLEAGUE });
    const done = await task(customerCode);
    await callRpc(["sales"], "completeCrmTask", { id: done.id });

    const mine = await toolJson(sales, "listMyCrmTasks", { customerCode });
    expect(ids(mine)).toEqual([overdue.id, due.id, later.id]);
    // What the description says finds the overdue ones, and those due by today.
    expect(
      ids(await toolJson(sales, "listMyCrmTasks", { customerCode, dueOnOrBefore: yesterday })),
    ).toEqual([overdue.id]);
    expect(
      ids(await toolJson(sales, "listMyCrmTasks", { customerCode, dueOnOrBefore: today })),
    ).toEqual([overdue.id, due.id]);
    expect(
      ids(await toolJson(sales, "listMyCrmTasks", { customerCode, status: "completed" })),
    ).toEqual([done.id]);

    // Everyone's.
    expect(ids(await toolJson(sales, "listCrmTasks", { customerCode })).sort()).toEqual(
      [later.id, due.id, overdue.id, theirs.id].sort(),
    );
  });

  it("find my tasks however my email is written, and never someone else's", async () => {
    const customerCode = await customer();
    const mine = await task(customerCode);
    await task(customerCode, { assignedTo: COLLEAGUE });
    const auth = staff(["sales"]);
    if (!auth.ok) throw new Error("unreachable");
    const capitals = handlerAs(() => ({
      ...auth,
      user: { ...auth.user, email: "ZZ-MCP@RLPackaging.ca" },
    }));
    expect(ids(await toolJson(capitals, "listMyCrmTasks", { customerCode }))).toEqual([mine.id]);
  });

  it("complete a task on an item, leaving the item alone unless told to change it", async () => {
    const customerCode = await customer();
    const { specNo } = await callRpc(["admin"], "createSpec", { customerCode, length16ths: 192 });
    const status = async () => (await toolJson(sales, "getSpec", { specNo })).status;
    const before = await status();

    const first = await task(customerCode, { specNo });
    await toolJson(sales, "completeCrmTask", { id: first.id });
    expect(await status()).toBe(before);

    // Live needs an approved item: refused, and the task stays open.
    const second = await task(customerCode, { specNo });
    const tooSoon = await callTool(sales, "completeCrmTask", { id: second.id, specStatus: "live" });
    expect(tooSoon.isError).toBe(true);
    expect(ids(await toolJson(sales, "listCrmTasks", { specNo }))).toEqual([second.id]);
  });

  it("refuse changes by staff who may only look", async () => {
    const customerCode = await customer();
    const { id } = await task(customerCode);
    expect(ids(await toolJson(viewer, "listCrmTasks", { customerCode }))).toEqual([id]);
    await refusedEdit("createCrmTask", { customerCode, taskTypeCode: taskType, dueOn: today });
    await refusedEdit("updateCrmTask", { id, notes: "ZZ" });
    await refusedEdit("completeCrmTask", { id });
  });
});

describe("the contact tools", () => {
  it("add and change a contact of one customer", async () => {
    const [customerCode, other] = [await customer(), await customer()];
    const created = await toolJson(sales, "createContact", {
      customerCode,
      surname: "ZZ Buyer",
      phone: "555-0100",
      email: "zz@example.com",
    });
    const elsewhere = await toolJson(sales, "createContact", {
      customerCode: other,
      surname: "ZZ Other",
    });
    const changed = await toolJson(sales, "updateContact", {
      id: created.id,
      phone: "555-0101",
      email: "",
    });
    expect(changed).toMatchObject({ surname: "ZZ Buyer", phone: "555-0101", email: "" });

    const listed = await toolJson(sales, "listContacts", { customerCode });
    expect(listed).toEqual([changed]);
    expect(ids(listed)).not.toContain(elsewhere.id);

    await refusedEdit("createContact", { customerCode, surname: "ZZ" });
    await refusedEdit("updateContact", { id: created.id, phone: "" });
  });

  it("log a contact for today, with a follow-up", async () => {
    const customerCode = await customer();
    const contact = await toolJson(sales, "createContact", { customerCode, surname: "ZZ Buyer" });
    const logged = await toolJson(sales, "logCustomerActivity", {
      customerCode,
      contactId: contact.id,
      outcomeCode: outcome,
      notes: "ZZ wants a price",
      followUp: { taskTypeCode: taskType, dueOn: tomorrow },
    });
    expect(logged).toMatchObject({
      activity: { occurredOn: today, contactName: "ZZ Buyer", loggedBy: "ZZ MCP" },
      followUp: { customerCode, assignedTo: ME, dueOn: tomorrow },
    });
    await refusedEdit("logCustomerActivity", { customerCode });
  });
});

describe("the other customer reads", () => {
  it("list customers' requests still waiting for an answer", async () => {
    const customerCode = await customer();
    const { rows: links } = await pool.query<{ id: number }>(
      `INSERT INTO status_links (token_hash, token_hint, customer_code, allow_requests)
       VALUES ($1, 'zzzz', $2, true) RETURNING id`,
      [randomBytes(32).toString("hex"), customerCode],
    );
    const request = async (status: string) =>
      (
        await pool.query<{ id: number }>(
          `INSERT INTO portal_requests (kind, customer_code, status_link_id, status, contact_name,
                                        description, quantities, decided_at)
           VALUES ('quote', $1, $2, $3, 'ZZ Buyer', 'ZZ mailer', '{500,1000}',
                   CASE WHEN $3 <> 'new' THEN now() END)
           RETURNING id`,
          [customerCode, links[0]!.id, status],
        )
      ).rows[0]!.id;
    const waiting = await request("new");
    const declined = await request("declined");

    const open = await toolJson(sales, "listCustomerRequests", { status: "new", customerCode });
    expect(open).toEqual([
      expect.objectContaining({ id: waiting, description: "ZZ mailer", quantities: [500, 1000] }),
    ]);
    const all = await toolJson(sales, "listCustomerRequests", { customerCode });
    expect(ids(all).sort()).toEqual([waiting, declined].sort());
  });

  it("list credit overrides by whether they were used", async () => {
    const customerCode = await customer();
    await pool.query("UPDATE customers SET credit_status = 'on_stop' WHERE code = $1", [
      customerCode,
    ]);
    const open = await callRpc(["accounts"], "createCreditOverride", {
      customerCode,
      kind: "order",
      reason: "ZZ cheque in the post",
    });
    const cancelled = await callRpc(["accounts"], "createCreditOverride", {
      customerCode,
      kind: "despatch",
      reason: "ZZ by mistake",
    });
    await callRpc(["accounts"], "cancelCreditOverride", { id: cancelled.id });
    expect(await toolJson(sales, "listCreditOverrides", { customerCode, status: "open" })).toEqual([
      expect.objectContaining({ id: open.id, reason: "ZZ cheque in the post" }),
    ]);
    expect(ids(await toolJson(sales, "listCreditOverrides", { customerCode })).sort()).toEqual(
      [open.id, cancelled.id].sort(),
    );
  });
});
