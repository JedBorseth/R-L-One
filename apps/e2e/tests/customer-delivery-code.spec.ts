import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { rpc, testCode } from "./print-helpers.ts";

test.use({ storageState: STAFF_STATE });
test.describe.configure({ timeout: 120_000 });

/**
 * OrderlineBOX's customer screen has a Delivery Code, one of the Delivery Codes (PCKm017):
 * the area or carrier the account's goods go by. Every record is a made-up ZZ one.
 */
test("gives a customer a delivery code, and takes it off again", async ({ page, request }) => {
  const deliveryCode = testCode("D", 8);
  await rpc(request, "upsertReferenceCode", {
    kind: "delivery_code",
    code: deliveryCode,
    description: "ZZ north run",
    attributes: { price: 25 },
  });
  const code = testCode();
  await rpc(request, "createCustomer", { code, name: `ZZ Coded Co ${code}` });

  await page.goto(`/customers/${code}`);
  await expect(page.getByRole("heading", { level: 1, name: `ZZ Coded Co ${code}` })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByText("Delivery code", { exact: true })).toHaveCount(0);

  // Set on the account, from the codes kept on Setup > Codes.
  await page.getByRole("button", { name: "Edit" }).click();
  const sheet = page.getByRole("dialog", { name: /Edit ZZ Coded Co/ });
  const field = sheet.getByRole("combobox", { name: "Delivery code" });
  await expect(field).toContainText("None");
  await field.click();
  await page.getByRole("option", { name: `${deliveryCode} · ZZ north run` }).click();
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(sheet).toBeHidden();
  await expect(page.getByText(`${deliveryCode} · ZZ north run`)).toBeVisible();
  const saved = await rpc<{ deliveryCode: string | null }>(request, "getCustomer", { code });
  expect(saved.deliveryCode).toBe(deliveryCode);

  // A code retired on Setup > Codes stays on the account through an unrelated edit.
  await rpc(request, "setReferenceCodeActive", {
    kind: "delivery_code",
    code: deliveryCode,
    active: false,
  });
  await page.reload();
  await page.getByRole("button", { name: "Edit" }).click();
  await expect(field).toContainText(deliveryCode);
  await sheet.getByLabel("Phone").fill("555-0142");
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(sheet).toBeHidden();
  const kept = await rpc<{ deliveryCode: string | null; phone: string }>(request, "getCustomer", {
    code,
  });
  expect(kept.phone).toBe("555-0142");
  expect(kept.deliveryCode).toBe(deliveryCode);

  // And taken off.
  await page.getByRole("button", { name: "Edit" }).click();
  await expect(field).toContainText(deliveryCode);
  await field.click();
  await page.getByRole("option", { name: "None", exact: true }).click();
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(sheet).toBeHidden();
  await expect(page.getByText("Delivery code", { exact: true })).toHaveCount(0);
  const cleared = await rpc<{ deliveryCode: string | null }>(request, "getCustomer", { code });
  expect(cleared.deliveryCode).toBeNull();
});
