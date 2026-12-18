import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { createTestMachine, millBoard, rpc, testCode } from "./print-helpers.ts";

test.use({ storageState: STAFF_STATE });
// The job screen loads several RPCs; a cold dev server can take a while.
test.describe.configure({ timeout: 120_000 });

/**
 * Choosing the stock board a sample is cut from (the owner, 2026-12-18): a sample is nearly
 * always cut from a sheet already in the building, not from board ordered for the item, so
 * issuing its board looks like Board decisions' stock choice: the sheet it needs on top, the
 * stock sheets that fit underneath, filtered, with number up and % used.
 */
test("issues a sample's board from a stock sheet chosen as Board decisions chooses one", async ({
  page,
  request,
}) => {
  const code = testCode();
  await rpc(request, "createCustomer", { code, name: `ZZ Sample board ${code}` });
  // The item's board is a mill grade, ordered for its jobs; its blank is 23.5 x 63.875 in.
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ sample carton",
    length16ths: 293,
    width16ths: 200,
    depth16ths: 168,
    blankWidth16ths: 376,
    blankLength16ths: 1022,
    supplierMaterialId: await millBoard(request),
  });
  const machineCode = await createTestMachine(request, { description: "ZZ sample table" });
  await rpc(request, "setSpecRoute", { specNo: spec.specNo, route: [{ seq: 10, machineCode }] });

  // A stock sheet in the building, 48 x 64 in: two of the blank out of each.
  const material = await rpc<{ id: number }>(request, "createMaterial", {
    grade: `${code}S`,
    description: "ZZ e2e stock sheet",
  });
  const sheet = await rpc<{ id: number; partNo: string }>(request, "createPart", {
    kind: "board",
    materialId: material.id,
    deckle16ths: 768,
    chop16ths: 1024,
    sheetCost: 1.25,
  });
  await rpc(request, "adjustStock", {
    confirmSharedStock: true,
    partId: sheet.id,
    quantityDelta: 40,
    reasonText: "ZZ e2e board",
  });

  const sample = await rpc<{ id: number }>(request, "createSpecSample", {
    specNo: spec.specNo,
    quantity: 4,
    dueOn: businessDaysFromToday(7),
  });
  const made = await rpc<{ job: { woNo: number } | null }>(request, "makeSpecSample", {
    id: sample.id,
  });
  const woNo = made.job!.woNo;

  await page.goto(`/production/${woNo}`);
  await expect(page.getByRole("heading", { name: `Job ${woNo}` })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByText("Loading…", { exact: true })).toBeHidden({ timeout: 30_000 });
  await page.getByRole("button", { name: "Issue material" }).first().click();
  const issue = page.getByRole("dialog", { name: "Issue material" });

  // On top, the sheet the sample needs.
  const needed = issue.getByTestId("sample-sheet-needed");
  await expect(needed).toContainText("Sheet the sample needs");
  await expect(needed).toContainText("4 off");
  await expect(needed).toContainText("Blank 23.5 × 63.875 in");
  await expect(needed).toContainText("ordered for its jobs");

  // Underneath, the stock sheets that fit, with Board decisions' filters and figures.
  const sheets = issue.getByRole("table", { name: "Stock sheets for the sample" });
  await expect(issue.getByRole("checkbox", { name: "Blank fits" })).toBeChecked();
  const row = sheets.getByTestId(`stock-sheet-${sheet.partNo}`);
  await expect(row).toContainText("2 up");
  await expect(row).toContainText("Not the item's board");
  // Nothing is chosen for it: the item's own board isn't in stock.
  await expect(issue.getByRole("combobox", { name: "Board 1" })).toContainText("Choose a board");

  // Board that isn't in stock is still ordered through a board decision.
  await expect(issue.getByText(/Not in stock\? Send the job for a board decision/)).toBeVisible();
  await expect(issue.getByRole("button", { name: "Send for board decision" })).toBeVisible();

  await row.getByRole("radio", { name: `Stock sheet ${sheet.partNo}` }).check();
  await expect(issue.getByRole("combobox", { name: "Board 1" })).toContainText("48 × 64 in");
  await expect(issue.getByText("Substitute", { exact: true })).toBeVisible();
  const sheetsToIssue = issue.getByRole("spinbutton", { name: "Sheets 1" });
  await expect(sheetsToIssue).not.toHaveValue("");
  const quantity = Number(await sheetsToIssue.inputValue());
  expect(quantity).toBeGreaterThanOrEqual(2);

  await issue.getByRole("button", { name: "Issue", exact: true }).click();
  await expect(issue).toBeHidden();

  // Issued to the job as any board is: from the stock sheet, as a substitute.
  const job = await rpc<{
    materialIssues: ReadonlyArray<{ partId: number; quantity: number; substitute: boolean }>;
  }>(request, "getWorksOrder", { woNo });
  expect(job.materialIssues.filter((i) => i.partId === sheet.id)).toEqual([
    expect.objectContaining({ quantity, substitute: true }),
  ]);
});
