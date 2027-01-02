import { expect, test } from "./fixtures.ts";
import { downloadPdf } from "./pdf-text.ts";
import { newJob } from "./print-helpers.ts";
import { closeWith } from "./records.ts";
import { choose, fillIn, openDialog, says } from "./screen.ts";
import { restFollows } from "./shipping-helpers.ts";

test.describe.configure({ timeout: 120_000 });

test("a customer's delivery terms go onto its shipment, which can go another way", async ({
  page,
  rpc,
}) => {
  const { code, woNo } = await newJob(rpc);
  await rpc.bookToStock({ woNo, quantity: 400 });

  // The customer takes deliveries between set times and wants a call first.
  await page.goto(`/customers/${code}?tab=details`);
  const sheet = await openDialog(page, "Edit", /^Edit /);
  await expect(sheet.getByRole("combobox", { name: "Delivery method" })).toContainText("Our truck");
  await choose(sheet, "Delivery window", "Between set times", { exact: true });
  await fillIn(sheet, { From: "07:00", To: "06:00" }, { exact: true });
  await expect(sheet.getByText("Give a start and an end, the end after the start.")).toBeVisible();
  await expect(sheet.getByRole("button", { name: "Save" })).toBeDisabled();
  await sheet.getByLabel("To", { exact: true }).fill("11:30");
  await sheet.getByLabel("Call ahead").check();
  await sheet.getByLabel("Call-ahead note").fill("Ring the ZZ dock 30 min out");
  await choose(sheet, "Freight terms", "Collect", { exact: true });
  await closeWith(sheet, "Save");
  const details = page.getByRole("tabpanel", { name: "Details" });
  await says(details, "Our truck · 07:00–11:30 · Freight collect", "Ring the ZZ dock 30 min out");

  // The despatch dialog shows them, and this one goes by carrier instead.
  const [line] = await rpc.listDespatchableLines({ customerCode: code });
  if (!line) throw new Error("the job's order line is not ready to ship");
  const ref = `${line.orderNo}/${line.lineNo}`;
  await page.goto("/despatch");
  await page.getByPlaceholder("Search lines…").fill(code);
  await page.getByRole("checkbox", { name: `Select line ${ref}` }).check();
  const dialog = await openDialog(page, "Create shipment…", "Create BOL");
  await expect(dialog).toContainText("Our truck · 07:00–11:30 · Freight collect");
  await expect(dialog).toContainText("Call ahead: Ring the ZZ dock 30 min out");
  await dialog.getByRole("button", { name: "Change" }).click();
  await choose(dialog, "Delivery method", "Carrier", { exact: true });
  await dialog.getByRole("textbox", { name: "Carrier", exact: true }).fill("ZZ Freightways");
  await dialog.getByRole("spinbutton", { name: `Quantity to ship for line ${ref}` }).fill("400");
  await restFollows(dialog, ref);
  await closeWith(dialog, "Ship and invoice");

  const [despatch] = await rpc.listDespatches({ customerCode: code });
  expect(despatch).toMatchObject({ deliveryMethod: "carrier", deliveryWindow: "07:00-11:30" });

  // On the despatch the shipper changes it again: the customer collects it.
  await page.goto(`/despatches/${despatch!.despatchNo}`);
  await expect(page.getByText("Carrier: ZZ Freightways")).toBeVisible();
  const change = await openDialog(page, "Change delivery", /^Delivery for BOL/);
  // With no carrier named the BOL would print without one: it says so before saving.
  const missing = change.getByRole("status", { name: "Missing from the BOL" });
  await expect(missing).toBeHidden();
  await change.getByLabel("Carrier", { exact: true }).fill("");
  await expect(missing).toContainText("No carrier is named");
  await choose(change, "Delivery method", "Customer pickup", { exact: true });
  await expect(missing).toBeHidden();
  await closeWith(change, "Save");
  await expect(page.getByText("Customer pickup")).toBeVisible();

  // The BOL prints how it goes, the freight terms and the call-ahead.
  await page.goto(`/despatches/${despatch!.despatchNo}/print`);
  const { text } = await downloadPdf(page);
  expect(text).toContain("Delivery Customer pickup");
  expect(text).toContain("Freight Collect");
  expect(text).toContain("Call ahead: Ring the ZZ dock 30 min out");
});
