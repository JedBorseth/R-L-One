import { type APIRequestContext, expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { boardName, newJob, rpc, testCode } from "./print-helpers.ts";

test.use({ storageState: STAFF_STATE });
// The job screen loads several RPCs; a cold dev server can take a while.
test.describe.configure({ timeout: 120_000 });

/**
 * Issuing material by board, not by pallet (the owner, 2026-12-16): a board's stock is one,
 * whichever pallets it sits on; boards show as their size in inches; one issue can take
 * several boards; and a board other than the job's is a substitute the job is costed with.
 * Stock board goes out with 5% more than the job needs unless another percent, up to 10, is
 * chosen (Mike, 2026-12-17; docs/departures.md, "Stock board is issued with an
 * overage"). Each board says how many out of a sheet and the % of the sheet used.
 */

/** A ZZ board part, 30 x 60 inches unless said, with pallets of the given quantities in stock. */
async function board(
  request: APIRequestContext,
  grade: string,
  pallets: ReadonlyArray<number>,
  [deckle16ths, chop16ths]: readonly [number, number] = [480, 960],
) {
  const material = await rpc<{ id: number }>(request, "createMaterial", {
    grade,
    description: "ZZ e2e issue board",
  });
  const part = await rpc<{ id: number; partNo: string }>(request, "createPart", {
    kind: "board",
    materialId: material.id,
    deckle16ths,
    chop16ths,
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

  // The job's board is the first line, in inches, with all its stock.
  await expect(issue.getByRole("combobox", { name: "Board 1" })).toContainText("30 × 60 in");
  await expect(issue.getByText("400 available")).toBeVisible();
  await expect(issue.getByRole("spinbutton", { name: "Sheets 1" })).toHaveValue("400");
  await expect(issue.getByRole("button", { name: /30 × 60 in/, pressed: true })).toBeVisible();
  await expect(issue.getByText("Substitute", { exact: true })).toHaveCount(0);

  // Exactly what the job needs: no stock board overage this time.
  await expect(issue.getByText(/500\s*needed \+ 5% =\s*525\s*sheets/)).toBeVisible();
  await issue.getByRole("button", { name: "None", exact: true }).click();
  await expect(issue.getByText(/500\s*sheets needed\s*·\s*0\s*issued/)).toBeVisible();

  // More than one pallet holds: 350 comes off both.
  await issue.getByRole("spinbutton", { name: "Sheets 1" }).fill("350");

  // A second board: not the job's, so a substitute, said on its line.
  await issue.getByRole("button", { name: "Add board" }).click();
  await expect(issue.getByRole("spinbutton", { name: "Sheets 2" })).toHaveValue("150");
  await issue.getByRole("combobox", { name: "Board 2" }).click();
  await page.getByRole("option", { name: boardName(other.partNo) }).click();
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
});

test("issues stock board with 5% more by default, added once over part issues", async ({
  page,
  request,
}) => {
  const code = testCode();
  const own = await board(request, `${code}O`, [1000]);
  // 1,000 boxes two up: 500 sheets; stock board goes out with 5% more, 525.
  const { woNo } = await newJob(request, { stockBoardPartId: own.id, numberOutDeckle: 2 });

  const openIssue = async () => {
    await page.getByRole("button", { name: "Issue material" }).first().click();
    return page.getByRole("dialog", { name: "Issue material" });
  };
  await page.goto(`/production/${woNo}`);
  await expect(page.getByRole("heading", { name: `Job ${woNo}` })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByText("Loading…", { exact: true })).toBeHidden({ timeout: 30_000 });

  let issue = await openIssue();
  await expect(issue.getByText(/500\s*needed \+ 5% =\s*525\s*sheets/)).toBeVisible();
  await expect(issue.getByRole("button", { name: "5%", exact: true, pressed: true })).toBeVisible();
  await expect(issue.getByRole("textbox", { name: "Extra percent" })).toHaveValue("5");
  await expect(issue.getByText("25 extra sheets", { exact: false })).toBeVisible();
  await expect(issue.getByRole("spinbutton", { name: "Sheets 1" })).toHaveValue("525");
  // Part of it now: the overage is not added again on the rest.
  await issue.getByRole("spinbutton", { name: "Sheets 1" }).fill("300");
  await issue.getByRole("button", { name: "Issue", exact: true }).click();
  await expect(issue).toBeHidden();
  await expect(
    page.getByText(/525\s*sheets\s*·\s*300\s*issued\s*·\s*225\s*to issue/),
  ).toBeVisible();

  issue = await openIssue();
  await expect(issue.getByRole("spinbutton", { name: "Sheets 1" })).toHaveValue("225");
  await issue.getByRole("button", { name: "Issue", exact: true }).click();
  await expect(issue).toBeHidden();
  // Issued up to the overage: all issued, not over.
  await expect(page.getByText(/525\s*sheets\s*·\s*525\s*issued\s*·\s*all issued/)).toBeVisible();
  await expect(page.getByText(/\d+\s*over$/)).toHaveCount(0);
});

test("issues what stock there is when it is short of the overage, and says so", async ({
  page,
  request,
}) => {
  const code = testCode();
  const own = await board(request, `${code}T`, [510]);
  const { woNo } = await newJob(request, { stockBoardPartId: own.id, numberOutDeckle: 2 });

  await page.goto(`/production/${woNo}`);
  await expect(page.getByRole("heading", { name: `Job ${woNo}` })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByText("Loading…", { exact: true })).toBeHidden({ timeout: 30_000 });
  await page.getByRole("button", { name: "Issue material" }).first().click();
  const issue = page.getByRole("dialog", { name: "Issue material" });
  // 525 wanted, 510 there: the line takes all of it and says how many short.
  await expect(issue.getByRole("spinbutton", { name: "Sheets 1" })).toHaveValue("510");
  await expect(
    issue.getByText(/15\s*short of the\s*525\s*to issue with the overage/),
  ).toBeVisible();
  // Without the overage, 500 is enough.
  await issue.getByRole("button", { name: "None", exact: true }).click();
  await expect(issue.getByRole("spinbutton", { name: "Sheets 1" })).toHaveValue("500");
  await expect(issue.getByText(/short of the/)).toHaveCount(0);
  await issue.getByRole("button", { name: "Issue", exact: true }).click();
  await expect(issue).toBeHidden();
  await expect(
    page.getByText(/500\s*sheets needed\s*·\s*500\s*issued\s*·\s*all issued/),
  ).toBeVisible();
});

test("replaces the sheets when typed as the stock arrives, and does not add to them", async ({
  page,
  request,
}) => {
  const code = testCode();
  const own = await board(request, `${code}A`, [300]);
  const { woNo } = await newJob(request, { stockBoardPartId: own.id, numberOutDeckle: 2 });
  let arrive = () => {};
  const stock = new Promise<void>((resolve) => {
    arrive = resolve;
  });
  await page.route(/\/rpc\/?(\?.*)?$/, async (route) => {
    if (route.request().postData()?.includes('"listPallets"')) await stock;
    await route.continue();
  });

  await page.goto(`/production/${woNo}`);
  await page.getByRole("button", { name: "Issue material" }).first().click({ timeout: 30_000 });
  const issue = page.getByRole("dialog", { name: "Issue material" });
  const sheets = issue.getByRole("spinbutton", { name: "Sheets 1" });
  // All 525 to issue until the stock is known, then the 300 there are.
  await expect(sheets).toHaveValue("525");
  await sheets.selectText();
  arrive();
  await expect(sheets).toHaveValue("300");
  await page.keyboard.type("200");
  await expect(sheets).toHaveValue("200");
});

test("issues up to 10% more, and the job remembers the percent chosen", async ({
  page,
  request,
}) => {
  const code = testCode();
  const own = await board(request, `${code}P`, [1000]);
  const { woNo } = await newJob(request, { stockBoardPartId: own.id, numberOutDeckle: 2 });

  await page.goto(`/production/${woNo}`);
  await expect(page.getByRole("heading", { name: `Job ${woNo}` })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByText("Loading…", { exact: true })).toBeHidden({ timeout: 30_000 });
  await page.getByRole("button", { name: "Issue material" }).first().click();
  const issue = page.getByRole("dialog", { name: "Issue material" });
  const sheets = issue.getByRole("spinbutton", { name: "Sheets 1" });
  const percent = issue.getByRole("textbox", { name: "Extra percent" });
  await expect(sheets).toHaveValue("525");
  await issue.getByRole("button", { name: "10%", exact: true }).click();
  await expect(sheets).toHaveValue("550");

  // More than 10% is refused as it is typed, and nothing is issued.
  await percent.fill("12");
  await expect(issue.getByText("Enter a percent from 0 to 10.")).toBeVisible();
  await issue.getByRole("button", { name: "Issue", exact: true }).click();
  await expect(issue).toBeVisible();

  await percent.fill("7.5");
  await expect(sheets).toHaveValue("538");
  // The sheets typed stay as typed, whatever the percent.
  await sheets.fill("300");
  await percent.fill("8");
  await expect(sheets).toHaveValue("300");
  await issue.getByRole("button", { name: "Issue", exact: true }).click();
  await expect(issue).toBeHidden();
  await expect(
    page.getByText(/500\s*needed \+ 8% =\s*540\s*sheets\s*·\s*300\s*issued\s*·\s*240\s*to issue/),
  ).toBeVisible();

  await page.getByRole("button", { name: "Issue material" }).first().click();
  await expect(percent).toHaveValue("8");
  await expect(sheets).toHaveValue("240");
});

test("shows how many out of each board and the % of the sheet used", async ({ page, request }) => {
  const code = testCode();
  // A 23.5 x 63.875 inch blank: one out of a 24 x 64 inch sheet, two out of a 48 x 64 inch one.
  const own = await board(request, `${code}U`, [2000], [384, 1024]);
  const two = await board(request, `${code}V`, [2000], [768, 1024]);
  const small = await board(request, `${code}W`, [2000], [320, 640]);
  const { woNo } = await newJob(request, { stockBoardPartId: own.id });

  await page.goto(`/production/${woNo}`);
  await expect(page.getByRole("heading", { name: `Job ${woNo}` })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByText("Loading…", { exact: true })).toBeHidden({ timeout: 30_000 });
  await page.getByRole("button", { name: "Issue material" }).first().click();
  const issue = page.getByRole("dialog", { name: "Issue material" });
  const sheets = issue.getByRole("spinbutton", { name: "Sheets 1" });
  const use = issue.getByTestId("board-use-1");

  // The job's own board, on its line and its quick pick.
  await expect(use).toContainText("1 out · 97.7% of sheet used · 1,050 sheets for the whole job");
  await expect(issue.getByRole("button", { name: /24 × 64 in/, pressed: true })).toContainText(
    "1 out · 97.7% used",
  );
  await expect(sheets).toHaveValue("1050");

  // Two out: half the sheets, filled in for that board, and what the job will still count.
  await issue.getByRole("combobox", { name: "Board 1" }).click();
  await expect(page.getByRole("option", { name: boardName(two.partNo) })).toContainText(
    "2 out · 97.7% of sheet used",
  );
  await expect(page.getByRole("option", { name: boardName(small.partNo) })).toContainText(
    "Blank doesn't fit this sheet",
  );
  await page.getByRole("option", { name: boardName(two.partNo) }).click();
  await expect(use).toContainText("2 out · 97.7% of sheet used · 525 sheets for the whole job");
  await expect(sheets).toHaveValue("525");
  await expect(issue.getByText(/The job counts 1,050 of its own sheets/)).toBeVisible();

  // A sheet the blank does not fit gets no number out and no suggested sheets.
  await issue.getByRole("combobox", { name: "Board 1" }).click();
  await page.getByRole("option", { name: boardName(small.partNo) }).click();
  await expect(use).toHaveText("Blank doesn't fit this sheet");
  await expect(sheets).toHaveValue("");
});
