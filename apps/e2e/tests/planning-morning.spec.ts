import { type APIRequestContext, expect, type Locator, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { newJob, rpc } from "./print-helpers.ts";

/**
 * The morning sheet from the planning board: who runs which machine at the start of a day,
 * filled in from the week's crew and the day's run order, changed by hand without touching
 * the plan or the crew, and printed.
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

test("plans the morning from the crew and run order without changing the plan", async ({
  page,
  request,
}) => {
  const job = await crewedJob(request);

  await page.goto("/planning");
  await page.getByRole("link", { name: "Plan morning" }).click();
  await expect(page).toHaveURL(/\/planning\/morning/);
  await expect(page.getByRole("heading", { name: /^Morning plan/, level: 1 })).toBeVisible();

  await page.goto(`/planning/morning?day=${job.day}`);
  const sheet = page.getByRole("table", { name: "Morning plan" });
  const line = sheet.getByRole("row", { name: job.operator });
  await expect(line.getByRole("combobox", { name: "Machine" })).toHaveValue(job.machineCode);
  await expect(line.getByRole("textbox", { name: "Order" })).toHaveValue(
    `1. ${job.woNo} · ZZ Print ${job.code}`,
  );

  // A new line, and the machine dragged onto it: its run order goes with it.
  await page.getByRole("button", { name: "Add a line" }).click();
  const helper = `ZZ Helper ${job.code}`;
  await sheet.getByRole("textbox", { name: "Operator" }).last().fill(helper);
  const helperLine = sheet.getByRole("row", { name: helper });
  await dragMachine(page, line, helperLine);
  await expect(helperLine.getByRole("combobox", { name: "Machine" })).toHaveValue(job.machineCode);
  await expect(helperLine.getByRole("textbox", { name: "Order" })).toHaveValue(
    new RegExp(String(job.woNo)),
  );
  await expect(line.getByRole("combobox", { name: "Machine" })).toHaveValue("");

  // Free text anywhere.
  await line.getByRole("combobox", { name: "Machine" }).fill("Yard");
  await line.getByRole("textbox", { name: "Order" }).fill("Sweep the yard first");
  await page.getByRole("textbox", { name: "Notes" }).fill("ZZ forklift booked at 7");

  // The sheet is kept on this computer for the day.
  await page.reload();
  await expect(line.getByRole("combobox", { name: "Machine" })).toHaveValue("Yard");
  await expect(line.getByRole("textbox", { name: "Order" })).toHaveValue("Sweep the yard first");
  await expect(helperLine.getByRole("combobox", { name: "Machine" })).toHaveValue(job.machineCode);
  await expect(page.getByRole("button", { name: "Print", exact: true })).toBeEnabled();

  // The crew is as it was.
  const crew = await rpc<{
    assignments: ReadonlyArray<{ machineCode: string; operatorCode: string }>;
  }>(request, "weekCrew", { weekOf: mondayOf(job.day) });
  expect(crew.assignments.filter((a) => a.operatorCode === job.operatorCode)).toEqual([
    expect.objectContaining({ machineCode: job.machineCode }),
  ]);

  // Back to what the plan says.
  await page.getByRole("button", { name: "Start again from the plan" }).click();
  await expect(helperLine).toHaveCount(0);
  await expect(line.getByRole("combobox", { name: "Machine" })).toHaveValue(job.machineCode);
  await expect(page.getByRole("textbox", { name: "Notes" })).toHaveValue("");
});
