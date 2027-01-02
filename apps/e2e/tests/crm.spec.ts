import type { Locator, Page } from "@playwright/test";
import { TEST_EMAIL } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { expect, type Rpc, test } from "./fixtures.ts";
import { newCustomer, testCode } from "./quotes-helpers.ts";
import { addCode, closeWith } from "./records.ts";
import { fillIn, openDialog, openPage, pickAction, press, rowWith, says } from "./screen.ts";

/** A made-up CRM task type; returns its code and the label the type pickers show. */
async function newTaskType(rpc: Rpc) {
  const code = testCode();
  const description = `ZZ Call ${code}`;
  await addCode(rpc, "crm_task_type", code, description);
  return { code, option: `${description} (${code})` };
}

/** Open a task row's actions menu and pick "Edit", "Complete" or "Delete". */
async function taskAction(page: Page, row: Locator, action: "Edit" | "Complete" | "Delete") {
  await pickAction(row, "Task actions", action);
}

/** Pick `option` in the shadcn select labelled `label` inside `scope`. */
async function choose(page: Page, scope: Locator, label: string, option: string) {
  await scope.getByLabel(label, { exact: true }).click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

test("opens on your own tasks, with everyone's one click away", async ({ page, rpc }) => {
  const type = await newTaskType(rpc);
  const customer = await newCustomer(rpc);
  const task = (assignedTo: string | null, notes: string) =>
    rpc.createCrmTask({
      customerCode: customer.code,
      taskTypeCode: type.code,
      // Long overdue: the most urgent are listed first, whatever else is open.
      dueOn: "2020-01-02",
      assignedTo,
      notes,
    });
  const mine = `ZZ mine to chase ${customer.code}`;
  const nobodys = `ZZ nobody's to chase ${customer.code}`;
  await task(TEST_EMAIL, mine);
  await task(null, nobodys);

  await page.goto("/crm");
  const whose = page.getByRole("radiogroup", { name: "Whose tasks" });
  await expect(rowWith(page, mine)).toBeVisible();
  await expect(whose.getByRole("radio", { name: "Mine" })).toBeChecked();
  await expect(page.getByRole("combobox", { name: "Assigned to" })).toHaveValue(TEST_EMAIL);
  await expect(rowWith(page, nobodys)).toHaveCount(0);

  await whose.getByRole("radio", { name: "Everyone" }).click();
  await expect(rowWith(page, nobodys)).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Assigned to" })).toHaveValue("");
});

test("adds, edits and completes a task on the CRM screen", async ({ page, rpc }) => {
  const type = await newTaskType(rpc);
  const customer = await newCustomer(rpc);
  const notes = `ZZ ask about spring volumes ${customer.code}`;

  // Only this user's tasks, so the new one is on screen whatever else is open.
  await page.goto(`/crm?assignedTo=${encodeURIComponent(TEST_EMAIL)}`);
  await expect(
    page.getByRole("table").or(page.getByText("No CRM tasks match.")).first(),
  ).toBeVisible();

  const dialog = await openDialog(page, "New task", "New task");
  await dialog.getByLabel("Customer", { exact: true }).click();
  await page.getByPlaceholder("Search customer name or code…").fill(customer.code);
  await page.getByRole("option", { name: new RegExp(customer.code) }).click();
  await expect(dialog.getByLabel("Customer", { exact: true })).toContainText(customer.code);
  await choose(page, dialog, "Type", type.option);
  await expect(dialog.getByLabel("Assigned to")).toHaveValue(TEST_EMAIL);
  await dialog.getByLabel("Notes").fill(notes);
  await closeWith(dialog, "Add task");

  const row = rowWith(page, notes);
  await says(row, customer.code, type.code);

  // Edit: move the due date and reword the notes.
  const due = businessDaysFromToday(10);
  await taskAction(page, row, "Edit");
  const edit = page.getByRole("dialog", { name: "Edit task" });
  await fillIn(edit, { Due: due, Notes: `${notes} (revised)` });
  await closeWith(edit, "Save task");
  const revised = rowWith(page, `${notes} (revised)`);
  await expect(revised).toBeVisible();

  // Complete it and raise the next task in one go.
  await taskAction(page, revised, "Complete");
  const complete = page.getByRole("dialog", { name: "Complete task" });
  await complete.getByLabel("Outcome").fill("ZZ booked a visit");
  await complete.getByLabel("Raise a follow-up task").check();
  await complete.getByLabel("Follow-up notes").fill(`ZZ visit ${customer.code}`);
  await closeWith(complete, "Complete task");

  // The open list drops the completed task and shows its follow-up.
  await expect(revised).toHaveCount(0);
  const followUp = rowWith(page, `ZZ visit ${customer.code}`);
  await expect(followUp).toContainText(type.code);

  // A task raised by mistake is deleted outright.
  await rpc.createCrmTask({
    customerCode: customer.code,
    taskTypeCode: type.code,
    dueOn: businessDaysFromToday(3),
    assignedTo: TEST_EMAIL,
    notes: `ZZ wrong account ${customer.code}`,
  });
  const mistake = rowWith(page, `ZZ wrong account ${customer.code}`);
  await taskAction(page, mistake, "Delete");
  await press(page.getByRole("alertdialog", { name: "Delete this task?" }), "Delete task");
  await expect(page.getByText("Task deleted")).toBeVisible();
  await expect(mistake).toHaveCount(0);

  await page.goto(`/crm?status=completed&assignedTo=${encodeURIComponent(TEST_EMAIL)}`);
  const done = rowWith(page, `${notes} (revised)`);
  await expect(done).toContainText("completed", { ignoreCase: true });
  await expect(done.getByRole("button", { name: "Task actions" })).toHaveCount(0);
});

test("manages tasks and logs activity on the customer record", async ({ page, rpc }) => {
  const type = await newTaskType(rpc);
  const customer = await newCustomer(rpc);
  const outcome = testCode();
  await addCode(rpc, "outcome", outcome, `ZZ Interested ${outcome}`);
  await rpc.createContact({ customerCode: customer.code, forename: "Zed", surname: "Zzbuyer" });

  await openPage(page, `/customers/${customer.code}`, customer.name);

  // CRM tasks: add one with the account filled in, complete it.
  await page.getByRole("tab", { name: /CRM tasks/ }).click();
  const tasks = page.getByRole("tabpanel");
  await expect(tasks.getByText("No CRM tasks")).toBeVisible();
  const dialog = await openDialog(tasks, "New task", "New task");
  await expect(dialog).toContainText(customer.name);
  await expect(dialog.getByLabel("Customer", { exact: true })).toHaveCount(0);
  await choose(page, dialog, "Type", type.option);
  await dialog.getByLabel("Notes").fill("ZZ send board samples");
  await closeWith(dialog, "Add task");

  const row = rowWith(tasks, "ZZ send board samples");
  await expect(row).toContainText("Open");
  await taskAction(page, row, "Complete");
  const complete = page.getByRole("dialog", { name: "Complete task" });
  await complete.getByLabel("Outcome").fill("ZZ samples posted");
  await closeWith(complete, "Complete task");
  const done = rowWith(tasks, "ZZ samples posted");
  await expect(done).toContainText("Done");
  await expect(done.getByRole("button", { name: "Task actions" })).toHaveCount(0);

  // Contact log: log a call with the buyer and raise a follow-up from it.
  await page.getByRole("tab", { name: /Contact log/ }).click();
  const log = page.getByRole("tabpanel");
  await expect(log.getByText("No contacts logged")).toBeVisible();
  const activity = await openDialog(log, "Log activity", "Log activity");
  await choose(page, activity, "Outcome", `ZZ Interested ${outcome} (${outcome})`);
  await choose(page, activity, "Spoke to", "Zed Zzbuyer");
  await activity.getByLabel("Notes", { exact: true }).fill("ZZ called about spring volumes");
  await activity.getByLabel("Raise a follow-up task").check();
  await choose(page, activity, "Follow-up type", type.option);
  await closeWith(activity, "Log activity");

  const entry = rowWith(log, "ZZ called about spring volumes");
  await says(entry, "Zed Zzbuyer", `ZZ Interested ${outcome}`);

  await page.getByRole("tab", { name: /CRM tasks/ }).click();
  // In words, with what was said on the call: nobody has to look it up.
  const task = rowWith(page.getByRole("tabpanel"), "ZZ called about spring volumes");
  await says(task, "Open", `ZZ Call ${type.code}`);
});

test("My CRM lists my unapproved items, and completing a task can set its item dead", async ({
  page,
  rpc,
}) => {
  const type = await newTaskType(rpc);
  const customer = await newCustomer(rpc);
  const lostCode = testCode();
  await addCode(rpc, "lost_reason", lostCode, `ZZ Lost ${lostCode}`);
  const spec = await rpc.createSpec({
    customerCode: customer.code,
    description: `ZZ CRM carton ${customer.code}`,
    length16ths: 192,
    width16ths: 160,
    depth16ths: 128,
  });
  await rpc.setSpecStatus({ specNo: spec.specNo, status: "unapproved" });
  const notes = `ZZ chase the item ${customer.code}`;
  await rpc.createCrmTask({
    customerCode: customer.code,
    taskTypeCode: type.code,
    dueOn: businessDaysFromToday(3),
    specNo: spec.specNo,
    assignedTo: TEST_EMAIL,
    notes,
  });

  // The item this user created waits for approval, so My CRM lists it.
  await page.goto(`/crm?assignedTo=${encodeURIComponent(TEST_EMAIL)}`);
  await expect(page.getByRole("heading", { name: "Unapproved items" })).toBeVisible();
  const item = rowWith(page, `ZZ CRM carton ${customer.code}`);
  await expect(item).toBeVisible();

  // Completing the task sets the item dead with a reason; it leaves the unapproved list.
  const row = rowWith(page, notes);
  await taskAction(page, row, "Complete");
  const complete = page.getByRole("dialog", { name: "Complete task" });
  await complete.getByLabel("Outcome").fill("ZZ went with another supplier");
  await choose(page, complete, "Then", "Set the item dead (lost)");
  await press(complete, "Complete task");
  await expect(complete.getByRole("alert")).toHaveText("Choose why the item was lost");
  await choose(page, complete, "Lost reason", `ZZ Lost ${lostCode}`);
  await closeWith(complete, "Complete task");
  await expect(page.getByText(`item ${spec.specNo} is now dead`)).toBeVisible();
  await expect(item).toHaveCount(0);
});
