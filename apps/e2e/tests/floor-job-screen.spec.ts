import { expect, test } from "./fixtures.ts";
import { jobForToday, jobToBook, planToday } from "./jobs.ts";
import { downloadPdf, prints, squashed } from "./pdf-text.ts";
import { createTestMachine, jobSheet, printCount, stubPrint } from "./print-helpers.ts";
import { closeWith, stockSheet } from "./records.ts";
import { contains, openDialog, press, rowWith, says } from "./screen.ts";
import { attachCad, openOnTablet, toRun } from "./tablet.ts";
import { testCode } from "./test-codes.ts";

/**
 * The shop floor job screen (Trello cards 102, 103 and 106), at the size of a 10-inch tablet
 * on its side: the job's details always in the same place, where it came from and goes to,
 * the CAD first, the die and where it is kept, notes for next time, the day's run order,
 * the job sheet and production tags, and the item's flags.
 */
test.use({ viewport: { width: 1280, height: 800 }, hasTouch: true });
test.describe.configure({ timeout: 120_000 });

test("shows the job's details, its route, the CAD, the die, its flags and notes for next time", async ({
  page,
  request,
  rpc,
}) => {
  const suffix = testCode("", 8).slice(-5);
  const dieRef = `ZZD${suffix}`;
  const flag = testCode("F", 10);
  const { code, specNo, woNo, machineCode, operationId } = await jobToBook(rpc, {
    dieCut: true,
    dieRef,
    printed: true,
    printMethod: "flexo",
    printRef: `ZZP${suffix}`,
    colours: ["Black"],
  });
  const next = await createTestMachine(rpc, { description: "ZZ test folder" });
  await rpc.addJobOperation({ woNo, seq: 20, machineCode: next });
  await planToday(rpc, operationId);
  await rpc.createTooling({ kind: "die", number: dieRef, location: "ZZ rack 7" });
  // The plate is on the register (so its ink shows), with nowhere recorded to keep it.
  await rpc.createTooling({ kind: "plate", number: `ZZP${suffix}`, colours: ["Black"] });
  await attachCad(request, specNo, `${code}-cad.pdf`);
  const saved = await rpc.saveItemFlag({ name: flag, colour: "teal" });
  await rpc.setSpecFlags({ specNo, flagIds: [saved.id] });

  try {
    await page.goto(`/floor?machine=${machineCode}`);
    // The queue shows the item's flag beside the job.
    await expect(toRun(page).getByRole("img", { name: flag })).toBeVisible();
    const job = await openOnTablet(page, woNo);

    // Always the same five: job, item, customer PO, customer and due date.
    const details = job.getByRole("definition");
    const facts = page.getByLabel("Job details");
    await says(facts, String(woNo), specNo, `PO-${code}`, `ZZ Print ${code}`);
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
    const viewer = await openDialog(banner, "Open the CAD");
    await expect(viewer.locator("iframe")).toHaveAttribute("src", /\/files\/attachments\/\d+$/);
    await closeWith(viewer, "Close");

    // The die and where it is kept; the plate's place is not recorded.
    const tooling = page.getByRole("region", { name: "Die and plates" });
    await says(tooling, dieRef, "ZZ rack 7", "not recorded: ask the office");
    // A printed job shows its ink.
    await expect(page.getByRole("region", { name: "Ink" })).toBeVisible();

    // A note for next time, on this machine, seen when the item runs again.
    const notes = page.getByRole("region", { name: "Notes for next time" });
    const dialog = await openDialog(notes, "Add a note");
    await dialog.getByRole("textbox", { name: "Note" }).fill("ZZ feed the sheets print side up");
    await press(dialog, `${machineCode} only`);
    await closeWith(dialog, "Save note");
    await page.reload();
    await openOnTablet(page, woNo);
    const note = page.getByTestId("run-note").filter({ hasText: "ZZ feed the sheets" });
    await expect(note).toBeVisible();
    await press(note, "Change or remove the note");
    await press(page.getByRole("dialog"), "Remove");
    await expect(page.getByTestId("run-note")).toHaveCount(0);

    // The job sheet names the flag too, and so does the despatch office's list.
    prints((await jobSheet(page, woNo)).text, flag);
    await page.goto(`/despatch/requirements?customer=${code}`);
    const row = rowWith(page, `PO-${code}`);
    await expect(row.getByRole("img", { name: flag })).toBeVisible();
  } finally {
    await rpc.deleteItemFlag({ id: saved.id });
  }
});

test("a job with no die, plate or ink shows none, and says why it can't start", async ({
  page,
  rpc,
}) => {
  const { woNo, machineCode } = await jobForToday(rpc);
  await page.goto(`/floor?machine=${machineCode}`);
  await openOnTablet(page, woNo);
  await expect(page.getByRole("region", { name: "Die and plates" })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Ink" })).toHaveCount(0);
  await says(page.getByRole("navigation", { name: "Where the job goes" }), "Last step");
  // Not printed yet: start anyway, but the operator is told who to see.
  await expect(page.getByText("See planning.").first()).toBeVisible();
});

test("the operator changes today's order, skips a job, and prints the job sheet and tags", async ({
  page,
  rpc,
}) => {
  await stubPrint(page);
  const first = await jobForToday(rpc);
  const { machineCode } = first;
  const second = await jobToBook(rpc);
  await rpc.updateJobOperation({ operationId: second.operationId, machineCode });
  await planToday(rpc, second.operationId);

  await page.goto(`/floor?machine=${machineCode}`);
  const list = toRun(page);
  await expect(list).toContainText(String(second.woNo));
  await press(page, "Change order");
  const arrange = page.getByRole("region", { name: "Change today's order" });
  const rows = arrange.getByTestId("arrange-row");
  await expect(rows).toHaveCount(2);
  const top = (await rows.first().textContent())?.includes(String(first.woNo))
    ? first.woNo
    : second.woNo;
  const bottom = top === first.woNo ? second.woNo : first.woNo;
  await press(arrange, `Move job ${bottom} up`);
  await expect(rows.first()).toContainText(String(bottom));
  await closeWith(arrange, "Save order");

  // The office sees the new order: it is saved, not only on this tablet.
  const order = async () => (await rpc.floorMachine({ machineCode })).jobs.map((j) => j.woNo);
  expect(await order()).toEqual([bottom, top]);
  await page.reload();

  // Skip for now sends the open job to the end of the day; the next two show as up next.
  await openOnTablet(page, bottom);
  await expect(page.getByRole("region", { name: "Up next" })).toContainText(String(top));
  await press(page, /Skip for now/);
  await expect.poll(order).toEqual([top, bottom]);

  // Production tags: one per pallet, a label only.
  await page.goto(`/floor?machine=${machineCode}`);
  await openOnTablet(page, top);
  const tags = await openDialog(page, /Print production tag/, "Print production tags");
  await expect(tags).toContainText("changes no stock");
  await press(tags, "One pallet more");
  await press(tags, "One pallet more");
  await tags.getByLabel("On each pallet").fill("250");
  await press(tags, "Print 3 tags");
  await expect(page).toHaveURL(new RegExp(`/production/${top}/tag`));
  const tagPdf = await downloadPdf(page);
  // One tag a page.
  expect(tagPdf.pages).toHaveLength(3);
  const tag = squashed(tagPdf.pages[1] ?? "");
  contains(tag, "PALLET2of3", String(top), "250", "NOTFORSHIPPING");
  await expect.poll(() => printCount(page)).toBeGreaterThan(0);
  await page.getByRole("link", { name: "Back to the machine" }).click();
  await expect(page).toHaveURL(/\/floor/);

  // The job sheet from the job screen: straight to the print dialog, then back.
  await openOnTablet(page, top);
  await press(page, /Print job sheet/);
  await expect(page).toHaveURL(new RegExp(`/production/${top}/print\\?from=floor`));
  prints((await downloadPdf(page)).text, `Jobno.${top}`);
  await expect.poll(() => printCount(page)).toBeGreaterThan(1);
  await expect(page.getByRole("link", { name: "Back to the machine" })).toBeVisible();
});

test("returns board left over at the machine to stock", async ({ page, rpc }) => {
  const sheet = await stockSheet(rpc, { quantity: 600 });
  const { woNo, machineCode } = await jobForToday(rpc, { stockBoardPartId: sheet.partId });
  await rpc.issueMaterial({ woNo, partId: sheet.partId, quantity: 200 });

  await page.goto(`/floor?machine=${machineCode}`);
  await openOnTablet(page, woNo);
  const dialog = await openDialog(page, "Return board", "Return to stock");
  await dialog.getByLabel("Sheets returned").fill("50");
  await press(dialog, "Return to stock");
  await expect(dialog).toHaveCount(0);

  const { materialIssues } = await rpc.getWorksOrder({ woNo });
  expect(materialIssues).toContainEqual(expect.objectContaining({ returnableQty: 150 }));
});
