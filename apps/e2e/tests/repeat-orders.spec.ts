import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { downloadPdf } from "./pdf-text.ts";
import { newJob, rpc } from "./print-helpers.ts";
import { newTaxCode, testCode } from "./quotes-helpers.ts";

/**
 * Repeating an order with several lines, a ship-to of its own on a line (one BOL per ship-to),
 * and the commercial invoice a BOL to the US prints with (docs/sales.md, docs/transport.md).
 */

test.use({ storageState: STAFF_STATE, viewport: { width: 1800, height: 1100 } });
test.describe.configure({ timeout: 120_000 });

interface SavedOrder {
  readonly orderNo: number;
  readonly lines: ReadonlyArray<{
    readonly quantity: number;
    readonly price: number;
    readonly shipTo: { readonly deliveryAddressId: number | null } | null;
  }>;
}

const line = (page: Page, n: number) =>
  page.getByRole("region", { name: `Line ${n}`, exact: true });

const orderableItem = async (request: APIRequestContext, customerCode: string, what: string) => {
  const { specNo } = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode,
    description: what,
    priceUnitCode: "EAC",
    length16ths: 293,
    width16ths: 200,
    depth16ths: 168,
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo,
    breaks: [{ quantity: 500, totalCostPer1000: 1300, priceEach: 2 }],
  });
  await rpc(request, "setSpecStatus", { specNo, status: "approved" });
  return specNo;
};

test("repeats two of an order's lines, one to a ship-to of its own", async ({ page, request }) => {
  const code = testCode();
  const { code: taxCode } = await newTaxCode(request);
  await rpc(request, "createCustomer", { code, name: `ZZ Repeat ${code}`, taxCode });
  const depot = await rpc<{ id: number }>(request, "createDeliveryAddress", {
    customerCode: code,
    name: "ZZ North Depot",
    addressLines: ["9 ZZ Yard"],
    city: "Othertown",
  });
  const names = ["ZZ repeat outer", "ZZ repeat inner", "ZZ repeat pad"];
  const lines: Array<{ specNo: string; quantity: number; price: number; dueOn: string }> = [];
  for (const name of names) {
    lines.push({
      specNo: await orderableItem(request, code, name),
      quantity: 500,
      price: 2,
      dueOn: businessDaysFromToday(10),
    });
  }
  const first = await rpc<SavedOrder>(request, "enterSalesOrder", { customerCode: code, lines });

  // The first item has gone up since, so its repeat does too.
  await rpc(request, "setSpecQtyBreaks", {
    specNo: lines[0]!.specNo,
    breaks: [{ quantity: 500, totalCostPer1000: 1300, priceEach: 2.2 }],
  });

  await page.goto(`/orders/${first.orderNo}`);
  await page.getByRole("button", { name: "Repeat order" }).click();
  const dialog = page.getByRole("dialog", { name: `Repeat order ${first.orderNo}` });
  await dialog.getByRole("checkbox", { name: /ZZ repeat inner/ }).uncheck();
  await dialog.getByRole("button", { name: "Repeat 2 lines" }).click();

  await expect(page.getByTestId("repeat-of")).toContainText(`Repeats order ${first.orderNo}`);
  await expect(line(page, 1)).toContainText("ZZ repeat outer");
  await expect(line(page, 2)).toContainText("ZZ repeat pad");
  await expect(line(page, 1).getByLabel("Quantity", { exact: true })).toHaveValue("500");
  await expect(line(page, 1).getByLabel("Price each")).toHaveValue("2.2");
  await line(page, 2).getByLabel("Quantity", { exact: true }).fill("750");
  await line(page, 2).getByLabel("Price each").fill("2.1");
  await line(page, 2)
    .getByRole("button", { name: /ship-to/ })
    .click();
  await line(page, 2).getByRole("combobox", { name: "Ship to" }).click();
  await page.getByRole("option", { name: /ZZ North Depot/ }).click();
  await page.getByLabel("Customer PO").fill("ZZPO-AGAIN");
  await page.getByRole("button", { name: "Enter order" }).click();

  const heading = page.getByRole("heading", { level: 1, name: /Order \d+ entered/ });
  await expect(heading).toBeVisible();
  const orderNo = Number(/\d+/.exec((await heading.textContent()) ?? "")?.[0]);
  const order = await rpc<SavedOrder>(request, "getSalesOrder", { orderNo });
  expect(
    order.lines.map((l) => [l.quantity, l.price, l.shipTo?.deliveryAddressId ?? null]),
  ).toEqual([
    [500, 2.2, null],
    [750, 2.1, depot.id],
  ]);

  await page.getByRole("link", { name: "Open order" }).click();
  await expect(page.getByRole("row").filter({ hasText: "ZZ repeat pad" })).toContainText(
    "ZZ North Depot",
  );
});

test("prints a commercial invoice with a BOL to the US", async ({ page }) => {
  const { code, woNo, specNo } = await newJob(page.request);
  await rpc(page.request, "bookToStock", { woNo, quantity: 400 });
  const site = await rpc<{ id: number }>(page.request, "createDeliveryAddress", {
    customerCode: code,
    name: "ZZ Border Warehouse",
    addressLines: ["9 ZZ Yard"],
    city: "Othertown",
    region: "WA",
    country: "US",
  });

  // The item's tariff code, from its page.
  await page.goto(`/specs/${specNo}`);
  await page.getByRole("button", { name: "Edit customs details" }).click();
  await page.getByLabel("HS code").fill("4819.10");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByTestId("spec-hs-code")).toHaveText("4819.10");
  await expect(page.getByTestId("spec-origin")).toHaveText("Canada");

  const [ready] = await rpc<ReadonlyArray<{ salesOrderLineId: number; orderNo: number }>>(
    page.request,
    "listDespatchableLines",
    { customerCode: code },
  );
  if (!ready) throw new Error("the job's order line is not ready to ship");

  // The line goes to the US from the order's own page.
  await page.goto(`/orders/${ready.orderNo}`);
  await page.getByRole("button", { name: "Actions for line 1" }).click();
  await page.getByRole("menuitem", { name: /Edit PO, ship-to or description/ }).click();
  const details = page.getByRole("dialog", { name: /^Details of line/ });
  await details.getByRole("combobox", { name: "Ship to" }).click();
  await page.getByRole("option", { name: /ZZ Border Warehouse/ }).click();
  await details.getByRole("button", { name: "Save" }).click();
  await expect(details).toBeHidden();
  await expect(page.getByText("Cross-border").first()).toBeVisible();

  const bol = await rpc<{ despatchNo: number; invoiceNo: number; deliveryAddressId: number }>(
    page.request,
    "createDespatch",
    {
      customerCode: code,
      lines: [{ salesOrderLineId: ready.salesOrderLineId, quantity: 400 }],
    },
  );
  expect(bol.deliveryAddressId).toBe(site.id);

  await page.goto(`/despatches/${bol.despatchNo}/print`);
  const tick = page.getByRole("checkbox", { name: "Commercial invoice for customs" });
  await expect(tick).toBeChecked();
  await expect(page.getByTestId("customs-note")).toContainText("No gross or net weight");
  const { text } = await downloadPdf(page);
  for (const printed of ["COMMERCIAL INVOICE", "4819.10", "United States", String(bol.invoiceNo)]) {
    expect(text).toContain(printed);
  }
});
