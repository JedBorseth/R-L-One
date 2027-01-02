import { randomBytes } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import {
  as,
  callRpc,
  day,
  handlerAs,
  insert,
  listed,
  newCustomer,
  refused,
  staff,
  today,
  toolJson,
  zz,
} from "./support/mcp.ts";

const ME = "zz-mcp@rlpackaging.ca";
const COLLEAGUE = "zz-mcp-colleague@rlpackaging.ca";
const sales = as("sales");
// Read-only staff see customers but may not change them.
const viewer = as("readonly");

const yesterday = day(-1);
const tomorrow = day(1);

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

const task = (customerCode: string, fields: object = {}) =>
  callRpc(["sales"], "createCrmTask", {
    customerCode,
    taskTypeCode: taskType,
    dueOn: today,
    ...fields,
  });

const refusedEdit = (name: string, args: object) => refused(viewer, name, args, '"sales.edit"');

describe("the CRM task tools", () => {
  it("list the signed-in person's open tasks, most overdue first", async () => {
    const customerCode = await newCustomer();
    const later = await task(customerCode, { dueOn: tomorrow });
    const due = await task(customerCode);
    const overdue = await task(customerCode, { dueOn: yesterday });
    const theirs = await task(customerCode, { assignedTo: COLLEAGUE });
    const done = await task(customerCode);
    await callRpc(["sales"], "completeCrmTask", { id: done.id });

    const mine = (args: object = {}) => listed(sales, "listMyCrmTasks", { customerCode, ...args });
    expect(await mine()).toEqual([overdue.id, due.id, later.id]);
    // What the description says finds the overdue ones, and those due by today.
    expect(await mine({ dueOnOrBefore: yesterday })).toEqual([overdue.id]);
    expect(await mine({ dueOnOrBefore: today })).toEqual([overdue.id, due.id]);
    expect(await mine({ status: "completed" })).toEqual([done.id]);

    // Everyone's.
    expect([...(await listed(sales, "listCrmTasks", { customerCode }))].sort()).toEqual(
      [later.id, due.id, overdue.id, theirs.id].sort(),
    );
  });

  it("find my tasks however my email is written, and never someone else's", async () => {
    const customerCode = await newCustomer();
    const mine = await task(customerCode);
    await task(customerCode, { assignedTo: COLLEAGUE });
    const auth = staff(["sales"]);
    if (!auth.ok) throw new Error("unreachable");
    const capitals = handlerAs(() => ({
      ...auth,
      user: { ...auth.user, email: "ZZ-MCP@RLPackaging.ca" },
    }));
    expect(await listed(capitals, "listMyCrmTasks", { customerCode })).toEqual([mine.id]);
  });

  it("complete a task on an item, leaving the item alone unless told to change it", async () => {
    const customerCode = await newCustomer();
    const { specNo } = await callRpc(["admin"], "createSpec", { customerCode, length16ths: 192 });
    const status = async () => (await toolJson(sales, "getSpec", { specNo })).status;
    const before = await status();

    const first = await task(customerCode, { specNo });
    await toolJson(sales, "completeCrmTask", { id: first.id });
    expect(await status()).toBe(before);

    // Live needs an approved item: refused, and the task stays open.
    const second = await task(customerCode, { specNo });
    await refused(sales, "completeCrmTask", { id: second.id, specStatus: "live" }, "");
    expect(await listed(sales, "listCrmTasks", { specNo })).toEqual([second.id]);
  });

  it("refuse changes by staff who may only look", async () => {
    const customerCode = await newCustomer();
    const { id } = await task(customerCode);
    expect(await listed(viewer, "listCrmTasks", { customerCode })).toEqual([id]);
    await refusedEdit("createCrmTask", { customerCode, taskTypeCode: taskType, dueOn: today });
    await refusedEdit("updateCrmTask", { id, notes: "ZZ" });
    await refusedEdit("completeCrmTask", { id });
  });
});

describe("the contact tools", () => {
  it("add and change a contact of one customer", async () => {
    const customerCode = await newCustomer();
    const created = await toolJson(sales, "createContact", {
      customerCode,
      surname: "ZZ Buyer",
      phone: "555-0100",
      email: "zz@example.com",
    });
    const changed = await toolJson(sales, "updateContact", {
      id: created.id,
      phone: "555-0101",
      email: "",
    });
    expect(changed).toMatchObject({ surname: "ZZ Buyer", phone: "555-0101", email: "" });

    const listed = await toolJson(sales, "listContacts", { customerCode });
    expect(listed).toEqual([changed]);

    await refusedEdit("createContact", { customerCode, surname: "ZZ" });
    await refusedEdit("updateContact", { id: created.id, phone: "" });
  });

  it("log a contact for today, with a follow-up", async () => {
    const customerCode = await newCustomer();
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
    const customerCode = await newCustomer();
    const link = await insert("status_links", {
      token_hash: randomBytes(32).toString("hex"),
      token_hint: "zzzz",
      customer_code: customerCode,
      allow_requests: true,
    });
    const request = (status: string) =>
      insert("portal_requests", {
        kind: "quote",
        customer_code: customerCode,
        status_link_id: link,
        status,
        contact_name: "ZZ Buyer",
        description: "ZZ mailer",
        quantities: [500, 1000],
        decided_at: status === "new" ? null : new Date(),
      });
    const waiting = await request("new");
    const declined = await request("declined");

    const open = await toolJson(sales, "listCustomerRequests", { status: "new", customerCode });
    expect(open).toEqual([
      expect.objectContaining({ id: waiting, description: "ZZ mailer", quantities: [500, 1000] }),
    ]);
    const all = await listed(sales, "listCustomerRequests", { customerCode });
    expect([...all].sort()).toEqual([waiting, declined].sort());
  });

  it("list credit overrides by whether they were used", async () => {
    const customerCode = await newCustomer({ credit_status: "on_stop" });
    const override = (kind: string, reason: string) =>
      callRpc(["accounts"], "createCreditOverride", { customerCode, kind, reason });
    const open = await override("order", "ZZ cheque in the post");
    const cancelled = await override("despatch", "ZZ by mistake");
    await callRpc(["accounts"], "cancelCreditOverride", { id: cancelled.id });
    expect(await toolJson(sales, "listCreditOverrides", { customerCode, status: "open" })).toEqual([
      expect.objectContaining({ id: open.id, reason: "ZZ cheque in the post" }),
    ]);
    const all = await listed(sales, "listCreditOverrides", { customerCode });
    expect([...all].sort()).toEqual([open.id, cancelled.id].sort());
  });
});
