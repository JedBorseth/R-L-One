import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { createTestMachine, newJob, rpc } from "./print-helpers.ts";

/**
 * The old system's Booking screen, as staff's printed instructions describe it: the booked
 * quantity, the pallet breakdown as a table that must add up to it, the operator, Operation
 * complete, pallet labels, the warehouse and stock location, and one button that books the
 * last step and puts the goods into stock.
 */
test.use({ storageState: STAFF_STATE });
// The job screen loads several RPCs; a cold dev server can take a while.
test.describe.configure({ timeout: 120_000 });

interface Job {
  readonly status: string;
  readonly bookedToStockQty: number;
  readonly pallets: ReadonlyArray<{ readonly producedQty: number }>;
}

test("books the last step and its goods into stock in one go, on a two-line pallet breakdown", async ({
  page,
  request,
}) => {
  // An order for 1,000 whose spec puts 250 on a pallet, on one machine.
  const { code, woNo } = await newJob(request);
  const operator = `ZZ Operator ${code}`;
  await rpc(request, "upsertReferenceCode", {
    kind: "operator",
    code: `ZZOP${code.slice(-4)}`,
    description: operator,
  });
  // Two warehouses, so the one chosen is not the default (the first warehouse there is
  // becomes the default, and a pallet in the default one is saved with none).
  for (const suffix of ["A", "B"]) {
    await rpc(request, "upsertReferenceCode", {
      kind: "warehouse",
      code: `ZZW${code.slice(-4)}${suffix}`,
      description: `ZZ Warehouse ${code} ${suffix}`,
    });
  }
  const warehouseCode = `ZZW${code.slice(-4)}B`;
  const warehouse = `ZZ Warehouse ${code} B`;

  await page.goto(`/production/${woNo}`);
  await expect(page.getByRole("heading", { name: `Job ${woNo}` })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByText("Loading…", { exact: true })).toBeHidden({ timeout: 30_000 });

  await page.getByRole("button", { name: "Book production" }).first().click();
  const book = page.getByRole("dialog", { name: "Book production" });
  await book.getByRole("combobox", { name: "Operator" }).click();
  await page.getByRole("option", { name: operator }).click();
  await book.getByRole("spinbutton", { name: "Good" }).fill("1000");
  // A full booking: Operation complete stays ticked, so the goods go into stock with it.
  await expect(book.getByRole("checkbox", { name: "Operation complete" })).toBeChecked();
  const stock = book.getByRole("region", { name: "Into stock" });
  await expect(stock.getByRole("spinbutton", { name: "Quantity to stock" })).toHaveValue("1000");

  // The pallet breakdown starts at full pallets of the spec's 250: one line of 4 × 250.
  const pallets = (line: number) =>
    stock.getByRole("spinbutton", { name: `No. pallets, line ${line}`, exact: true });
  const each = (line: number) =>
    stock.getByRole("spinbutton", { name: `Qty per pallet, line ${line}`, exact: true });
  const total = stock.getByTestId("pallet-total");
  await expect(pallets(1)).toHaveValue("4");
  await expect(each(1)).toHaveValue("250");
  await expect(total).toContainText("1,000 of 1,000");

  // Three full pallets: the total no longer matches, and nothing is booked until it does.
  await pallets(1).fill("3");
  await expect(total).toContainText("750 of 1,000");
  await book.getByRole("button", { name: "Book", exact: true }).click();
  await expect(book.getByRole("alert")).toContainText("The pallets add up to 750, not 1,000");

  // The rest on a second line: two pallets of 125.
  await stock.getByRole("button", { name: "Add line" }).click();
  await expect(pallets(2)).toHaveValue("1");
  await expect(each(2)).toHaveValue("250");
  await pallets(2).fill("2");
  await each(2).fill("125");
  await expect(total).toContainText("5 pallets");
  await expect(total).toContainText("1,000 of 1,000");

  // The last of the job: the last-off check, and a reason for five pallets where four would do.
  await stock.getByRole("textbox", { name: "Last-off checked by" }).fill("ZZ");
  await stock.getByRole("textbox", { name: "Reason" }).fill("ZZ split the last pallet");

  // Into the chosen warehouse, with pallet labels.
  await stock.getByRole("combobox", { name: "Warehouse" }).click();
  await page.getByRole("option", { name: warehouse }).click();
  const labels = stock.getByRole("checkbox", { name: "Print pallet labels" });
  if (!(await labels.isChecked())) await labels.click();

  // One press books both, then opens the labels for the pallets it made.
  await book.getByRole("button", { name: "Book", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/production/${woNo}/labels`), { timeout: 30_000 });

  const job = await rpc<Job>(request, "getWorksOrder", { woNo });
  expect(job.status).toBe("complete");
  expect(job.bookedToStockQty).toBe(1000);
  expect(job.pallets.map((p) => p.producedQty)).toEqual([250, 250, 250, 125, 125]);
  const inStock = await rpc<ReadonlyArray<{ warehouseCode: string | null }>>(
    request,
    "listPallets",
    { worksOrderNo: woNo },
  );
  expect(inStock).toHaveLength(5);
  expect(inStock.every((p) => p.warehouseCode === warehouseCode)).toBe(true);
});

test("books the steps run together with the last one in the same go", async ({ page, request }) => {
  const { code, woNo } = await newJob(request);
  const second = await createTestMachine(request, { description: "ZZ in-line gluer" });
  await rpc(request, "addJobOperation", { woNo, seq: 20, machineCode: second });
  const operator = `ZZ Operator ${code}`;
  await rpc(request, "upsertReferenceCode", {
    kind: "operator",
    code: `ZZOP${code.slice(-4)}`,
    description: operator,
  });
  await page.goto(`/production/${woNo}`);
  await page.getByRole("button", { name: "Book production" }).first().click({ timeout: 30_000 });
  const book = page.getByRole("dialog", { name: "Book production" });
  // The first step has none before it to run with.
  const together = book.getByRole("group", { name: "Run together with it" });
  await expect(together).toHaveCount(0);
  await book.getByRole("combobox", { name: "Operation" }).click();
  await page.getByRole("option", { name: new RegExp(`20 · ${second}`) }).click();
  await together.getByRole("checkbox", { name: /^10 · / }).click();
  await book.getByRole("combobox", { name: "Operator" }).click();
  await page.getByRole("option", { name: operator }).click();
  await book.getByRole("spinbutton", { name: "Good" }).fill("1000");
  // The last step's goods go into stock with it: a new item's last-off has no photo, so say why.
  const stock = book.getByRole("region", { name: "Into stock" });
  await stock.getByRole("textbox", { name: "Last-off checked by" }).fill("ZZ");
  await stock.getByRole("textbox", { name: "Reason" }).fill("ZZ photo to follow");
  await book.getByRole("button", { name: "Book", exact: true }).click();
  await expect(book).toBeHidden({ timeout: 30_000 });

  const job = await rpc<{
    status: string;
    operations: ReadonlyArray<{ seq: number; bookedQty: number; completedAt: unknown }>;
  }>(request, "getWorksOrder", { woNo });
  expect(job.operations.map((o) => [o.seq, o.bookedQty])).toEqual([
    [10, 1000],
    [20, 1000],
  ]);
  expect(job.operations.every((o) => o.completedAt !== null)).toBe(true);
});
