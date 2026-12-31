import { type APIRequestContext, expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { rpc, testCode } from "./quotes-helpers.ts";

/**
 * Prices per 1,000 keep their cents, a price increase moves them by the % it says, and two
 * people on one draft don't undo each other.
 */
test.use({ storageState: STAFF_STATE });

/** A customer with one item sold per 1,000, pending, with `price` per 1,000 from 5,000 up. */
async function newItemPerThousand(request: APIRequestContext, price?: number) {
  const code = testCode();
  const name = `ZZ Prices ${code}`;
  await rpc(request, "createCustomer", { code, name, accountType: "customer" });
  const { specNo } = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: `ZZ item ${code}`,
    length16ths: 160,
    width16ths: 160,
    depth16ths: 160,
    priceUnitCode: "THO",
  });
  if (price !== undefined) {
    await rpc(request, "setSpecQtyBreaks", {
      specNo,
      breaks: [{ quantity: 5000, priceEach: price / 1000 }],
    });
    await rpc(request, "setSpecStatus", { specNo, status: "approved" });
  }
  return { code, name, specNo };
}

const newDraft = (
  request: APIRequestContext,
  customers: ReadonlyArray<{ readonly code: string }>,
  pct: number,
) =>
  rpc<{ id: number; name: string }>(request, "savePriceIncrease", {
    kind: "customer",
    name: `ZZ increase ${testCode()}`,
    effectiveDate: "2034-02-01",
    defaultPct: pct,
    customers: customers.map((c) => ({ customerCode: c.code, pct, reason: "" })),
  });

test("a price per 1,000 is kept to the cent", async ({ page, request }) => {
  const { specNo } = await newItemPerThousand(request);
  await page.goto(`/specs/${specNo}`);
  const panel = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "Price breaks" }) });
  await panel.getByRole("button", { name: "Edit" }).click();
  const dialog = page.getByRole("dialog", { name: "Price breaks" });
  await dialog.getByRole("button", { name: "Add break" }).click();
  await dialog.getByLabel("Break 1 quantity").fill("10000");
  await dialog.getByLabel("Break 1 price").fill("45.67");
  await dialog.getByRole("button", { name: "Save breaks" }).click();
  await expect(dialog).toBeHidden();
  await expect(panel.getByRole("row").filter({ hasText: "10,000+" })).toContainText("$45.67");

  // Opened again, it is the price that was typed.
  await panel.getByRole("button", { name: "Edit" }).click();
  await expect(dialog.getByLabel("Break 1 price")).toHaveValue("45.67");
  await dialog.getByRole("button", { name: "Cancel" }).click();
});

test("a price below cost is asked about before it is saved and before approval", async ({
  page,
  request,
}) => {
  const { specNo } = await newItemPerThousand(request);
  await page.goto(`/specs/${specNo}`);
  const panel = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "Price breaks" }) });
  await panel.getByRole("button", { name: "Edit" }).click();
  const dialog = page.getByRole("dialog", { name: "Price breaks" });
  await dialog.getByRole("button", { name: "Add break" }).click();
  await dialog.getByLabel("Break 1 quantity").fill("500");
  await dialog.getByLabel("Break 1 cost per 1,000").fill("3100");
  await dialog.getByLabel("Break 1 price").fill("2250");
  const save = dialog.getByRole("button", { name: "Save breaks" });
  await save.click();
  const ask = page.getByRole("alertdialog", { name: "Sell below cost?" });
  await expect(ask).toContainText("500 sells at $2.250 each and costs $3.100.");
  await ask.getByRole("button", { name: "Change the price" }).click();
  await expect(dialog.getByLabel("Break 1 price")).toHaveValue("2250");
  await save.click();
  await ask.getByRole("button", { name: "Save below cost" }).click();
  await expect(dialog).toBeHidden();

  await page.getByRole("button", { name: "Approve", exact: true }).click();
  const approve = page.getByRole("dialog", { name: /^Approve item/ });
  await expect(approve).toContainText("A price below its cost");
  await expect(approve).toContainText("500 sells at $2.250 each and costs $3.100.");
  await approve.getByRole("button", { name: "Approve anyway" }).click();
  await expect(approve).toBeHidden();
});

test("a draft increase someone else changed is not saved over, and leaving one asks", async ({
  page,
  request,
}) => {
  const customer = await newItemPerThousand(request, 10.4);
  const { id, name } = await newDraft(request, [customer], 5);
  const defaultPct = page.getByRole("textbox", { name: "Default increase" });
  const save = page.getByRole("button", { name: "Save draft" });

  await page.goto(`/price-increases/${id}`);
  await expect(defaultPct).toHaveValue("5");
  await page.getByLabel("Notes").fill("ZZ tell Ann");
  await expect(save).toBeEnabled();

  // A colleague saves 8% while this one is being typed in.
  await rpc(request, "savePriceIncrease", {
    id,
    kind: "customer",
    name,
    effectiveDate: "2034-02-01",
    defaultPct: 8,
    customers: [{ customerCode: customer.code, pct: 8, reason: "" }],
  });
  await save.click();
  await expect(page.getByText("Someone else changed this draft since you opened it")).toBeVisible();

  // Leaving with the note unsaved asks.
  await page
    .getByRole("link", { name: /Price increases/ })
    .first()
    .click();
  const leave = page.getByRole("dialog", { name: "Leave without saving?" });
  await leave.getByRole("button", { name: "Stay" }).click();
  await expect(page.getByLabel("Notes")).toHaveValue("ZZ tell Ann");

  // Discard shows theirs, and the note goes on top of it.
  await page.getByRole("button", { name: "Discard" }).click();
  await expect(defaultPct).toHaveValue("8");
  await page.getByLabel("Notes").fill("ZZ tell Ann");
  await save.click();
  await expect(page.getByText("Draft saved")).toBeVisible();
  await expect(defaultPct).toHaveValue("8");
});
