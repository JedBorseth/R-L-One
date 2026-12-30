import { readFile } from "node:fs/promises";
import { type Download, expect, type Page, test } from "@playwright/test";
import { pageAs, STAFF_STATE } from "./auth.ts";
import { rpc, testCode } from "./print-helpers.ts";

test.use({ storageState: STAFF_STATE });
test.describe.configure({ timeout: 120_000 });

/** The Exports page, once the browser has drawn its exports (they render after hydration). */
async function openExports(page: Page) {
  await page.goto("/reports/exports");
  await expect(page.getByRole("heading", { name: "Exports", level: 1 })).toBeVisible();
  await expect(page.getByRole("button", { name: "Download Items" })).toBeVisible({
    timeout: 30_000,
  });
}

/** Clicks `button`, waits for the file it saves, and returns its name and text. */
async function download(page: Page, button: string) {
  const saved: Promise<Download> = page.waitForEvent("download");
  await page.getByRole("button", { name: button }).click();
  const file = await saved;
  const csv = await readFile((await file.path()) ?? "", "utf8");
  return { name: file.suggestedFilename(), csv };
}

/** A ZZ customer (or prospect) with one contact. */
async function customerWithContact(
  request: Parameters<typeof rpc>[0],
  fields: { name: string; accountType?: "customer" | "prospect"; email?: string },
) {
  const code = testCode();
  const surname = `Zed${code.slice(-4)}`;
  await rpc(request, "createCustomer", {
    code,
    name: `${fields.name} ${code}`,
    ...(fields.accountType ? { accountType: fields.accountType } : {}),
  });
  await rpc(request, "createContact", {
    customerCode: code,
    surname,
    forename: "Zoë",
    ...(fields.email ? { email: fields.email } : {}),
  });
  return { code, surname };
}

test("PCKs011: exports items one row per quantity break", async ({ page, request }) => {
  const code = testCode();
  await rpc(request, "createCustomer", { code, name: `ZZ Export Items ${code}` });
  // A grade of 100 lb per 1,000 ft² and a 12" x 24" blank: the box weighs 0.2 lb.
  const mill = testCode();
  await rpc(request, "createSupplier", { code: mill, name: `ZZ Mill ${mill}` });
  const grade = await rpc<{ id: number }>(request, "createMaterial", {
    grade: `ZZ ${testCode()} C`,
    description: "ZZ e2e board",
    lbsPerMsf: 100,
  });
  const board = await rpc<{ id: number }>(request, "upsertSupplierMaterial", {
    materialId: grade.id,
    supplierCode: mill,
    bands: [{ fromFt2: 0, toFt2: 99999, pricePerMsf: 100 }],
  });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ export carton",
    supplierMaterialId: board.id,
    blankWidth16ths: 192,
    blankLength16ths: 384,
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo: spec.specNo,
    breaks: [
      { quantity: 500, priceEach: 1.25 },
      { quantity: 1000, priceEach: 1 },
    ],
  });

  await openExports(page);
  await page.getByLabel("Customer", { exact: true }).fill(code);
  // The customer filter applies once typing pauses.
  await page.waitForTimeout(600);
  const { name, csv } = await download(page, "Download Items");
  expect(name).toMatch(/^specifications-\d{4}-\d{2}-\d{2}\.csv$/);
  expect(csv).toContain("Item,Version,Customer code,Customer,Customer ref");
  const rows = csv.split("\r\n").filter((line) => line.startsWith(`${spec.specNo},`));
  expect(rows).toHaveLength(2);
  expect(rows[0]).toContain("ZZ export carton");
  expect(rows[0]).toContain(",500,1.25,");
  // Blank width and length, then the unit weight.
  expect(csv).toContain("Blank length (in),Unit weight (lb),Grade");
  expect(rows[0]).toContain(",12,24,0.2,");
  expect(rows[1]).toContain(",1000,1,");
});

test("SOPs016: exports customer contacts and email addresses only, accents intact", async ({
  page,
  request,
}) => {
  const email = `zz-export-${testCode().toLowerCase()}@example.com`;
  const { code, surname } = await customerWithContact(request, { name: "ZZ Société", email });

  await openExports(page);
  const all = await download(page, "Download Customer contacts");
  expect(all.name).toMatch(/^customer-contacts-\d{4}-\d{2}-\d{2}\.csv$/);
  // A byte-order mark first, so Excel reads the file as UTF-8.
  expect(all.csv.startsWith("﻿")).toBe(true);
  expect(all.csv).toContain(`${code},ZZ Société ${code},Customer`);
  expect(all.csv).toContain(`${surname},Zoë`);

  await page.getByRole("checkbox", { name: "Email addresses only" }).check();
  const emails = await download(page, "Download Customer contacts");
  expect(emails.name).toMatch(/^customer-emails-/);
  expect(emails.csv).toContain(`${code},ZZ Société ${code},Zoë,${surname},${email}`);
});

test("PCKs023: exports supplier contacts", async ({ page, request }) => {
  const code = testCode();
  await rpc(request, "createSupplier", { code, name: `ZZ Export Mill ${code}` });
  await rpc(request, "createSupplierContact", {
    supplierCode: code,
    surname: "Zedsupply",
    isMain: true,
  });

  await openExports(page);
  const { name, csv } = await download(page, "Download Supplier contacts");
  expect(name).toMatch(/^supplier-contacts-\d{4}-\d{2}-\d{2}\.csv$/);
  const row = csv.split("\r\n").find((line) => line.startsWith(`${code},`));
  expect(row).toContain("Zedsupply");
});

test("PCKs027: exports marketing contacts by account type", async ({ page, request }) => {
  const prospect = await customerWithContact(request, {
    name: "ZZ Export Prospect",
    accountType: "prospect",
  });
  const customer = await customerWithContact(request, { name: "ZZ Export Customer" });

  await openExports(page);
  await page.getByRole("combobox", { name: "Account type" }).click();
  await page.getByRole("option", { name: "Prospects only" }).click();
  await expect(page.getByRole("combobox", { name: "Account type" })).toContainText(
    "Prospects only",
  );
  const { name, csv } = await download(page, "Download Marketing campaign");
  expect(name).toMatch(/^marketing-contacts-\d{4}-\d{2}-\d{2}\.csv$/);
  expect(csv).toContain(`${prospect.code},ZZ Export Prospect ${prospect.code},Prospect`);
  expect(csv).not.toContain(`${customer.code},`);
});

test("a staff list downloads the rows it shows as CSV", async ({ page, request }) => {
  const code = testCode();
  await rpc(request, "createCustomer", { code, name: `ZZ Listed, Ltd ${code}` });
  await page.goto(`/customers?q=${code}`);
  const row = page.getByRole("row").filter({ hasText: code });
  await expect(row).toBeVisible({ timeout: 30_000 });
  const saved = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export CSV" }).click();
  const file = await saved;
  expect(file.suggestedFilename()).toMatch(/^customers-\d{4}-\d{2}-\d{2}\.csv$/);
  const csv = await readFile((await file.path()) ?? "", "utf8");
  const lines = csv.replace(/^﻿/, "").trimEnd().split("\r\n");
  // Only the row the search left, with every column, the comma in its name quoted.
  expect(lines).toHaveLength(2);
  expect(lines[0]).toBe(
    "Code,Name,Type,Stage,Rep,Last contact,Next follow-up,Credit,Cash account,Phone,Address,City,Province,Postcode,Country,Status,Added",
  );
  expect(lines[1]).toContain(`${code},"ZZ Listed, Ltd ${code}",Customer`);
});

test("a list without its own toolbar exports what it shows, a cell with two facts as two columns", async ({
  page,
  request,
}) => {
  const code = testCode();
  await rpc(request, "createCustomer", { code, name: `ZZ Complains ${code}` });
  await rpc(request, "createComplaint", {
    customerCode: code,
    reasonCode: "QUALITY",
    notes: "ZZ scuffed, twice",
  });
  await page.goto(`/complaints?customer=${code}`);
  await expect(page.getByRole("row").filter({ hasText: code })).toBeVisible({ timeout: 30_000 });
  const { name, csv } = await download(page, "Export CSV");
  expect(name).toMatch(/^complaints-\d{4}-\d{2}-\d{2}\.csv$/);
  const lines = csv
    .replace(/^\uFEFF/, "")
    .trimEnd()
    .split("\r\n");
  expect(lines).toHaveLength(2);
  expect(lines[0]).toBe(
    "Complaint,Raised,Customer code,Customer,Order,BOL,Reason,Notes,Done about it,Status",
  );
  expect(lines[1]).toContain(`,${code},ZZ Complains ${code},,,`);
  expect(lines[1]).toContain('"ZZ scuffed, twice",,Open');
});

test("the shop floor exports items but not customer contacts", async ({ browser }) => {
  const page = await pageAs(browser, ["shopfloor"]);
  await openExports(page);
  await expect(page.getByRole("button", { name: "Download Customer contacts" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Download Marketing campaign" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Download Supplier contacts" })).toHaveCount(0);
  await page.close();
});
