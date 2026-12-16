import { type APIRequestContext, expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { newJob, rpc, testCode } from "./print-helpers.ts";

test.use({ storageState: STAFF_STATE });
// The job screen loads several RPCs; a cold dev server can take a while.
test.describe.configure({ timeout: 120_000 });

/**
 * Issuing material by board, not by pallet (the owner, 2026-12-16): a board's stock is one,
 * whichever pallets it sits on; boards show as their size in inches; one issue can take
 * several boards; and a board other than the job's is a substitute the job is costed with.
 */

/** A 30 x 60 inch ZZ board part with pallets of the given quantities in stock. */
async function board(request: APIRequestContext, grade: string, pallets: ReadonlyArray<number>) {
  const material = await rpc<{ id: number }>(request, "createMaterial", {
    grade,
    description: "ZZ e2e issue board",
  });
  const part = await rpc<{ id: number; partNo: string }>(request, "createPart", {
    kind: "board",
    materialId: material.id,
    deckle16ths: 480,
    chop16ths: 960,
    sheetCost: 1.25,
  });
  for (const quantity of pallets) {
    await rpc(request, "adjustStock", {
      confirmSharedStock: true,
      partId: part.id,
      quantityDelta: quantity,
      reasonText: "ZZ e2e board",
    });
  }
  return part;
}

test("issues two boards at once from their stock, one as a substitute", async ({
  page,
  request,
}) => {
  const code = testCode();
  // The job's board on two pallets, and another board to stand in for it.
  const own = await board(request, `${code}A`, [300, 100]);
  const other = await board(request, `${code}S`, [200]);
  // 1,000 boxes two up: 500 sheets.
  const { woNo } = await newJob(request, { stockBoardPartId: own.id, numberOutDeckle: 2 });

  await page.goto(`/production/${woNo}`);
  await expect(page.getByRole("heading", { name: `Job ${woNo}` })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByText("Loading…", { exact: true })).toBeHidden({ timeout: 30_000 });
  await page.getByRole("button", { name: "Issue material" }).first().click();
  const issue = page.getByRole("dialog", { name: "Issue material" });

  // No pallet to choose. The job's board is the first line, in inches, with all its stock.
  await expect(issue.getByRole("spinbutton", { name: /pallet/i })).toHaveCount(0);
  await expect(issue.getByRole("combobox", { name: "Board 1" })).toContainText("30 × 60 in");
  await expect(issue.getByText("400 available")).toBeVisible();
  await expect(issue.getByRole("spinbutton", { name: "Sheets 1" })).toHaveValue("400");
  await expect(issue.getByRole("button", { name: /30 × 60 in/, pressed: true })).toBeVisible();
  await expect(issue.getByText("Substitute", { exact: true })).toHaveCount(0);

  // More than one pallet holds: 350 comes off both.
  await issue.getByRole("spinbutton", { name: "Sheets 1" }).fill("350");

  // A second board: not the job's, so a substitute, said on its line.
  await issue.getByRole("button", { name: "Add board" }).click();
  await expect(issue.getByRole("spinbutton", { name: "Sheets 2" })).toHaveValue("150");
  await issue.getByRole("combobox", { name: "Board 2" }).click();
  await page.getByRole("option", { name: new RegExp(other.partNo) }).click();
  await expect(issue.getByText("Substitute", { exact: true })).toBeVisible();
  await expect(issue.getByText("the job is costed with this board")).toBeVisible();

  await issue.getByRole("button", { name: "Issue", exact: true }).click();
  await expect(issue).toBeHidden();
  await expect(
    page.getByText(/500\s*sheets needed\s*·\s*500\s*issued\s*·\s*all issued/),
  ).toBeVisible();
  const issues = page.getByRole("table").filter({ hasText: own.partNo });
  await expect(issues).toContainText("30 × 60 in");
  await expect(issues).toContainText("Substitute");

  const job = await rpc<{
    materialIssues: ReadonlyArray<{ partId: number; quantity: number; substitute: boolean }>;
  }>(request, "getWorksOrder", { woNo });
  const ofPart = (partId: number) => job.materialIssues.filter((i) => i.partId === partId);
  // The job's board came off both its pallets; the other board went as a substitute.
  expect(ofPart(own.id).map((i) => i.quantity)).toEqual(expect.arrayContaining([300, 50]));
  expect(ofPart(own.id).every((i) => !i.substitute)).toBe(true);
  expect(ofPart(other.id)).toEqual([expect.objectContaining({ quantity: 150, substitute: true })]);
});
