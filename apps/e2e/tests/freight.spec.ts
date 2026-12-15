import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { newJob, rpc } from "./print-helpers.ts";
import { testCode } from "./test-codes.ts";

test.use({ storageState: STAFF_STATE });
test.describe.configure({ timeout: 120_000 });

type Ready = { salesOrderLineId: number; orderNo: number; lineNo: number };

/**
 * Freight (docs/transport.md, "Freight"). The method is one company-wide setting that starts
 * at "No automatic freight"; this test picks one and puts it back. Only a customer with a
 * priced delivery code and Apply Delivery Charge ticked gets freight, so other tests running
 * meanwhile see no change.
 */
test("proposes freight from the delivery code, and the shipper changes or removes it", async ({
  page,
}) => {
  const deliveryCode = testCode("D", 8);
  const zone = testCode("Z", 8);
  const postcode = testCode("", 6);
  await rpc(page.request, "upsertReferenceCode", {
    kind: "delivery_code",
    code: deliveryCode,
    description: "ZZ freight run",
    attributes: { price: 25 },
  });
  await rpc(page.request, "upsertReferenceCode", {
    kind: "zone",
    code: zone,
    description: "ZZ zone",
    attributes: { price: 10 },
  });
  const { code, woNo } = await newJob(page.request);
  await rpc(page.request, "updateCustomer", {
    code,
    deliveryCode,
    applyDeliveryCharge: true,
  });
  await rpc(page.request, "bookToStock", { woNo, quantity: 250 });
  const [line] = await rpc<ReadonlyArray<Ready>>(page.request, "listDespatchableLines", {
    customerCode: code,
  });
  if (!line) throw new Error("the job's order line is not ready to ship");
  const ref = `${line.orderNo}/${line.lineNo}`;

  try {
    // Setup > Freight: pick the method, and map a post code to a zone.
    await page.goto("/setup/freight");
    const method = page.getByRole("combobox", { name: "How freight is worked out" });
    await expect(method).toContainText("No automatic freight");
    await method.click();
    await page.getByRole("option", { name: "Delivery code price" }).click();
    await page.getByRole("button", { name: "Save freight settings" }).click();
    await expect(page.getByText("Freight settings saved")).toBeVisible();

    await page.getByRole("button", { name: "New post code" }).click();
    const dialog = page.getByRole("dialog", { name: "New post code" });
    await dialog.getByLabel("Post code", { exact: true }).fill(postcode.toLowerCase());
    await dialog.getByRole("combobox", { name: "Zone" }).click();
    await page.getByRole("option", { name: `${zone} · ZZ zone` }).click();
    await dialog.getByRole("button", { name: "Save post code" }).click();
    await expect(dialog).toBeHidden();
    const row = page.getByRole("row").filter({ hasText: postcode });
    await expect(row).toContainText(zone);
    await row.getByRole("button", { name: `Delete ${postcode}` }).click();
    await expect(page.getByRole("row").filter({ hasText: postcode })).toHaveCount(0);

    // The despatch dialog proposes the delivery code's price; the shipper changes it.
    await page.goto("/despatch");
    await page.getByPlaceholder("Search lines…").fill(code);
    await page.getByRole("checkbox", { name: `Select line ${ref}` }).check();
    await page.getByRole("button", { name: "Create despatch…" }).click();
    const create = page.getByRole("dialog", { name: "Create BOL" });
    const freight = create.getByTestId("despatch-freight");
    await expect(freight).toContainText("Freight: ZZ freight run");
    await expect(freight).toContainText("25.00");
    await expect(freight).toContainText(`Delivery code ${deliveryCode}`);
    await freight.getByRole("button", { name: "Change freight" }).click();
    await create.getByLabel("Freight amount").fill("30");
    await create.getByRole("button", { name: "Despatch and invoice" }).click();
    await expect(create).toBeHidden();

    const [despatch] = await rpc<ReadonlyArray<{ despatchNo: number }>>(
      page.request,
      "listDespatches",
      { customerCode: code },
    );
    if (!despatch) throw new Error("the despatch was not made");

    // On the BOL: the typed freight, removed, then worked out again from the settings.
    await page.goto(`/despatches/${despatch.despatchNo}`);
    await expect(page.getByText("Freight: ZZ freight run · $30.00 (typed)")).toBeVisible();
    await page.getByRole("button", { name: "Change freight" }).click();
    let edit = page.getByRole("dialog", { name: `Freight on BOL ${despatch.despatchNo}` });
    await edit.getByRole("button", { name: "Remove freight" }).click();
    await expect(edit).toBeHidden();
    await expect(page.getByText("Freight removed")).toBeVisible();

    await page.getByRole("button", { name: "Change freight" }).click();
    edit = page.getByRole("dialog", { name: `Freight on BOL ${despatch.despatchNo}` });
    await edit.getByRole("button", { name: "Work out again" }).click();
    await expect(edit).toBeHidden();
    await expect(page.getByText("Freight: ZZ freight run · $25.00", { exact: true })).toBeVisible();

    const detail = await rpc<{ invoiceTotal: number; freight: { amount: number } | null }>(
      page.request,
      "getDespatch",
      { despatchNo: despatch.despatchNo },
    );
    expect(detail.freight?.amount).toBe(25);
  } finally {
    const settings = await rpc<Record<string, unknown>>(page.request, "getFreightSettings", null);
    await rpc(page.request, "updateFreightSettings", {
      method: "none",
      singleWallQty: settings.singleWallQty,
      doubleWallQty: settings.doubleWallQty,
      palletLengthIn: settings.palletLengthIn,
      palletWidthIn: settings.palletWidthIn,
    });
  }
});
