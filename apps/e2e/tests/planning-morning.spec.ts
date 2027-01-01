import { type APIRequestContext, expect, type Locator, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday, shownDate } from "./dates.ts";
import { drop } from "./drag.ts";
import { downloadPdf } from "./pdf-text.ts";
import { newJob, rpc } from "./print-helpers.ts";
import { testCode } from "./test-codes.ts";

/**
 * The daily tasks sheet from the planning board: who does what on a day, filled in from the
 * week's crew and the day's run order, changed by hand without touching the plan or the crew
 * (temps added, jobs due soon dragged onto a line), kept for the day, and the next day's
 * started from it.
 */
test.use({ storageState: STAFF_STATE, viewport: { width: 1400, height: 1000 } });

const mondayOf = (iso: string) => {
  const day = new Date(`${iso}T00:00:00Z`);
  const dow = day.getUTCDay();
  day.setUTCDate(day.getUTCDate() + (dow === 0 ? -6 : 1 - dow));
  return day.toISOString().slice(0, 10);
};

/** A job planned a few days out on a made-up machine, and an operator crewed on it. */
async function crewedJob(request: APIRequestContext) {
  const job = await newJob(request);
  const details = await rpc<{ operations: ReadonlyArray<{ id: number }> }>(
    request,
    "getWorksOrder",
    { woNo: job.woNo },
  );
  const operationId = details.operations[0]!.id;
  const operations = await rpc<ReadonlyArray<{ id: number; plannedOn: string | null }>>(
    request,
    "planOperation",
    { operationId, plannedOn: businessDaysFromToday(3) },
  );
  const day = operations.find((o) => o.id === operationId)?.plannedOn;
  if (!day) throw new Error("the operation was not planned");
  const operatorCode = `ZZOP${job.code.slice(-4)}`;
  const operator = `ZZ Morning ${job.code}`;
  await rpc(request, "upsertReferenceCode", {
    kind: "operator",
    code: operatorCode,
    description: operator,
  });
  await rpc(request, "setMachineCrew", {
    weekOf: mondayOf(day),
    machineCode: job.machineCode,
    operatorCodes: [operatorCode],
  });
  return { ...job, day, operator };
}

/** A job due tomorrow and planned on no day: one of the jobs due soon. */
async function dueSoonJob(request: APIRequestContext) {
  const job = await newJob(request);
  const dueOn = businessDaysFromToday(1);
  await rpc(request, "updateWorksOrder", { woNo: job.woNo, dueOn });
  const details = await rpc<{
    operations: ReadonlyArray<{ id: number; plannedOn: string | null }>;
  }>(request, "getWorksOrder", { woNo: job.woNo });
  for (const op of details.operations) {
    if (op.plannedOn !== null) await rpc(request, "unplanOperation", { operationId: op.id });
  }
  return { ...job, dueOn };
}

/** Drags by a handle onto a target, the way a pointer does. */
async function drag(page: Page, handle: Locator, target: Locator) {
  const a = (await handle.boundingBox())!;
  const b = (await target.boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2 + 10, { steps: 5 });
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 15 });
  await drop(page);
}

/** Drags the machine on one line onto another line's machine. */
const dragMachine = (page: Page, from: Locator, to: Locator) =>
  drag(
    page,
    from.getByRole("button", { name: /^Move / }),
    to.getByRole("combobox", { name: "Machine" }),
  );

/** The jobs on a person's first line. */
const jobsOf = (rows: Locator) => rows.getByRole("cell", { name: /^Jobs for / }).first();

const nextDay = (iso: string) => {
  const day = new Date(`${iso}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + 1);
  return day.toISOString().slice(0, 10);
};

test("plans the day from the crew and run order, keeps it, and starts the next from it", async ({
  page,
  request,
}) => {
  const job = await crewedJob(request);
  const due = await dueSoonJob(request);
  const after = nextDay(job.day);
  // A retry may find sheets kept by the try before.
  await rpc(request, "clearDailyTasks", { day: job.day });
  await rpc(request, "clearDailyTasks", { day: after });

  await page.goto("/planning");
  await page.getByRole("main").getByRole("link", { name: "Daily tasks" }).click();
  await expect(page).toHaveURL(/\/planning\/morning/);
  await expect(page.getByRole("heading", { name: /^Daily tasks/, level: 1 })).toBeVisible();

  await page.goto(`/planning/morning?day=${job.day}`);
  const sheet = page.getByRole("table", { name: "Who does what" });
  const person = sheet.getByRole("rowgroup", { name: job.operator });
  await expect(person.getByRole("combobox", { name: "Machine" })).toHaveValue(job.machineCode);
  // The run order: job number, item, due date, routing and quantity.
  const run = jobsOf(person);
  await expect(run).toContainText(String(job.woNo));
  await expect(run).toContainText(job.machineCode);
  await expect(run).toContainText("1,000");

  // Someone new, and the machine dragged onto them: its run order goes with it.
  await page.getByRole("button", { name: "Add someone" }).click();
  const helper = `ZZ Helper ${job.code}`;
  await sheet.getByRole("combobox", { name: "Employee" }).last().fill(helper);
  const helperRows = sheet.getByRole("rowgroup", { name: helper });
  await dragMachine(page, person, helperRows);
  await expect(helperRows.getByRole("combobox", { name: "Machine" })).toHaveValue(job.machineCode);
  await expect(jobsOf(helperRows)).toContainText(String(job.woNo));
  await expect(person.getByRole("combobox", { name: "Machine" })).toHaveValue("");

  // A temp, named Temp 1, 2, … until somebody knows their name.
  await page.getByRole("button", { name: "Add temp" }).click();
  const tempName = sheet.getByRole("combobox", { name: "Employee" }).last();
  await expect(tempName).toHaveValue(/^Temp \d+$/);
  const temp = `ZZ Temp ${job.code}`;
  await tempName.fill(temp);
  const tempRows = sheet.getByRole("rowgroup", { name: temp });
  await expect(tempRows.getByText("Temp", { exact: true })).toBeVisible();

  // Jobs due soon, not on the day yet: dragged onto the temp's line.
  await page.getByRole("radio", { name: "14 days" }).click();
  await page.getByRole("textbox", { name: "Find a job due soon" }).fill(String(due.woNo));
  const dueSoon = page.getByRole("list", { name: "Due soon" });
  const card = dueSoon.getByRole("listitem", { name: `Job ${due.woNo}` });
  await expect(card).toContainText(shownDate(due.dueOn));
  await expect(card).toContainText(due.machineCode);
  await drag(
    page,
    card.getByRole("button", { name: `Move job ${due.woNo} onto a line` }),
    jobsOf(tempRows),
  );
  await expect(jobsOf(tempRows)).toContainText(String(due.woNo));
  await expect(card).toHaveCount(0);
  // Taken off, it is due soon again; Add to plan puts it on a line without dragging.
  await tempRows.getByRole("button", { name: `Take job ${due.woNo} off` }).click();
  await expect(card).toBeVisible();
  await card.getByRole("button", { name: `Add job ${due.woNo} to the plan` }).click();
  await page.getByRole("menuitem", { name: `${helper} · ${job.machineCode}` }).click();
  await expect(jobsOf(helperRows)).toContainText(String(due.woNo));
  await expect(card).toHaveCount(0);

  // Free text anywhere, a note on a line and things to keep on track.
  await person.getByRole("combobox", { name: "Machine" }).fill("Yard");
  await person.getByRole("button", { name: `Type the order for ${job.operator}` }).click();
  await person.getByRole("textbox", { name: "Order" }).fill("Sweep the yard first");
  await helperRows.getByRole("textbox", { name: "Note" }).fill("+1 temp");
  await page.getByRole("button", { name: "Add to keep on track" }).click();
  await page
    .getByRole("list", { name: "Keep on track" })
    .getByRole("textbox")
    .last()
    .fill(`ZZ watch ${job.code}`);
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();

  // Kept for the day.
  await page.reload();
  await expect(person.getByRole("combobox", { name: "Machine" })).toHaveValue("Yard");
  await expect(person.getByRole("textbox", { name: "Order" })).toHaveValue("Sweep the yard first");
  await expect(helperRows.getByRole("combobox", { name: "Machine" })).toHaveValue(job.machineCode);
  await expect(helperRows.getByRole("textbox", { name: "Note" })).toHaveValue("+1 temp");
  await expect(jobsOf(helperRows)).toContainText(String(due.woNo));
  await expect(tempRows).toHaveCount(1);
  await expect(page.getByRole("textbox", { name: "Keep on track" }).last()).toHaveValue(
    `ZZ watch ${job.code}`,
  );
  // Printed: one page that says what the sheet says.
  await page.getByRole("button", { name: "Print", exact: true }).click();
  const pdf = await downloadPdf(page);
  expect(pdf.pages).toHaveLength(1);
  expect(pdf.text).toContain("Daily tasks");
  expect(pdf.text).toContain(job.operator);
  expect(pdf.text).toContain("Sweep the yard first");
  expect(pdf.text).toContain(String(due.woNo));
  expect(pdf.text).toContain(`ZZ watch ${job.code}`);
  await page.keyboard.press("Escape");

  // The next day starts from it: the same people and temps; notes and jobs put on lines cleared.
  await page.goto(`/planning/morning?day=${after}`);
  await expect(page.getByText(`Started from the sheet for ${shownDate(job.day)}`)).toBeVisible();
  await expect(helperRows.getByRole("combobox", { name: "Machine" })).toHaveValue(job.machineCode);
  await expect(helperRows.getByRole("textbox", { name: "Note" })).toHaveValue("");
  await expect(jobsOf(helperRows)).not.toContainText(String(due.woNo));
  await expect(tempRows).toHaveCount(1);

  // Back to what the plan says.
  await page.goto(`/planning/morning?day=${job.day}`);
  await page.getByRole("button", { name: "Start again" }).click();
  const ask = page.getByRole("alertdialog");
  await ask.getByRole("button", { name: "Start again" }).click();
  await expect(ask).toBeHidden();
  await expect(helperRows).toHaveCount(0);
  await expect(person.getByRole("combobox", { name: "Machine" })).toHaveValue(job.machineCode);
});

test("keeps a change made while the Day box is half typed", async ({ page, request }) => {
  const day = businessDaysFromToday(62);
  await rpc(request, "clearDailyTasks", { day });
  const code = testCode();
  await page.goto(`/planning/morning?day=${day}`);
  const sheet = page.getByRole("table", { name: "Who does what" });
  const people = [`ZZ Stays ${code}`, `ZZ Goes ${code}`];
  for (const name of people) {
    await page.getByRole("button", { name: "Add someone" }).click();
    await sheet.getByRole("combobox", { name: "Employee" }).last().fill(name);
    await sheet
      .getByRole("rowgroup", { name })
      .getByRole("combobox", { name: "Machine" })
      .fill("Yard");
  }
  const [stays, goes] = people.map((name) => sheet.getByRole("rowgroup", { name }));
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();

  // The box only picks the day shown, so it stops nothing on the sheet.
  const box = page.getByRole("textbox", { name: "Day", exact: true });
  await box.click();
  await page.keyboard.type("1/");
  await sheet.getByRole("button", { name: `Remove Yard from ${people[1]}` }).click();
  await expect(goes!).toHaveCount(0);
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await expect(page.getByText("Check Day first")).toBeHidden();

  // The date finished, the page goes to that day; the change is still there on the way back.
  const other = nextDay(day);
  await box.fill(shownDate(other));
  await box.press("Enter");
  await expect(page).toHaveURL(new RegExp(other));
  await page.goto(`/planning/morning?day=${day}`);
  await expect(stays!).toHaveCount(1);
  await expect(goes!).toHaveCount(0);
  await rpc(request, "clearDailyTasks", { day });
});
