import { expect, type Locator, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { downloadPdf } from "./pdf-text.ts";
import { newJob, rpc } from "./print-helpers.ts";
import { restFollows } from "./shipping-helpers.ts";

test.use({ storageState: STAFF_STATE });
test.describe.configure({ timeout: 120_000 });

async function choose(page: Page, scope: Locator, label: string, option: string) {
  await scope.getByRole("combobox", { name: label, exact: true }).click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

type Ready = { salesOrderLineId: number; orderNo: number; lineNo: number };

test("a customer's delivery terms go onto its shipment, which can go another way", async ({
  page,
}) => {
  const { code, woNo } = await newJob(page.request);
  await rpc(page.request, "bookToStock", { woNo, quantity: 400 });

  // The customer takes deliveries between set times and wants a call first.
  await page.goto(`/customers/${code}?tab=details`);
  await page.getByRole("button", { name: "Edit" }).click();
  const sheet = page.getByRole("dialog", { name: /^Edit / });
  await expect(sheet.getByRole("combobox", { name: "Delivery method" })).toContainText("Our truck");
  await choose(page, sheet, "Delivery window", "Between set times");
  await sheet.getByLabel("From", { exact: true }).fill("07:00");
  await sheet.getByLabel("To", { exact: true }).fill("06:00");
  await expect(sheet.getByText("Give a start and an end, the end after the start.")).toBeVisible();
  await expect(sheet.getByRole("button", { name: "Save" })).toBeDisabled();
  await sheet.getByLabel("To", { exact: true }).fill("11:30");
  await sheet.getByLabel("Call ahead").check();
  await sheet.getByLabel("Call-ahead note").fill("Ring the ZZ dock 30 min out");
  await choose(page, sheet, "Freight terms", "Collect");
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(sheet).toBeHidden();
  const details = page.getByRole("tabpanel", { name: "Details" });
  await expect(details).toContainText("Our truck · 07:00–11:30 · Freight collect");
  await expect(details).toContainText("Ring the ZZ dock 30 min out");

  // The despatch dialog shows them, and this one goes by carrier instead.
  const [line] = await rpc<ReadonlyArray<Ready>>(page.request, "listDespatchableLines", {
    customerCode: code,
  });
  if (!line) throw new Error("the job's order line is not ready to ship");
  const ref = `${line.orderNo}/${line.lineNo}`;
  await page.goto("/despatch");
  await page.getByPlaceholder("Search lines…").fill(code);
  await page.getByRole("checkbox", { name: `Select line ${ref}` }).check();
  await page.getByRole("button", { name: "Create shipment…" }).click();
  const dialog = page.getByRole("dialog", { name: "Create BOL" });
  await expect(dialog).toContainText("Our truck · 07:00–11:30 · Freight collect");
  await expect(dialog).toContainText("Call ahead: Ring the ZZ dock 30 min out");
  await dialog.getByRole("button", { name: "Change" }).click();
  await choose(page, dialog, "Delivery method", "Carrier");
  await dialog.getByRole("textbox", { name: "Carrier", exact: true }).fill("ZZ Freightways");
  await dialog.getByRole("spinbutton", { name: `Quantity to ship for line ${ref}` }).fill("400");
  await restFollows(dialog, ref);
  await dialog.getByRole("button", { name: "Ship and invoice" }).click();
  await expect(dialog).toBeHidden();

  const [despatch] = await rpc<
    ReadonlyArray<{ despatchNo: number; deliveryMethod: string; deliveryWindow: string }>
  >(page.request, "listDespatches", { customerCode: code });
  expect(despatch).toMatchObject({ deliveryMethod: "carrier", deliveryWindow: "07:00-11:30" });

  // On the despatch the shipper changes it again: the customer collects it.
  await page.goto(`/despatches/${despatch!.despatchNo}`);
  await expect(page.getByText("Carrier: ZZ Freightways")).toBeVisible();
  await page.getByRole("button", { name: "Change delivery" }).click();
  const change = page.getByRole("dialog", { name: /^Delivery for BOL/ });
  // With no carrier named the BOL would print without one: it says so before saving.
  const missing = change.getByRole("status", { name: "Missing from the BOL" });
  await expect(missing).toBeHidden();
  await change.getByLabel("Carrier", { exact: true }).fill("");
  await expect(missing).toContainText("No carrier is named");
  await choose(page, change, "Delivery method", "Customer pickup");
  await expect(missing).toBeHidden();
  await change.getByRole("button", { name: "Save" }).click();
  await expect(change).toBeHidden();
  await expect(page.getByText("Customer pickup")).toBeVisible();

  // The BOL prints how it goes, the freight terms and the call-ahead.
  await page.goto(`/despatches/${despatch!.despatchNo}/print`);
  const { text } = await downloadPdf(page);
  expect(text).toContain("Delivery Customer pickup");
  expect(text).toContain("Freight Collect");
  expect(text).toContain("Call ahead: Ring the ZZ dock 30 min out");
});
