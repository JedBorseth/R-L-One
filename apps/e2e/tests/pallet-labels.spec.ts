import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { downloadPdf, pdfSaying, squashed } from "./pdf-text.ts";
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
  const [, second] = receipt.palletIds;
  await stubPrint(page);
  await page.goto(`/production/${woNo}`);
  await page.getByRole("link", { name: "Print labels" }).click();

  await expect(page).toHaveURL(new RegExp(`/production/${woNo}/labels$`));
  await expect(page.getByRole("heading", { name: `Pallet labels for job ${woNo}` })).toBeVisible();
  // Each label prints on its own US Letter page (612 x 792 points), for office printers.
  const labels = await downloadPdf(page);
  expect(labels.pages).toHaveLength(2);
  expect(labels.sizes).toEqual([
    [612, 792],
    [612, 792],
  ]);
  const label = squashed(labels.pages[0] ?? "");
  expect(label).toContain(squashed(`ZZ Print ${code}`));
  expect(label).toContain(`PO-${code}`);
  expect(label).toContain(String(woNo));
  expect(label).toContain("QUANTITYONPALLET250");
  expect(label).toContain("PALLET1of2");
  expect(label).toContain(squashed("465 × 318 × 267 mm"));
  expect(squashed(labels.pages[1] ?? "")).toContain("QUANTITYONPALLET150");

  // Leave the second pallet out and print two copies of the first.
  await page.getByRole("checkbox", { name: new RegExp(`Pallet ${second}`) }).click();
  await page.getByRole("spinbutton", { name: "Copies of each" }).fill("2");
  await expect
    .poll(async () =>
      (await downloadPdf(page)).pages.map((p) => squashed(p).includes("QUANTITYONPALLET250")),
    )
    .toEqual([true, true]);
  await page.getByRole("button", { name: "Print 2 labels" }).click();
  expect(await printCount(page)).toBe(1);
});

test("prints blind labels without RL Packaging's logo or its own references", async ({
  page,
  request,
}) => {
  const { code, woNo } = await newJob(request);
  await rpc(request, "bookToStock", { woNo, quantity: 250 });
  await stubPrint(page);
  await page.goto(`/production/${woNo}/labels`);
  const before = await downloadPdf(page);
  expect(before.text).toMatch(/\bJOB\b/);
  expect(before.text).toContain(String(woNo));

  await page.getByRole("checkbox", { name: "Blind (no RL Packaging)" }).click();
  await expect(page).toHaveURL(/blind=true/);
  const blindText = async () => {
    await expect
      .poll(async () => (await downloadPdf(page)).text, { timeout: 30_000 })
      .not.toContain(String(woNo));
    return (await downloadPdf(page)).text;
  };
  const blind = await blindText();
  for (const field of ["JOB", "ORDER", "ITEM"]) {
    expect(blind).not.toMatch(new RegExp(`\\b${field}\\b`));
  }
  expect(blind).not.toMatch(/R&L|RL Packaging/);
  // The customer's own details and the quantity stay.
  expect(squashed(blind)).toContain(squashed(`ZZ Print ${code}`));
  expect(squashed(blind)).toContain(`PO-${code}`);
  expect(squashed(blind)).toContain("QUANTITYONPALLET250");

  // The choice survives a reload, so a blind run can be reprinted from its link.
  await page.reload();
  expect(squashed(await blindText())).toContain(squashed(`ZZ Print ${code}`));
  await page.getByRole("button", { name: "Print 1 label" }).click();
  expect(await printCount(page)).toBe(1);
});

test("prints supplier labels, and labels with a blank address to write in", async ({
  page,
  request,
}) => {
  const { code, woNo } = await newJob(request);
  await rpc(request, "bookToStock", { woNo, quantity: 250 });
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
  const before = await downloadPdf(page);
  expect(squashed(before.text)).toContain(squashed(`ZZ Print ${code}`));
  expect(before.text).not.toMatch(/\bSUPPLIER\b/);
  // The ruled line to write an address on is captioned "DELIVER TO".
  expect(before.text).not.toContain("DELIVER TO");

  await page.getByRole("combobox", { name: "Supplier label" }).click();
  await page.getByRole("option", { name: `PO ${po.poNo} · ZZ Supplier ${supplier}` }).click();
  await expect(page).toHaveURL(new RegExp(`supplier=${po.poNo}`));
  const supplied = await pdfSaying(page, `SUPPLIER ZZ Supplier ${supplier}`);
  expect(squashed(supplied.text)).toContain(`R&LPO${po.poNo}`);

  await page.getByRole("checkbox", { name: "Blank address", exact: true }).click();
  await expect(page).toHaveURL(/blankAddress=true/);
  const blank = await pdfSaying(page, "DELIVER TO");
  // The customer PO and the quantity stay, and the label still fits its one page.
  expect(blank.pages).toHaveLength(1);
  expect(squashed(blank.text)).toContain(`PO-${code}`);
  expect(squashed(blank.text)).toContain("QUANTITYONPALLET250");

  // Both options survive a reload, so the run can be reprinted from its link.
  await page.reload();
  const reloaded = await pdfSaying(page, "DELIVER TO");
  expect(squashed(reloaded.text)).toContain(squashed(`SUPPLIER ZZ Supplier ${supplier}`));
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
