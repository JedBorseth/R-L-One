import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessToday } from "./dates.ts";
import { downloadPdf, squashed } from "./pdf-text.ts";
import { createTestMachine, newJob, printCount, rpc, stubPrint } from "./print-helpers.ts";
import { testCode } from "./test-codes.ts";

/**
 * The shop floor job screen (Trello cards 102, 103 and 106), at the size of a 10-inch tablet
 * on its side: the job's details always in the same place, where it came from and goes to,
 * the CAD first, the die and where it is kept, notes for next time, the day's run order,
 * the job sheet and production tags, and the item's flags.
 */
test.use({ storageState: STAFF_STATE, viewport: { width: 1280, height: 800 }, hasTouch: true });
test.describe.configure({ timeout: 120_000 });

/** Plans an operation for today, or the last day the machine worked (see floor.spec.ts). */
async function planToday(request: APIRequestContext, operationId: number) {
  const today = businessToday();
  for (let back = 0; back < 10; back++) {
    const day = new Date(`${today}T00:00:00Z`);
    day.setUTCDate(day.getUTCDate() - back);
    const operations = await rpc<ReadonlyArray<{ id: number; plannedOn: string | null }>>(
      request,
      "planOperation",
      { operationId, plannedOn: day.toISOString().slice(0, 10) },
    );
    const plannedOn = operations.find((o) => o.id === operationId)?.plannedOn;
    if (plannedOn && plannedOn <= today) return;
  }
  throw new Error("the machine has no working day to plan on");
}

const firstOperation = async (request: APIRequestContext, woNo: number) => {
  const details = await rpc<{ operations: ReadonlyArray<{ id: number; machineCode: string }> }>(
    request,
    "getWorksOrder",
    { woNo },
  );
  return details.operations[0]!.id;
};

const toRun = (page: Page) => page.getByRole("region", { name: "To run now" });

const openJob = async (page: Page, woNo: number) => {
  await toRun(page)
    .getByRole("button")
    .filter({ hasText: String(woNo) })
    .first()
    .click();
  await expect(page.getByRole("article", { name: `Job ${woNo}` })).toBeVisible();
};

test("shows the job's details, its route, the CAD, the die, its flags and notes for next time", async ({
  page,
  request,
}) => {
  const suffix = testCode("", 8).slice(-5);
  const dieRef = `ZZD${suffix}`;
  const flag = testCode("F", 10);
  const { code, specNo, woNo, machineCode } = await newJob(request, {
    dieCut: true,
    dieRef,
    printed: true,
    printMethod: "flexo",
    printRef: `ZZP${suffix}`,
    colours: ["Black"],
  });
  const next = await createTestMachine(request, { description: "ZZ test folder" });
  await rpc(request, "addJobOperation", { woNo, seq: 20, machineCode: next });
  await planToday(request, await firstOperation(request, woNo));
  await rpc(request, "createTooling", { kind: "die", number: dieRef, location: "ZZ rack 7" });
  // The plate is on the register (so its ink shows), with nowhere recorded to keep it.
  await rpc(request, "createTooling", {
    kind: "plate",
    number: `ZZP${suffix}`,
    colours: ["Black"],
  });
  const upload = await request.post(
    `/files/attachments?kind=spec&key=${specNo}&fileName=${code}-cad.pdf`,
    {
      data: Buffer.from("%PDF-1.4\n% ZZ test CAD\n"),
      headers: { "content-type": "application/pdf" },
    },
  );
  expect(upload.status(), await upload.text()).toBeLessThan(300);
  const saved = await rpc<{ id: number }>(request, "saveItemFlag", { name: flag, colour: "teal" });
  await rpc(request, "setSpecFlags", { specNo, flagIds: [saved.id] });

  try {
    await page.goto(`/floor?machine=${machineCode}`);
    // The queue shows the item's flag beside the job.
    await expect(toRun(page).getByRole("img", { name: flag })).toBeVisible();
    await openJob(page, woNo);
    const job = page.getByRole("article", { name: `Job ${woNo}` });

    // Always the same five: job, item, customer PO, customer and due date.
    const details = job.getByRole("definition");
    const facts = page.getByLabel("Job details");
    await expect(facts).toContainText(String(woNo));
    await expect(facts).toContainText(specNo);
    await expect(facts).toContainText(`PO-${code}`);
    await expect(facts).toContainText(`ZZ Print ${code}`);
    await expect(details.nth(4)).toContainText(/\d{2}\/\d{2}\/\d{2}/);
    // The flag, by name: a tablet has no mouse to hover with.
    await expect(job.getByTestId("item-flags").first()).toContainText(flag);

    // Came from the board, here, then on to the next machine.
    const route = page.getByRole("navigation", { name: "Where the job goes" });
    await expect(route.getByTestId("route-came-from")).toContainText("First step");
    await expect(route.getByTestId("route-you-are-here")).toContainText(machineCode);
    await expect(route.getByTestId("route-goes-to")).toContainText(next);

    // The CAD is made very clear, and opens from the banner.
    const banner = page.getByTestId("cad-banner");
    await expect(banner).toContainText("Follow the CAD above all else");
    await banner.getByRole("button", { name: "Open the CAD" }).click();
    const viewer = page.getByRole("dialog");
    await expect(viewer.locator("iframe")).toHaveAttribute("src", /\/files\/attachments\/\d+$/);
    await viewer.getByRole("button", { name: "Close" }).click();
    await expect(viewer).toBeHidden();

    // The die and where it is kept; the plate's place is not recorded.
    const tooling = page.getByRole("region", { name: "Die and plates" });
    await expect(tooling).toContainText(dieRef);
    await expect(tooling).toContainText("ZZ rack 7");
    await expect(tooling).toContainText("not recorded: ask the office");
    // A printed job shows its ink.
    await expect(page.getByRole("region", { name: "Ink" })).toBeVisible();

    // A note for next time, on this machine, seen when the item runs again.
    const notes = page.getByRole("region", { name: "Notes for next time" });
    await notes.getByRole("button", { name: "Add a note" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("textbox", { name: "Note" }).fill("ZZ feed the sheets print side up");
    await dialog.getByRole("button", { name: `${machineCode} only` }).click();
    await dialog.getByRole("button", { name: "Save note" }).click();
    await expect(dialog).toBeHidden();
    await page.reload();
    await openJob(page, woNo);
    const note = page.getByTestId("run-note").filter({ hasText: "ZZ feed the sheets" });
    await expect(note).toBeVisible();
    await note.getByRole("button", { name: "Change or remove the note" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Remove" }).click();
    await expect(page.getByTestId("run-note")).toHaveCount(0);

    // The job sheet names the flag too, and so does the despatch office's list.
    await page.goto(`/production/${woNo}/print`);
    expect(squashed((await downloadPdf(page)).text)).toContain(squashed(flag));
    await page.goto(`/despatch/requirements?customer=${code}`);
    const row = page.getByRole("row").filter({ hasText: `PO-${code}` });
    await expect(row.getByRole("img", { name: flag })).toBeVisible({ timeout: 30_000 });
  } finally {
    await rpc(request, "deleteItemFlag", { id: saved.id });
  }
});

test("a job with no die, plate or ink shows none, and says why it can't start", async ({
  page,
  request,
}) => {
  const { woNo, machineCode } = await newJob(request);
  await planToday(request, await firstOperation(request, woNo));
  await page.goto(`/floor?machine=${machineCode}`);
  await openJob(page, woNo);
  await expect(page.getByRole("region", { name: "Die and plates" })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Ink" })).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Where the job goes" })).toContainText(
    "Last step",
  );
  // Not printed yet: start anyway, but the operator is told who to see.
  await expect(page.getByText("See planning.").first()).toBeVisible();
});

test("the operator changes today's order, skips a job, and prints the job sheet and tags", async ({
  page,
  request,
}) => {
  await stubPrint(page);
  const first = await newJob(request);
  const machineCode = first.machineCode;
  const second = await newJob(request);
  await rpc(request, "updateJobOperation", {
    operationId: await firstOperation(request, second.woNo),
    machineCode,
  });
  for (const job of [first, second]) {
    await planToday(request, await firstOperation(request, job.woNo));
  }

  await page.goto(`/floor?machine=${machineCode}`);
  const list = toRun(page);
  await expect(list).toContainText(String(second.woNo));
  await page.getByRole("button", { name: "Change order" }).click();
  const arrange = page.getByRole("region", { name: "Change today's order" });
  const rows = arrange.getByTestId("arrange-row");
  await expect(rows).toHaveCount(2);
  const top = (await rows.first().textContent())?.includes(String(first.woNo))
    ? first.woNo
    : second.woNo;
  const bottom = top === first.woNo ? second.woNo : first.woNo;
  await arrange.getByRole("button", { name: `Move job ${bottom} up` }).click();
  await expect(rows.first()).toContainText(String(bottom));
  await arrange.getByRole("button", { name: "Save order" }).click();
  await expect(arrange).toBeHidden();

  // The office sees the new order: it is saved, not only on this tablet.
  const machine = await rpc<{ jobs: ReadonlyArray<{ woNo: number }> }>(request, "floorMachine", {
    machineCode,
  });
  expect(machine.jobs.map((j) => j.woNo)).toEqual([bottom, top]);
  await page.reload();

  // Skip for now sends the open job to the end of the day; the next two show as up next.
  await openJob(page, bottom);
  await expect(page.getByRole("region", { name: "Up next" })).toContainText(String(top));
  await page.getByRole("button", { name: /Skip for now/ }).click();
  await expect
    .poll(async () => {
      const after = await rpc<{ jobs: ReadonlyArray<{ woNo: number }> }>(request, "floorMachine", {
        machineCode,
      });
      return after.jobs.map((j) => j.woNo);
    })
    .toEqual([top, bottom]);

  // Production tags: one per pallet, a label only.
  await page.goto(`/floor?machine=${machineCode}`);
  await openJob(page, top);
  await page.getByRole("button", { name: /Print production tag/ }).click();
  const tags = page.getByRole("dialog", { name: "Print production tags" });
  await expect(tags).toContainText("changes no stock");
  await tags.getByRole("button", { name: "One pallet more" }).click();
  await tags.getByRole("button", { name: "One pallet more" }).click();
  await tags.getByLabel("On each pallet").fill("250");
  await tags.getByRole("button", { name: "Print 3 tags" }).click();
  await expect(page).toHaveURL(new RegExp(`/production/${top}/tag`));
  const tagPdf = await downloadPdf(page);
  // One tag a page.
  expect(tagPdf.pages).toHaveLength(3);
  const tag = squashed(tagPdf.pages[1] ?? "");
  expect(tag).toContain("PALLET2of3");
  expect(tag).toContain(String(top));
  expect(tag).toContain("250");
  expect(tag).toContain("NOTFORSHIPPING");
  await expect.poll(() => printCount(page)).toBeGreaterThan(0);
  await page.getByRole("link", { name: "Back to the machine" }).click();
  await expect(page).toHaveURL(/\/floor/);

  // The job sheet from the job screen: straight to the print dialog, then back.
  await openJob(page, top);
  await page.getByRole("button", { name: /Print job sheet/ }).click();
  await expect(page).toHaveURL(new RegExp(`/production/${top}/print\\?from=floor`));
  expect(squashed((await downloadPdf(page)).text)).toContain(`Jobno.${top}`);
  await expect.poll(() => printCount(page)).toBeGreaterThan(1);
  await expect(page.getByRole("link", { name: "Back to the machine" })).toBeVisible();
});

test("returns board left over at the machine to stock", async ({ page, request }) => {
  const code = testCode();
  const material = await rpc<{ id: number }>(request, "createMaterial", {
    grade: `${code}B`,
    description: "ZZ return board",
  });
  const sheet = await rpc<{ id: number }>(request, "createPart", {
    kind: "board",
    materialId: material.id,
    deckle16ths: 480,
    chop16ths: 960,
    sheetCost: 1.25,
  });
  await rpc(request, "adjustStock", {
    partId: sheet.id,
    quantityDelta: 600,
    reasonText: "ZZ e2e board",
    confirmSharedStock: true,
  });
  const { woNo, machineCode } = await newJob(request, { stockBoardPartId: sheet.id });
  await planToday(request, await firstOperation(request, woNo));
  await rpc(request, "issueMaterial", { woNo, partId: sheet.id, quantity: 200 });

  await page.goto(`/floor?machine=${machineCode}`);
  await openJob(page, woNo);
  await page.getByRole("button", { name: "Return board" }).click();
  const dialog = page.getByRole("dialog", { name: "Return to stock" });
  await dialog.getByLabel("Sheets returned").fill("50");
  await dialog.getByRole("button", { name: "Return to stock" }).click();
  await expect(dialog).toHaveCount(0);

  const { materialIssues } = await rpc<{
    materialIssues: ReadonlyArray<{ returnableQty: number }>;
  }>(request, "getWorksOrder", { woNo });
  expect(materialIssues).toContainEqual(expect.objectContaining({ returnableQty: 150 }));
});
