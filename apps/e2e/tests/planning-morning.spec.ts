import { type APIRequestContext, expect, type Locator, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday, shownDate } from "./dates.ts";
import { newJob, rpc } from "./print-helpers.ts";

/**
 * The daily tasks sheet from the planning board: who does what on a day, filled in from the
 * week's crew and the day's run order, changed by hand without touching the plan or the crew,
 * kept for the day, and the next day's started from it.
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
  return { ...job, day, operator, operatorCode };
}

/** Drags the machine on one line onto another line's machine. */
async function dragMachine(page: Page, from: Locator, to: Locator) {
  const handle = from.getByRole("button", { name: /^Move / });
  const target = to.getByRole("combobox", { name: "Machine" });
  const a = (await handle.boundingBox())!;
  const b = (await target.boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2 + 10, { steps: 5 });
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 15 });
  await page.mouse.up();
}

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
  const after = nextDay(job.day);
  // A retry may find sheets kept by the try before.
  await rpc(request, "clearDailyTasks", { day: job.day });
  await rpc(request, "clearDailyTasks", { day: after });

  await page.goto("/planning");
  await page.getByRole("link", { name: "Daily tasks" }).click();
  await expect(page).toHaveURL(/\/planning\/morning/);
  await expect(page.getByRole("heading", { name: /^Daily tasks/, level: 1 })).toBeVisible();

  await page.goto(`/planning/morning?day=${job.day}`);
  const sheet = page.getByRole("table", { name: "Who does what" });
  const person = sheet.getByRole("rowgroup", { name: job.operator });
  await expect(person.getByRole("combobox", { name: "Machine" })).toHaveValue(job.machineCode);
  await expect(person.getByRole("textbox", { name: "Order" })).toHaveValue(
    new RegExp(`ZZ Print ${job.code} PO: PO-${job.code} \\(job ${job.woNo}\\)`),
  );

  // Someone new, and the machine dragged onto them: its run order goes with it.
  await page.getByRole("button", { name: "Add someone" }).click();
  const helper = `ZZ Helper ${job.code}`;
  await sheet.getByRole("combobox", { name: "Employee" }).last().fill(helper);
  const helperRows = sheet.getByRole("rowgroup", { name: helper });
  await dragMachine(page, person, helperRows);
  await expect(helperRows.getByRole("combobox", { name: "Machine" })).toHaveValue(job.machineCode);
  await expect(helperRows.getByRole("textbox", { name: "Order" })).toHaveValue(
    new RegExp(`job ${job.woNo}`),
  );
  await expect(person.getByRole("combobox", { name: "Machine" })).toHaveValue("");

  // Free text anywhere, a note on a line, temp labour and things to keep on track.
  await person.getByRole("combobox", { name: "Machine" }).fill("Yard");
  await person.getByRole("textbox", { name: "Order" }).fill("Sweep the yard first");
  await helperRows.getByRole("textbox", { name: "Note" }).fill("+1 temp");
  await page.getByRole("button", { name: "Add temp labour" }).click();
  await page.getByRole("combobox", { name: "Temp machine" }).last().fill("Gluing");
  await page.getByRole("textbox", { name: "Temp people" }).last().fill("3");
  await expect(page.getByRole("cell", { name: "Temp total" })).toHaveText("3");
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
  await expect(page.getByRole("textbox", { name: "Keep on track" }).last()).toHaveValue(
    `ZZ watch ${job.code}`,
  );
  await expect(page.getByRole("button", { name: "Print", exact: true })).toBeEnabled();

  // The next day starts from it: the same people, the temps carried over, notes cleared.
  await page.goto(`/planning/morning?day=${after}`);
  await expect(page.getByText(`Started from the sheet for ${shownDate(job.day)}`)).toBeVisible();
  await expect(helperRows.getByRole("combobox", { name: "Machine" })).toHaveValue(job.machineCode);
  await expect(helperRows.getByRole("textbox", { name: "Note" })).toHaveValue("");
  await expect(page.getByRole("combobox", { name: "Temp machine" }).last()).toHaveValue("Gluing");

  // The crew is as it was.
  const crew = await rpc<{
    assignments: ReadonlyArray<{ machineCode: string; operatorCode: string }>;
  }>(request, "weekCrew", { weekOf: mondayOf(job.day) });
  expect(crew.assignments.filter((a) => a.operatorCode === job.operatorCode)).toEqual([
    expect.objectContaining({ machineCode: job.machineCode }),
  ]);

  // Back to what the plan says.
  await page.goto(`/planning/morning?day=${job.day}`);
  await page.getByRole("button", { name: "Start again" }).click();
  await expect(helperRows).toHaveCount(0);
  await expect(person.getByRole("combobox", { name: "Machine" })).toHaveValue(job.machineCode);
});
