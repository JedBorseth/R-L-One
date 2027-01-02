import { businessDaysFromToday } from "./dates.ts";
import { expect, type Rpc, test } from "./fixtures.ts";
import { between, downloadPdf } from "./pdf-text.ts";
import {
  acquireQuotingSettingsLock,
  newCustomer,
  newQuote,
  newTaxCode,
  openMore,
  openQuote,
  pricePanel,
  testCode,
} from "./quotes-helpers.ts";

test.describe.configure({ mode: "serial", timeout: 180_000 });

interface Settings {
  readonly palletPrices: ReadonlyArray<{
    name: string;
    size?: string;
    price: number | null;
    isDefault: boolean;
  }>;
  readonly printApprovalLine: boolean;
  readonly printValidUntil: boolean;
  readonly terms: string;
}

// The settings are shared: hold their lock for the whole file and put them back afterwards.
let release: (() => void) | undefined;
let before: Settings | undefined;

test.beforeEach(async ({ rpc }) => {
  release = await acquireQuotingSettingsLock(test.info().project.use.baseURL);
  const { settings } = await rpc.getQuotingSetup(null);
  before = {
    palletPrices: settings.palletPrices,
    printApprovalLine: settings.printApprovalLine,
    printValidUntil: settings.printValidUntil,
    terms: settings.terms,
  };
});

test.afterEach(async ({ rpc }) => {
  try {
    if (before) await rpc.updateQuotingSettings({ settings: before });
  } finally {
    before = undefined;
    release?.();
    release = undefined;
  }
});

const PALLET_PRICES = [
  { name: "Standard", price: 11, isDefault: true },
  { name: "Oversize", price: 30, isDefault: false },
];

/** A taxed customer's slotted quote: 1,000 and 2,000 at 300 a pallet, board at a typed price. */
async function slottedQuote(rpc: Rpc, title: string) {
  const customer = await newCustomer(rpc);
  const tax = await newTaxCode(rpc, 0);
  await rpc.updateCustomer({ code: customer.code, taxCode: tax.code });
  const quote = await newQuote(rpc, {
    quoteType: "slotted",
    customerCode: customer.code,
    title,
  });
  const { inputs } = await rpc.getQuote({
    quoteNo: quote.quoteNo,
  });
  await rpc.saveQuote({
    quoteNo: quote.quoteNo,
    inputs: {
      ...inputs,
      msfOverride: 100,
      freight: { ...(inputs.freight as object), perPallet: 300 },
      columns: { mode: "qty", values: [1000, 2000] },
    },
  });
  return { customer, quote };
}

test("a pallet price goes from the quote to the copy, the item, the order and the invoice", async ({
  page,
  rpc,
}) => {
  // Staff type what a pallet costs; it ships with none.
  await rpc.updateQuotingSettings({
    settings: { palletPrices: PALLET_PRICES.map((p) => ({ ...p, price: null })) },
  });
  await page.goto("/setup/quoting-rates");
  const prices = page.getByRole("list", { name: "Pallet prices" });
  await prices.getByRole("textbox", { name: "Price of Standard" }).fill("11", { timeout: 60_000 });
  await prices.getByRole("textbox", { name: "Price of Oversize" }).fill("30");
  await expect(prices.getByRole("radio", { name: "New quotes start at Standard" })).toBeChecked();
  await page.getByRole("button", { name: "Save settings" }).click();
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
  await page.getByRole("button", { name: /^Save/ }).click();
  await expect(page.getByRole("button", { name: "Saved" })).toBeDisabled();

  await page.getByRole("button", { name: "Print", exact: true }).click();
  const first = (await downloadPdf(page)).text;
  expect(first).toContain("Pallets (extra) $30.00 per pallet");
  expect(first).toContain("1,000: 4 pallets, $120.00");
  expect(first).toContain("2,000: 7 pallets, $210.00");

  const won = await rpc.convertQuote({
    quoteNo: quote.quoteNo,
    boughtIn: "receive_to_stock",
    palletQty: 300,
    order: { breakSeq: 1, quantity: 1000, requiredDate: businessDaysFromToday(10) },
  });

  // The item has it; a change there is for later orders.
  await page.goto(`/specs/${won.specNo}`);
  const fact = page.locator("dt", { hasText: /^Price per pallet$/ }).locator("xpath=..");
  await expect(fact).toContainText("$30.00 a pallet");
  await fact.getByRole("button", { name: "Edit price per pallet" }).click();
  const dialog = page.getByRole("dialog", { name: "Price per pallet" });
  await dialog.getByRole("textbox", { name: "Price per pallet ($)" }).fill("35");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden();
  await expect(fact).toContainText("$35.00 a pallet");

  // The order keeps the price it was entered at, as an estimate.
  await page.goto(`/orders/${won.salesOrderNo}`);
  const pallets = page.getByRole("listitem").filter({ hasText: "Pallets, line 1 (estimate)" });
  await expect(pallets).toContainText("4 pallets × $30.00");
  await expect(pallets).toContainText("$120.00");
  await page.goto(`/orders/${won.salesOrderNo}/acknowledgement`);
  const ack = (await downloadPdf(page)).text;
  const row = between(ack, "Pallets (estimate)", "Total ");
  expect(row).toContain("the final pallet count is billed on the invoice");
  expect(row).toContain("120.00");

  // What shipped went on two pallets, so two are billed; staff can recount before it is issued.
  const order = await rpc.getSalesOrder({ orderNo: won.salesOrderNo });
  const line = order.lines[0]!;
  await rpc.adjustStock({
    partId: line.partId,
    quantityDelta: 600,
    reasonText: "ZZ e2e stock",
  });
  const { invoiceNo } = await rpc.createDespatch({
    customerCode: customer.code,
    lines: [{ salesOrderLineId: line.id, quantity: 600, palletCount: 2 }],
  });
  await page.goto(`/invoices/${invoiceNo}`);
  const billed = page.getByRole("row").filter({ hasText: "Pallets (charge)" });
  await expect(billed).toContainText("$60.00");
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const edit = page.getByRole("dialog", { name: `Edit invoice ${invoiceNo}` });
  await expect(edit.getByLabel("Quantity, line 1")).toHaveCount(0);
  await edit.getByLabel("Quantity, line 2").fill("3");
  await edit.getByRole("button", { name: "Save invoice" }).click();
  await expect(edit).toBeHidden();
  await expect(billed).toContainText("$90.00");
});

test("a new quote charges the standard 40 × 48 pallet at $12, and staff take it off or quote a custom pallet", async ({
  page,
  rpc,
}) => {
  await rpc.updateQuotingSettings({
    settings: {
      palletPrices: [
        { name: "Standard", size: "40 × 48", price: 12, isDefault: true },
        { name: "Oversize", price: null, isDefault: false },
      ],
    },
  });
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
  await page.goto(`/quotes/${quote.quoteNo}/print`);
  const standard = (await downloadPdf(page)).text;
  expect(standard).toContain("40 × 48 pallets (extra) $12.00 per pallet");
  expect(standard).toContain("1,000: 4 pallets, $48.00");

  // Taken off: nothing about pallets prints.
  await openQuote(page, quote);
  await price.selectOption({ label: "No pallet charge" });
  await expect(panel).not.toContainText("40 × 48 pallet");
  await page.getByRole("button", { name: /^Save/ }).click();
  await expect(page.getByRole("button", { name: "Saved" })).toBeDisabled();
  await page.goto(`/quotes/${quote.quoteNo}/print`);
  const none = (await downloadPdf(page)).text;
  expect(none).toContain("ZZ standard charge");
  expect(none).not.toContain("allet");

  // A custom pallet: its own size and a bigger price.
  await openQuote(page, quote);
  await price.selectOption({ label: "Custom pallet" });
  await panel.getByRole("textbox", { name: "Custom pallet size" }).fill("48 × 48");
  await panel.getByRole("textbox", { name: "Custom pallet price" }).fill("35");
  await expect(panel).toContainText("48 × 48 pallet · 1,000: 4 pallets $140.00");
  await page.getByRole("button", { name: /^Save/ }).click();
  await expect(page.getByRole("button", { name: "Saved" })).toBeDisabled();
  await page.reload();
  await expect(price.locator("option:checked")).toHaveText("Custom pallet");
  await expect(panel.getByRole("textbox", { name: "Custom pallet size" })).toHaveValue("48 × 48");
  await page.goto(`/quotes/${quote.quoteNo}/print`);
  const custom = (await downloadPdf(page)).text;
  expect(custom).toContain("48 × 48 pallets (extra) $35.00 per pallet");
  expect(custom).toContain("2,000: 7 pallets, $245.00");
});

test("Apply to items says how many items each choice changes before it changes any", async ({
  page,
  rpc,
}) => {
  await rpc.updateQuotingSettings({
    settings: {
      palletPrices: [
        { name: "Standard", size: "40 × 48", price: 12, isDefault: true },
        { name: "Oversize", price: null, isDefault: false },
      ],
    },
  });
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
  await expect(dialog).toContainText(
    /No item will change\.|[\d,]+ items? will change to \$12\.00 a pallet\./,
  );
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
});

test("free pallets read as included, and a quote with no default price starts with no pallet charge", async ({
  page,
  rpc,
}) => {
  await rpc.updateQuotingSettings({
    settings: { palletPrices: PALLET_PRICES.map((p) => ({ ...p, price: null })) },
  });
  const { quote } = await slottedQuote(rpc, "ZZ charge unsaid");
  await openQuote(page, quote);
  const price = pricePanel(page).getByRole("combobox", { name: "Price per pallet" });
  await expect(price.locator("option:checked")).toHaveText("No pallet charge");
  await expect(page.getByRole("button", { name: "Saved" })).toBeDisabled();
  await price.selectOption({ label: "Free" });
  await page.getByRole("button", { name: /^Save/ }).click();
  await expect(page.getByRole("button", { name: "Saved" })).toBeDisabled();
  await page.goto(`/quotes/${quote.quoteNo}/print`);
  expect((await downloadPdf(page)).text).toContain("Pallets included");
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
  await tooling.getByRole("button", { name: "Cutting die", exact: true }).click();
  await tooling.getByRole("textbox", { name: "Cutting die amount" }).fill("250");
  await expect(pricePanel(page)).toContainText("Printing plates to be confirmed");
  await expect(pricePanel(page)).toContainText("Cutting die $250.00");
  await page.getByRole("button", { name: /^Save/ }).click();
  await expect(page.getByRole("button", { name: "Saved" })).toBeDisabled();

  await page.goto(`/quotes/${quote.quoteNo}/print`);
  const { text } = await downloadPdf(page);
  // No amount for the plates, only that it is to come.
  expect(text).toContain("Printing plates (one-time) To be confirmed");
  expect(text).toContain("Cutting die (one-time) $250.00 lot $250.00");

  await openQuote(page, quote);
  await page.getByRole("button", { name: "Convert to order" }).click();
  const convert = page.getByRole("dialog", {
    name: `Convert quote ${quote.reference} to an order`,
  });
  const charges = convert.getByRole("group", { name: "Charges to be confirmed" });
  await expect(charges.getByRole("textbox")).toHaveCount(1);
  await charges.getByRole("textbox", { name: "Printing plates ($)" }).fill("410");
  await convert.getByRole("button", { name: "Change", exact: true }).click();
  await convert.getByRole("combobox", { name: "Supply" }).click();
  await page.getByRole("option", { name: "Buy it in, receive into stock" }).click();
  await convert.getByRole("button", { name: "Create order" }).click();
  await expect(convert).toBeHidden();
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
  await form.getByLabel("Description").fill("ZZ Robin Rep");
  await form.getByLabel("Email").fill("zz.robin@example.com");
  await form.getByLabel("Phone").fill("555-0142");
  await form.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("row").filter({ hasText: code })).toContainText(
    "zz.robin@example.com · 555-0142",
  );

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

  await page.goto(`/quotes/${quote.quoteNo}/print`);
  const copy = (await downloadPdf(page)).text;
  const contact = between(copy, "YOUR CONTACT", "Our ref");
  expect(contact).toContain("ZZ Robin Rep");
  expect(contact).toContain("555-0142");
  expect(contact).toContain("zz.robin@example.com");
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
  await page.getByRole("button", { name: "Save settings" }).click();
  await expect(page.getByText("Quoting settings saved")).toBeVisible();
  await page.goto(`/quotes/${quote.quoteNo}/print`);
  const signed = (await downloadPdf(page)).text;
  expect(signed).toContain("Approved by:");
  expect(signed).toContain("ZZ Signer");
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
