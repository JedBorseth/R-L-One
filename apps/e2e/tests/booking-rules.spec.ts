import { expect, test } from "./fixtures.ts";
import { boardJob, openJob, openOnJob } from "./jobs.ts";
import { closeWith } from "./records.ts";
import { choose, openDialog, press, rowWith, says } from "./screen.ts";
import { shipLine } from "./shipping-helpers.ts";

// The job screen loads several RPCs; a cold dev server can take a while.
test.describe.configure({ timeout: 120_000 });

test("issues board before booking, books with an operator and reason, and frees the overs", async ({
  page,
  rpc,
}) => {
  const { code, woNo, lineId, machineCode, sheetNo, operatorCode, operator } = await boardJob(
    rpc,
    "ZZ Bookings",
  );
  await openJob(page, woNo);

  // No booking until the board is issued.
  const notice = page.getByRole("status").filter({ hasText: "Board has not been issued" });
  await expect(notice).toBeVisible();
  const issue = await openDialog(notice, "Issue material");
  await expect(issue.getByRole("heading", { name: "Issue material" })).toBeVisible();
  // The spec's stock sheet is the first line, by its size in inches, from its stock as one.
  await expect(issue.getByRole("combobox", { name: "Board 1" })).toContainText("30 × 60 in");
  await expect(issue.getByText("Job's board")).toBeVisible();
  await issue.getByRole("spinbutton", { name: "Sheets 1" }).fill("120");
  await issue.getByRole("spinbutton", { name: "Damaged" }).fill("3");
  await issue.getByRole("spinbutton", { name: "Short" }).fill("2");
  await issue.getByRole("textbox", { name: "Notes" }).fill("ZZ crushed corner");
  await press(issue, "Issue", { exact: true });
  await expect(issue).toBeHidden();
  await expect(notice).toBeHidden();
  const issues = page.getByRole("table").filter({ hasText: sheetNo });
  await says(issues, "120", "ZZ crushed corner");

  // Every booking names the operator; a waste reason is offered once there is scrap.
  const book = await openOnJob(page, "Book production");
  await book.getByRole("spinbutton", { name: "Good" }).fill("100");
  await book.getByRole("spinbutton", { name: "Scrap" }).fill("4");
  await choose(book, "Waste reason", "Damaged by R&L");
  await expect(book.getByRole("button", { name: "Book" })).toBeDisabled();
  await choose(book, "Operator", operator);

  // The good quantity reaches the plan on the last operation, so booking it completes the job
  // and puts its finished stock in with the same Book.
  const stock = book.getByRole("region", { name: "Into stock" });
  await expect(stock.getByRole("spinbutton", { name: "Quantity to stock" })).toHaveValue("100");
  // Six more than the machine made needs a reason.
  await stock.getByRole("spinbutton", { name: "Quantity to stock" }).fill("106");
  await stock.getByRole("textbox", { name: "Reason" }).fill("ZZ overs counted on the pallet");
  await press(book, "Book", { exact: true });
  await expect(book).toBeHidden();
  await expect(page.getByRole("heading", { name: `Job ${woNo}` })).toContainText("Complete");
  const booking = rowWith(page, machineCode).filter({ hasText: operatorCode }).first();
  await says(booking, "Waste: RL", operatorCode);
  await expect(page.getByRole("table").filter({ hasText: "106" }).first()).toBeVisible();

  // The order still needs its 100, so there is nothing to close out yet.
  const leftover = page.getByRole("status").filter({ hasText: "still on the job's pallets" });
  await expect(leftover).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Close out" })).toHaveCount(0);

  // Once they have shipped, the 6 over are anybody's: there is nothing to close out.
  await shipLine(rpc, code, lineId, 100);
  await openJob(page, woNo);
  await expect(page.getByRole("heading", { name: "Leftover stock" })).toBeVisible();
  await expect(page.getByRole("cell", { name: "Stock", exact: true }).first()).toBeVisible();
  await expect(page.getByText(/written off to waste/)).toHaveCount(0);
  await expect(leftover).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Close out" })).toHaveCount(0);
});

test("completing a job still open after its order shipped writes its overs off by default", async ({
  page,
  rpc,
}) => {
  const { code, woNo, lineId, palletId } = await boardJob(rpc, "ZZ Bookings");
  await rpc.issueMaterial({ woNo, palletId, quantity: 120 });
  await rpc.bookToStock({ woNo, quantity: 106, reason: "ZZ overs counted on the pallet" });
  await shipLine(rpc, code, lineId, 100);
  await openJob(page, woNo);
  const shipped = page.getByRole("status").filter({ hasText: "has shipped in full" });
  const complete = await openDialog(shipped, "Complete job");
  await expect(complete.getByRole("heading", { name: "Complete job" })).toBeVisible();
  await expect(complete).toContainText("6 finished pieces on the job's pallets are more than");
  await expect(complete.getByRole("radio", { name: "Write off to waste" })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await closeWith(complete, "Complete job");
  await expect(shipped).toBeHidden();
  await expect(page.getByRole("heading", { name: "Leftover stock" })).toBeVisible();
  await expect(page.getByText(/\$\d.*written off to waste, charged to the order/)).toBeVisible();
  await expect(page.getByRole("cell", { name: "Written off" }).first()).toBeVisible();
});
