import type { Locator, Page } from "@playwright/test";
import { addDays, businessDaysFromToday, mondayOf, shownDate } from "./dates.ts";
import { drop } from "./drag.ts";
import { expect, type Rpc, test } from "./fixtures.ts";
import { firstStep, jobToBook, planStep } from "./jobs.ts";
import { downloadPdf } from "./pdf-text.ts";
import { newJob } from "./print-helpers.ts";
import { closeWith } from "./records.ts";
import { contains, pickAction, press, says } from "./screen.ts";
import { testCode } from "./test-codes.ts";

/**
 * The daily tasks sheet from the planning board: who does what on a day, filled in from the
 * week's crew and the day's run order, changed by hand without touching the plan or the crew
 * (temps added, jobs due soon dragged onto a line), kept for the day, and the next day's
 * started from it.
 */
test.use({ viewport: { width: 1400, height: 1000 } });

/** A job planned a few days out on a made-up machine, and an operator crewed on it. */
async function crewedJob(rpc: Rpc) {
  const job = await jobToBook(rpc);
  const day = await planStep(rpc, job.operationId, businessDaysFromToday(3));
  await rpc.setMachineCrew({
    weekOf: mondayOf(day),
    machineCode: job.machineCode,
    operatorCodes: [job.operatorCode],
  });
  return { ...job, day };
}

/** A job due tomorrow and planned on no day: one of the jobs due soon. */
async function dueSoonJob(rpc: Rpc) {
  const job = await newJob(rpc);
  const dueOn = businessDaysFromToday(1);
  await rpc.updateWorksOrder({ woNo: job.woNo, dueOn });
  const { id: operationId, plannedOn } = await firstStep(rpc, job.woNo);
  if (plannedOn !== null) await rpc.unplanOperation({ operationId });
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

/** The machine on a person's line. */
const machineOf = (rows: Locator) => rows.getByRole("combobox", { name: "Machine" });

/** The jobs on a person's first line. */
const jobsOf = (rows: Locator) => rows.getByRole("cell", { name: /^Jobs for / }).first();

test("plans the day from the crew and run order, keeps it, and starts the next from it", async ({
  page,
  rpc,
}) => {
  const job = await crewedJob(rpc);
  const due = await dueSoonJob(rpc);
  const after = addDays(job.day, 1);
  // A retry may find sheets kept by the try before.
  await rpc.clearDailyTasks({ day: job.day });
  await rpc.clearDailyTasks({ day: after });

  await page.goto("/planning");
  await page.getByRole("main").getByRole("link", { name: "Daily tasks" }).click();
  await expect(page).toHaveURL(/\/planning\/morning/);
  await expect(page.getByRole("heading", { name: /^Daily tasks/, level: 1 })).toBeVisible();

  await page.goto(`/planning/morning?day=${job.day}`);
  const sheet = page.getByRole("table", { name: "Who does what" });
  const person = sheet.getByRole("rowgroup", { name: job.operator });
  await expect(machineOf(person)).toHaveValue(job.machineCode);
  // The run order: job number, item, due date, routing and quantity.
  const run = jobsOf(person);
  await says(run, String(job.woNo), job.machineCode, "1,000");

  // Someone new, and the machine dragged onto them: its run order goes with it.
  await press(page, "Add someone");
  const helper = `ZZ Helper ${job.code}`;
  await sheet.getByRole("combobox", { name: "Employee" }).last().fill(helper);
  const helperRows = sheet.getByRole("rowgroup", { name: helper });
  await drag(page, person.getByRole("button", { name: /^Move / }), machineOf(helperRows));
  await expect(machineOf(helperRows)).toHaveValue(job.machineCode);
  await expect(jobsOf(helperRows)).toContainText(String(job.woNo));
  await expect(machineOf(person)).toHaveValue("");

  // A temp, named Temp 1, 2, … until somebody knows their name.
  await press(page, "Add temp");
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
  await says(card, shownDate(due.dueOn), due.machineCode);
  await drag(
    page,
    card.getByRole("button", { name: `Move job ${due.woNo} onto a line` }),
    jobsOf(tempRows),
  );
  await expect(jobsOf(tempRows)).toContainText(String(due.woNo));
  await expect(card).toHaveCount(0);
  // Taken off, it is due soon again; Add to plan puts it on a line without dragging.
  await press(tempRows, `Take job ${due.woNo} off`);
  await expect(card).toBeVisible();
  await pickAction(card, `Add job ${due.woNo} to the plan`, `${helper} · ${job.machineCode}`);
  await expect(jobsOf(helperRows)).toContainText(String(due.woNo));
  await expect(card).toHaveCount(0);

  // Free text anywhere, a note on a line and things to keep on track.
  await machineOf(person).fill("Yard");
  await press(person, `Type the order for ${job.operator}`);
  await person.getByRole("textbox", { name: "Order" }).fill("Sweep the yard first");
  await helperRows.getByRole("textbox", { name: "Note" }).fill("+1 temp");
  await press(page, "Add to keep on track");
  await page
    .getByRole("list", { name: "Keep on track" })
    .getByRole("textbox")
    .last()
    .fill(`ZZ watch ${job.code}`);
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();

  // Kept for the day.
  await page.reload();
  await expect(machineOf(person)).toHaveValue("Yard");
  await expect(person.getByRole("textbox", { name: "Order" })).toHaveValue("Sweep the yard first");
  await expect(machineOf(helperRows)).toHaveValue(job.machineCode);
  await expect(helperRows.getByRole("textbox", { name: "Note" })).toHaveValue("+1 temp");
  await expect(jobsOf(helperRows)).toContainText(String(due.woNo));
  await expect(tempRows).toHaveCount(1);
  await expect(page.getByRole("textbox", { name: "Keep on track" }).last()).toHaveValue(
    `ZZ watch ${job.code}`,
  );
  // Printed: one page that says what the sheet says.
  await press(page, "Print", { exact: true });
  const pdf = await downloadPdf(page);
  expect(pdf.pages).toHaveLength(1);
  contains(pdf.text, "Daily tasks", job.operator, "Sweep the yard first", String(due.woNo));
  expect(pdf.text).toContain(`ZZ watch ${job.code}`);
  await page.keyboard.press("Escape");

  // The next day starts from it: the same people and temps; notes and jobs put on lines cleared.
  await page.goto(`/planning/morning?day=${after}`);
  await expect(page.getByText(`Started from the sheet for ${shownDate(job.day)}`)).toBeVisible();
  await expect(machineOf(helperRows)).toHaveValue(job.machineCode);
  await expect(helperRows.getByRole("textbox", { name: "Note" })).toHaveValue("");
  await expect(jobsOf(helperRows)).not.toContainText(String(due.woNo));
  await expect(tempRows).toHaveCount(1);

  // Back to what the plan says.
  await page.goto(`/planning/morning?day=${job.day}`);
  await press(page, "Start again");
  const ask = page.getByRole("alertdialog");
  await closeWith(ask, "Start again");
  await expect(helperRows).toHaveCount(0);
  await expect(machineOf(person)).toHaveValue(job.machineCode);
});

test("keeps a change made while the Day box is half typed", async ({ page, rpc }) => {
  const day = businessDaysFromToday(62);
  await rpc.clearDailyTasks({ day });
  const code = testCode();
  await page.goto(`/planning/morning?day=${day}`);
  const sheet = page.getByRole("table", { name: "Who does what" });
  const people = [`ZZ Stays ${code}`, `ZZ Goes ${code}`];
  for (const name of people) {
    await press(page, "Add someone");
    await sheet.getByRole("combobox", { name: "Employee" }).last().fill(name);
    await machineOf(sheet.getByRole("rowgroup", { name })).fill("Yard");
  }
  const [stays, goes] = people.map((name) => sheet.getByRole("rowgroup", { name }));
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();

  // The box only picks the day shown, so it stops nothing on the sheet.
  const box = page.getByRole("textbox", { name: "Day", exact: true });
  await box.click();
  await page.keyboard.type("1/");
  await press(sheet, `Remove Yard from ${people[1]}`);
  await expect(goes!).toHaveCount(0);
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await expect(page.getByText("Check Day first")).toBeHidden();

  // The date finished, the page goes to that day; the change is still there on the way back.
  const other = addDays(day, 1);
  await box.fill(shownDate(other));
  await box.press("Enter");
  await expect(page).toHaveURL(new RegExp(other));
  await page.goto(`/planning/morning?day=${day}`);
  await expect(stays!).toHaveCount(1);
  await expect(goes!).toHaveCount(0);
  await rpc.clearDailyTasks({ day });
});
