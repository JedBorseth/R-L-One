import { expect, type Rpc, test } from "./fixtures.ts";
import { testCode } from "./quotes-helpers.ts";
import { closeWith, priceAndApprove } from "./records.ts";
import { fillIn, openDialog, panelNamed, press, rowWith, says } from "./screen.ts";

/** A customer with one item sold per 1,000, pending, with `price` per 1,000 from 5,000 up. */
async function newItemPerThousand(rpc: Rpc, price?: number) {
  const code = testCode();
  const name = `ZZ Prices ${code}`;
  await rpc.createCustomer({ code, name, accountType: "customer" });
  const { specNo } = await rpc.createSpec({
    customerCode: code,
    description: `ZZ item ${code}`,
    length16ths: 160,
    width16ths: 160,
    depth16ths: 160,
    priceUnitCode: "THO",
  });
  if (price !== undefined) {
    await priceAndApprove(rpc, specNo, [{ quantity: 5000, priceEach: price / 1000 }]);
  }
  return { code, name, specNo };
}

const newDraft = (rpc: Rpc, customers: ReadonlyArray<{ readonly code: string }>, pct: number) =>
  rpc.savePriceIncrease({
    kind: "customer",
    name: `ZZ increase ${testCode()}`,
    effectiveDate: "2034-02-01",
    defaultPct: pct,
    customers: customers.map((c) => ({ customerCode: c.code, pct, reason: "" })),
  });

test("a price per 1,000 is kept to the cent", async ({ page, rpc }) => {
  const { specNo } = await newItemPerThousand(rpc);
  await page.goto(`/specs/${specNo}`);
  const panel = panelNamed(page, "Price breaks");
  const dialog = await openDialog(panel, "Edit", "Price breaks");
  await press(dialog, "Add break");
  await fillIn(dialog, { "Break 1 quantity": "10000", "Break 1 price": "45.67" });
  await closeWith(dialog, "Save breaks");
  await expect(rowWith(panel, "10,000+")).toContainText("$45.67");

  // Opened again, it is the price that was typed.
  await press(panel, "Edit");
  await expect(dialog.getByLabel("Break 1 price")).toHaveValue("45.67");
  await press(dialog, "Cancel");
});

test("a price below cost is asked about before it is saved and before approval", async ({
  page,
  rpc,
}) => {
  const { specNo } = await newItemPerThousand(rpc);
  await page.goto(`/specs/${specNo}`);
  const panel = panelNamed(page, "Price breaks");
  const dialog = await openDialog(panel, "Edit", "Price breaks");
  await press(dialog, "Add break");
  await fillIn(dialog, {
    "Break 1 quantity": "500",
    "Break 1 cost per 1,000": "3100",
    "Break 1 price": "2250",
  });
  const save = dialog.getByRole("button", { name: "Save breaks" });
  await save.click();
  const ask = page.getByRole("alertdialog", { name: "Sell below cost?" });
  await expect(ask).toContainText("500 sells at $2.250 each and costs $3.100.");
  await press(ask, "Change the price");
  await expect(dialog.getByLabel("Break 1 price")).toHaveValue("2250");
  await save.click();
  await press(ask, "Save below cost");
  await expect(dialog).toBeHidden();

  const approve = await openDialog(page, "Approve", /^Approve item/, { exact: true });
  await says(approve, "A price below its cost", "500 sells at $2.250 each and costs $3.100.");
  await closeWith(approve, "Approve anyway");
});

test("a draft increase someone else changed is not saved over, and leaving one asks", async ({
  page,
  rpc,
}) => {
  const customer = await newItemPerThousand(rpc, 10.4);
  const { id, name } = await newDraft(rpc, [customer], 5);
  const defaultPct = page.getByRole("textbox", { name: "Default increase" });
  const save = page.getByRole("button", { name: "Save draft" });

  await page.goto(`/price-increases/${id}`);
  await expect(defaultPct).toHaveValue("5");
  await page.getByLabel("Notes").fill("ZZ tell Ann");
  await expect(save).toBeEnabled();

  // A colleague saves 8% while this one is being typed in.
  await rpc.savePriceIncrease({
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
  await press(leave, "Stay");
  await expect(page.getByLabel("Notes")).toHaveValue("ZZ tell Ann");

  // Discard shows theirs, and the note goes on top of it.
  await press(page, "Discard");
  await expect(defaultPct).toHaveValue("8");
  await page.getByLabel("Notes").fill("ZZ tell Ann");
  await save.click();
  await expect(page.getByText("Draft saved")).toBeVisible();
  await expect(defaultPct).toHaveValue("8");
});
