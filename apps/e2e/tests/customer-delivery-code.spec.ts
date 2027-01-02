import { expect, test } from "./fixtures.ts";
import { testCode } from "./print-helpers.ts";
import { addCode, closeWith, customerNamed } from "./records.ts";

test.describe.configure({ timeout: 120_000 });

/**
 * OrderlineBOX's customer screen has a Delivery Code, one of the Delivery Codes (PCKm017):
 * the area or carrier the account's goods go by. Every record is a made-up ZZ one.
 */
test("gives a customer a delivery code, and takes it off again", async ({ page, rpc }) => {
  const deliveryCode = testCode("D", 8);
  await addCode(rpc, "delivery_code", deliveryCode, "ZZ north run", { price: 25 });
  const code = await customerNamed(rpc, "ZZ Coded Co");

  await page.goto(`/customers/${code}?tab=details`);
  await expect(page.getByRole("heading", { level: 1, name: `ZZ Coded Co ${code}` })).toBeVisible();
  await expect(page.getByText("Delivery charge", { exact: true })).toBeVisible();
  await expect(page.getByText("Delivery code", { exact: true })).toHaveCount(0);

  // Set on the account, from the codes kept on Setup > Codes.
  await page.getByRole("button", { name: "Edit" }).click();
  const sheet = page.getByRole("dialog", { name: /Edit ZZ Coded Co/ });
  const field = sheet.getByRole("combobox", { name: "Delivery code" });
  await expect(field).toContainText("None");
  await field.click();
  await page.getByRole("option", { name: `${deliveryCode} · ZZ north run` }).click();
  await closeWith(sheet, "Save");
  await expect(page.getByText(`${deliveryCode} · ZZ north run`)).toBeVisible();

  // A code retired on Setup > Codes stays on the account through an unrelated edit.
  await rpc.setReferenceCodeActive({ kind: "delivery_code", code: deliveryCode, active: false });
  await page.reload();
  await page.getByRole("button", { name: "Edit" }).click();
  await expect(field).toContainText(deliveryCode);
  await sheet.getByLabel("Phone").fill("555-0142");
  await closeWith(sheet, "Save");
  await expect(page.getByText("555-0142").first()).toBeVisible();
  await expect(page.getByText(deliveryCode, { exact: true })).toBeVisible();

  // And taken off.
  await page.getByRole("button", { name: "Edit" }).click();
  await expect(field).toContainText(deliveryCode);
  await field.click();
  await page.getByRole("option", { name: "None", exact: true }).click();
  await closeWith(sheet, "Save");
  await expect(page.getByText("Delivery code", { exact: true })).toHaveCount(0);
});
