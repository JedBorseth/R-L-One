import { businessDaysFromToday } from "./dates.ts";
import { expect, type Rpc } from "./fixtures.ts";
import { between, downloadPdf } from "./pdf-text.ts";
import {
  customerQuote,
  fact,
  newQuote,
  openConvert,
  openMore,
  openQuote,
  pricePanel,
  quantities,
  quoteCopy,
  saveInputs,
  saveQuote,
  test,
  testCode,
  typeIn,
} from "./quotes-helpers.ts";
import { closeWith, taxedCustomer } from "./records.ts";
import { choose, contains, fillIn, openDialog, press, rowWith, says } from "./screen.ts";

test.describe.configure({ mode: "serial", timeout: 180_000 });

// Every test here changes the settings, or prints by them: one at a time.
test.beforeEach(({ quotingSetup: _ }) => {});

/** What pallets come in, none with a price yet. */
const UNPRICED = {
  palletPrices: [
    { name: "Standard", price: null, isDefault: true },
    { name: "Oversize", price: null, isDefault: false },
  ],
};

/** The standard pallet and what it costs. */
const STANDARD_AT_12 = {
  palletPrices: [
    { name: "Standard", size: "40 × 48", price: 12, isDefault: true },
    { name: "Oversize", price: null, isDefault: false },
  ],
};

/** A taxed customer's slotted quote: 1,000 and 2,000 at 300 a pallet, board at a typed price. */
async function slottedQuote(rpc: Rpc, title: string) {
  const customer = await taxedCustomer(rpc, "ZZ Quotes");
  const { quote } = await customerQuote(rpc, "slotted", { customer, title });
  const { inputs } = await rpc.getQuote({ quoteNo: quote.quoteNo });
  await saveInputs(rpc, quote, {
    msfOverride: 100,
    freight: { ...inputs.freight, perPallet: 300 },
    columns: quantities(1000, 2000),
  });
  return { customer, quote };
}

test("a pallet price goes from the quote to the copy, the item, the order and the invoice", async ({
  page,
  rpc,
}) => {
  // Staff type what a pallet costs; it ships with none.
  await rpc.updateQuotingSettings({ settings: UNPRICED });
  await page.goto("/setup/quoting-rates");
  const prices = page.getByRole("list", { name: "Pallet prices" });
  await prices.getByRole("textbox", { name: "Price of Standard" }).fill("11", { timeout: 60_000 });
  await prices.getByRole("textbox", { name: "Price of Oversize" }).fill("30");
  await expect(prices.getByRole("radio", { name: "New quotes start at Standard" })).toBeChecked();
  await press(page, "Save settings");
  await expect(page.getByText("Quoting settings saved")).toBeVisible();

  const { customer, quote } = await slottedQuote(rpc, "ZZ pallets");
  await openQuote(page, quote);
  const panel = pricePanel(page);
  const price = panel.getByRole("combobox", { name: "Price per pallet" });
  await expect(price.locator("option:checked")).toHaveText("Standard $11.00");
  // Whole pallets at each quantity, beside the prices and not in them.
  await expect(panel).toContainText("1,000: 4 pallets $44.00");
  const each = await panel.getByRole("textbox", { name: "Price each, 1,000" }).inputValue();
  await price.selectOption({ label: "Custom pallet" });
  await panel.getByRole("textbox", { name: "Custom pallet price" }).fill("13.50");
  await expect(panel).toContainText("1,000: 4 pallets $54.00");
  await price.selectOption({ label: "Oversize $30.00" });
  await expect(panel).toContainText("2,000: 7 pallets $210.00");
  await expect(panel.getByRole("textbox", { name: "Price each, 1,000" })).toHaveValue(each);
  await saveQuote(page);

  await press(page, "Print", { exact: true });
  const first = (await downloadPdf(page)).text;
  contains(
    first,
    "Pallets (extra) $30.00 per pallet",
    "1,000: 4 pallets, $120.00",
    "2,000: 7 pallets, $210.00",
  );

  const won = await rpc.convertQuote({
    quoteNo: quote.quoteNo,
    boughtIn: "receive_to_stock",
    palletQty: 300,
    order: { breakSeq: 1, quantity: 1000, requiredDate: businessDaysFromToday(10) },
  });

  // The item has it; a change there is for later orders.
  await page.goto(`/specs/${won.specNo}`);
  const perPallet = fact(page, "Price per pallet");
  await expect(perPallet).toContainText("$30.00 a pallet");
  const dialog = await openDialog(perPallet, "Edit price per pallet", "Price per pallet");
  await dialog.getByRole("textbox", { name: "Price per pallet ($)" }).fill("35");
  await closeWith(dialog, "Save");
  await expect(perPallet).toContainText("$35.00 a pallet");

  // The order keeps the price it was entered at, as an estimate.
  await page.goto(`/orders/${won.salesOrderNo}`);
  const pallets = page.getByRole("listitem").filter({ hasText: "Pallets, line 1 (estimate)" });
  await says(pallets, "4 pallets × $30.00", "$120.00");
  await page.goto(`/orders/${won.salesOrderNo}/acknowledgement`);
  const ack = (await downloadPdf(page)).text;
  const row = between(ack, "Pallets (estimate)", "Total ");
  contains(row, "the final pallet count is billed on the invoice", "120.00");

  // What shipped went on two pallets, so two are billed; staff can recount before it is issued.
  const order = await rpc.getSalesOrder({ orderNo: won.salesOrderNo });
  const line = order.lines[0]!;
  await rpc.adjustStock({ partId: line.partId, quantityDelta: 600, reasonText: "ZZ e2e stock" });
  const { invoiceNo } = await rpc.createDespatch({
    customerCode: customer.code,
    lines: [{ salesOrderLineId: line.id, quantity: 600, palletCount: 2 }],
  });
  await page.goto(`/invoices/${invoiceNo}`);
  const billed = rowWith(page, "Pallets (charge)");
  await expect(billed).toContainText("$60.00");
  const edit = await openDialog(page, "Edit", `Edit invoice ${invoiceNo}`, { exact: true });
  await expect(edit.getByLabel("Quantity, line 1")).toHaveCount(0);
  await edit.getByLabel("Quantity, line 2").fill("3");
  await closeWith(edit, "Save invoice");
  await expect(billed).toContainText("$90.00");
});

test("a new quote charges the standard 40 × 48 pallet at $12, and staff take it off or quote a custom pallet", async ({
  page,
  rpc,
}) => {
  await rpc.updateQuotingSettings({ settings: STANDARD_AT_12 });
  // The standard is a setting on Quoting rates.
  await page.goto("/setup/quoting-rates");
  const prices = page.getByRole("list", { name: "Pallet prices" });
  await expect(prices.getByRole("textbox", { name: "Size of Standard" })).toHaveValue("40 × 48", {
    timeout: 60_000,
  });
  await expect(prices.getByRole("textbox", { name: "Price of Standard" })).toHaveValue("12");

  // 1,000 at 300 a pallet is 4 pallets; 2,000 is 7.
  const { quote } = await slottedQuote(rpc, "ZZ standard charge");
  await openQuote(page, quote);
  const panel = pricePanel(page);
  const price = panel.getByRole("combobox", { name: "Price per pallet" });
  await expect(price.locator("option:checked")).toHaveText("Standard 40 × 48 $12.00");
  await expect(panel).toContainText("40 × 48 pallet · 1,000: 4 pallets $48.00");
  const standard = await quoteCopy(page, quote);
  contains(standard, "40 × 48 pallets (extra) $12.00 per pallet", "1,000: 4 pallets, $48.00");

  // Taken off: nothing about pallets prints.
  await openQuote(page, quote);
  await price.selectOption({ label: "No pallet charge" });
  await expect(panel).not.toContainText("40 × 48 pallet");
  await saveQuote(page);
  const none = await quoteCopy(page, quote);
  expect(none).toContain("ZZ standard charge");
  expect(none).not.toContain("allet");

  // A custom pallet: its own size and a bigger price.
  await openQuote(page, quote);
  await price.selectOption({ label: "Custom pallet" });
  await typeIn(panel, { "Custom pallet size": "48 × 48", "Custom pallet price": "35" });
  await expect(panel).toContainText("48 × 48 pallet · 1,000: 4 pallets $140.00");
  await saveQuote(page);
  await page.reload();
  await expect(price.locator("option:checked")).toHaveText("Custom pallet");
  await expect(panel.getByRole("textbox", { name: "Custom pallet size" })).toHaveValue("48 × 48");
  const custom = await quoteCopy(page, quote);
  contains(custom, "48 × 48 pallets (extra) $35.00 per pallet", "2,000: 7 pallets, $245.00");
});

test("Apply to items says how many items each choice changes before it changes any", async ({
  page,
  rpc,
}) => {
  await rpc.updateQuotingSettings({ settings: STANDARD_AT_12 });
  await page.goto("/setup/quoting-rates");
  const prices = page.getByRole("list", { name: "Pallet prices" });
  const priceOfStandard = prices.getByRole("textbox", { name: "Price of Standard" });
  await expect(priceOfStandard).toHaveValue("12", { timeout: 60_000 });
  const apply = page.getByRole("button", { name: "Apply to items" });

  // The items take the saved default, so it waits while a pallet price is changed and unsaved.
  await priceOfStandard.fill("13");
  await expect(apply).toBeDisabled();
  await page.getByRole("button", { name: "Discard", exact: true }).first().click();
  await expect(priceOfStandard).toHaveValue("12");

  // Other tests share the items, so the dialog is only read and cancelled: nothing changes.
  await apply.click();
  const dialog = page.getByRole("dialog", { name: "Apply the pallet charge to items" });
  await expect(dialog).toContainText("Default: $12.00 each 40 × 48 pallet.");
  const onlyNone = dialog.getByRole("radio", { name: /Only items with no pallet charge/ });
  await expect(onlyNone).toBeChecked();
  await expect(dialog).toContainText(/[\d,]+ items? with no pallet charge/);
  const confirm = dialog.getByRole("button", { name: /^(Change [\d,]+ items?|Apply)$/ });
  await expect(confirm).toBeVisible();
  await dialog.getByRole("radio", { name: /All items/ }).click();
  await expect(dialog.getByRole("radio", { name: /All items/ })).toBeChecked();
  await says(dialog, /No item will change\.|[\d,]+ items? will change to \$12\.00 a pallet\./);
  await closeWith(dialog, "Cancel");
});

test("free pallets read as included, and a quote with no default price starts with no pallet charge", async ({
  page,
  rpc,
}) => {
  await rpc.updateQuotingSettings({ settings: UNPRICED });
  const { quote } = await slottedQuote(rpc, "ZZ charge unsaid");
  await openQuote(page, quote);
  const price = pricePanel(page).getByRole("combobox", { name: "Price per pallet" });
  await expect(price.locator("option:checked")).toHaveText("No pallet charge");
  await expect(page.getByRole("button", { name: "Saved" })).toBeDisabled();
  await price.selectOption({ label: "Free" });
  await saveQuote(page);
  expect(await quoteCopy(page, quote)).toContain("Pallets included");
});

test("plates and a die can be quoted to be confirmed, and converting asks for the amount", async ({
  page,
  rpc,
}) => {
  const { quote } = await slottedQuote(rpc, "ZZ to confirm");
  await openQuote(page, quote);
  await page.getByRole("checkbox", { name: "Plates to be confirmed" }).check();
  await expect(page.getByRole("textbox", { name: "Plates (one-time)" })).toBeDisabled();
  // A slotted box has no die field of its own.
  const tooling = await openMore(page, "Tooling");
  await press(tooling, "Cutting die", { exact: true });
  await tooling.getByRole("textbox", { name: "Cutting die amount" }).fill("250");
  await says(pricePanel(page), "Printing plates to be confirmed", "Cutting die $250.00");
  await saveQuote(page);

  const text = await quoteCopy(page, quote);
  // No amount for the plates, only that it is to come.
  contains(
    text,
    "Printing plates (one-time) To be confirmed",
    "Cutting die (one-time) $250.00 lot $250.00",
  );

  await openQuote(page, quote);
  const convert = await openConvert(page, quote);
  const charges = convert.getByRole("group", { name: "Charges to be confirmed" });
  await expect(charges.getByRole("textbox")).toHaveCount(1);
  await charges.getByRole("textbox", { name: "Printing plates ($)" }).fill("410");
  await press(convert, "Change", { exact: true });
  await choose(convert, "Supply", "Buy it in, receive into stock");
  await closeWith(convert, "Create order");
  const won = await rpc.getQuote({ quoteNo: quote.quoteNo });
  const order = await rpc.getSalesOrder({ orderNo: won.salesOrderNo });
  expect(order.charges.map((c) => [c.description, c.value])).toEqual([
    ["Printing plates", 410],
    ["Cutting die", 250],
  ]);
});

test("the copy says who to ask, and prints the approval line and validity only when set to", async ({
  page,
  rpc,
}) => {
  // The rep's email and phone, on their code.
  const code = testCode(8);
  await page.goto("/setup/codes?kind=rep");
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  const form = page.locator("#code-form");
  await form.getByLabel("Code", { exact: true }).fill(code, { timeout: 60_000 });
  await fillIn(form, {
    Description: "ZZ Robin Rep",
    Email: "zz.robin@example.com",
    Phone: "555-0142",
  });
  await press(form, "Save");
  await says(rowWith(page, code), "zz.robin@example.com · 555-0142");

  const { customer, quote } = await slottedQuote(rpc, "ZZ who to ask");
  await rpc.updateCustomer({
    code: customer.code,
    repCode: code,
    phone: "555-0100",
    email: "zz.buyer@example.com",
  });
  await rpc.saveQuote({
    quoteNo: quote.quoteNo,
    copy: { approvedBy: "ZZ Signer" },
  });
  const terms = [
    "ZZ TERMS AND CONDITIONS",
    "",
    "• ZZ a made-up term long enough to wrap onto a second line when the page sets it in small type, so the text hangs under itself and not under the bullet.",
    "• ZZ a second made-up term.",
    "",
    "ZZ thank you for your business.",
  ].join("\n");
  await rpc.updateQuotingSettings({ settings: { terms } });

  const copy = await quoteCopy(page, quote);
  const contact = between(copy, "YOUR CONTACT", "Our ref");
  contains(contact, "ZZ Robin Rep", "555-0142", "zz.robin@example.com");
  // Apart from the customer's own.
  expect(contact).not.toContain("555-0100");
  expect(copy.split("555-0100")).toHaveLength(2);
  expect(copy).not.toContain("Approved by");

  // The terms' own heading stands for ours, and the thanks stay last.
  expect(copy.split("TERMS AND CONDITIONS")).toHaveLength(2);
  const block = copy.slice(copy.indexOf("ZZ TERMS AND CONDITIONS"));
  expect(block.indexOf("Prices are valid until")).toBeGreaterThan(block.indexOf("second made-up"));
  expect(block.endsWith("ZZ thank you for your business.")).toBe(true);

  await page.goto("/setup/quoting-rates");
  await page.getByRole("switch", { name: "Print an approval line" }).click({ timeout: 60_000 });
  await page.getByRole("switch", { name: /^Print “Prices are valid until/ }).click();
  await press(page, "Save settings");
  await expect(page.getByText("Quoting settings saved")).toBeVisible();
  const signed = await quoteCopy(page, quote);
  contains(signed, "Approved by:", "ZZ Signer");
  expect(signed).not.toContain("Prices are valid until");
});

test("the quote page has the Watch button beside its tabs", async ({ page, rpc }) => {
  const quote = await newQuote(rpc, { quoteType: "partition", title: "ZZ watched" });
  await openQuote(page, quote);
  const watch = page.getByRole("button", { name: "Watch", exact: true });
  await watch.click({ timeout: 30_000 });
  await expect(page.getByRole("button", { name: "Watching", exact: true })).toBeVisible();
  await page.getByRole("tab", { name: /^Comments/ }).click();
  await expect(page.getByRole("button", { name: "Watching", exact: true })).toBeVisible();
});
