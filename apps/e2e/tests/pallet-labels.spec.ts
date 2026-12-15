import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import {
  createTestMachine,
  newJob,
  printCount,
  rpc,
  stubPrint,
  testCode,
} from "./print-helpers.ts";

test.use({ storageState: STAFF_STATE });

test("prints a label for each pallet a job made", async ({ page, request }) => {
  const { code, woNo } = await newJob(request);
  const receipt = await rpc<{ palletIds: ReadonlyArray<number> }>(request, "bookToStock", {
    woNo,
    quantity: 400,
    pallets: [{ quantity: 250 }, { quantity: 150 }],
  });
  const [first, second] = receipt.palletIds;
  await stubPrint(page);
  await page.goto(`/production/${woNo}`);
  await page.getByRole("link", { name: "Print labels" }).click();

  await expect(page).toHaveURL(new RegExp(`/production/${woNo}/labels$`));
  await expect(page.getByRole("heading", { name: `Pallet labels for job ${woNo}` })).toBeVisible();
  const label = page.getByRole("article", { name: `Pallet label ${first}` });
  await expect(label).toContainText(`ZZ Print ${code}`);
  await expect(label).toContainText(`PO-${code}`);
  await expect(label).toContainText(String(woNo));
  await expect(label).toContainText("250");
  await expect(label).toContainText(/Pallet\s*1 of 2/);
  await expect(label).toContainText("465 × 318 × 267 mm");
  await expect(label.getByRole("img", { name: "R&L Packaging" })).toBeVisible();
  // No barcode: nothing on the floor scans pallets yet.
  await expect(label.getByRole("img", { name: /^Barcode/ })).toHaveCount(0);
  await expect(page.getByRole("article", { name: `Pallet label ${second}` })).toContainText("150");

  // Leave the second pallet out and print two copies of the first.
  await page.getByRole("checkbox", { name: new RegExp(`Pallet ${second}`) }).click();
  await expect(page.getByRole("article", { name: `Pallet label ${second}` })).toHaveCount(0);
  await page.getByRole("spinbutton", { name: "Copies of each" }).fill("2");
  await expect(page.getByRole("article", { name: `Pallet label ${first}` })).toHaveCount(2);
  await page.getByRole("button", { name: "Print 2 labels" }).click();
  expect(await printCount(page)).toBe(1);

  // Office printers: each label prints on its own US Letter page (612 x 792 points).
  const pdf = (await page.pdf({ preferCSSPageSize: true })).toString("latin1");
  expect(pdf.match(/\/Type\s*\/Page\b/g)).toHaveLength(2);
  expect(pdf).toMatch(/\/MediaBox\s*\[\s*0 0 612 792\s*\]/);
});

test("prints blind labels without RL Packaging's logo or its own references", async ({
  page,
  request,
}) => {
  const { code, woNo } = await newJob(request);
  const receipt = await rpc<{ palletIds: ReadonlyArray<number> }>(request, "bookToStock", {
    woNo,
    quantity: 250,
  });
  const [palletId] = receipt.palletIds;
  await stubPrint(page);
  await page.goto(`/production/${woNo}/labels`);
  const label = page.getByRole("article", { name: `Pallet label ${palletId}` });
  const logo = label.getByRole("img", { name: "R&L Packaging" });
  await expect(logo).toBeVisible();
  await expect(label.getByText("Job", { exact: true })).toBeVisible();

  await page.getByRole("checkbox", { name: "Blind (no RL Packaging)" }).click();
  await expect(page).toHaveURL(/blind=true/);
  await expect(logo).toHaveCount(0);
  await expect(label).not.toContainText(String(woNo));
  for (const field of ["Job", "Order", "Item"]) {
    await expect(label.getByText(field, { exact: true })).toHaveCount(0);
  }
  // The customer's own details and the quantity stay.
  await expect(label).toContainText(`ZZ Print ${code}`);
  await expect(label).toContainText(`PO-${code}`);
  await expect(label).toContainText("250");

  // The choice survives a reload, so a blind run can be reprinted from its link.
  await page.reload();
  await expect(label).toContainText(`ZZ Print ${code}`);
  await expect(logo).toHaveCount(0);
  await page.getByRole("button", { name: "Print 1 label" }).click();
  expect(await printCount(page)).toBe(1);
});

test("prints supplier labels, and labels with a blank address to write in", async ({
  page,
  request,
}) => {
  const { code, woNo } = await newJob(request);
  const receipt = await rpc<{ palletIds: ReadonlyArray<number> }>(request, "bookToStock", {
    woNo,
    quantity: 250,
  });
  const [palletId] = receipt.palletIds;
  // A supplier prints the job's sheets on an outwork PO.
  const supplier = testCode();
  await rpc(request, "createSupplier", { code: supplier, name: `ZZ Supplier ${supplier}` });
  const machineCode = await createTestMachine(request, { description: "ZZ test printer" });
  const step = await rpc<{ id: number }>(request, "addJobOperation", {
    woNo,
    seq: 20,
    machineCode,
  });
  const po = await rpc<{ poNo: number }>(request, "raiseOutworkOrder", {
    operationId: step.id,
    outsideProcessCode: "PRINT",
    supplierCode: supplier,
    quantity: 1000,
    price: 0.1,
    dueOn: businessDaysFromToday(5),
  });
  await stubPrint(page);
  await page.goto(`/production/${woNo}/labels`);
  const label = page.getByRole("article", { name: `Pallet label ${palletId}` });
  await expect(label).toContainText(`ZZ Print ${code}`);
  await expect(label.getByText("Supplier", { exact: true })).toHaveCount(0);

  await page.getByRole("combobox", { name: "Supplier label" }).click();
  await page.getByRole("option", { name: `PO ${po.poNo} · ZZ Supplier ${supplier}` }).click();
  await expect(page).toHaveURL(new RegExp(`supplier=${po.poNo}`));
  await expect(label.getByText("Supplier", { exact: true })).toBeVisible();
  await expect(label.getByText("R&L PO", { exact: true })).toBeVisible();
  await expect(label).toContainText(`ZZ Supplier ${supplier}`);
  await expect(label).toContainText(String(po.poNo));

  const lines = label.getByRole("region", { name: "Delivery address to write in" });
  await expect(lines).toHaveCount(0);
  await page.getByRole("checkbox", { name: "Blank address", exact: true }).click();
  await expect(page).toHaveURL(/blankAddress=true/);
  await expect(lines).toBeVisible();
  // The customer PO and the quantity stay; nothing is pushed off the bottom of the label.
  await expect(label).toContainText(`PO-${code}`);
  await expect(label).toContainText("250");
  const overflow = await label.evaluate((el) => {
    const bottom = el.getBoundingClientRect().bottom;
    return (
      Math.max(...[...el.querySelectorAll("*")].map((c) => c.getBoundingClientRect().bottom)) -
      bottom
    );
  });
  expect(overflow).toBeLessThanOrEqual(0.5);

  // Both options survive a reload, so the run can be reprinted from its link.
  await page.reload();
  await expect(lines).toBeVisible();
  await expect(label).toContainText(`ZZ Supplier ${supplier}`);
  await page.getByRole("button", { name: "Print 1 label" }).click();
  expect(await printCount(page)).toBe(1);
});

test("says when a job has no pallets to label", async ({ page, request }) => {
  const { woNo } = await newJob(request);
  await page.goto(`/production/${woNo}`);
  await expect(page.getByRole("heading", { name: `Job ${woNo}` })).toBeVisible();
  await expect(page.getByRole("link", { name: "Print labels" })).toHaveCount(0);
  await page.goto(`/production/${woNo}/labels`);
  await expect(page.getByText(/has not put any stock on pallets yet/)).toBeVisible();
});
