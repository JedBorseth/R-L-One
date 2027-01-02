import type { Page } from "@playwright/test";
import { businessDaysFromToday } from "./dates.ts";
import { expect, type Rpc, test } from "./fixtures.ts";
import { pickCustomer } from "./pickers.ts";
import { newJob } from "./print-helpers.ts";
import { newCustomer, newQuote, openQuote, sendButton } from "./quotes-helpers.ts";

test.setTimeout(120_000);

/** An approved item quoted at 500 for 2.00 and 1,000 for 1.50 each. */
async function approvedItem(rpc: Rpc, customerCode: string) {
  const { specNo } = await rpc.createSpec({
    customerCode,
    description: "ZZ sales carton",
  });
  await rpc.setSpecQtyBreaks({
    specNo,
    breaks: [
      { quantity: 500, totalCostPer1000: 1300, priceEach: 2 },
      { quantity: 1000, totalCostPer1000: 1000, priceEach: 1.5 },
    ],
  });
  await rpc.setSpecStatus({ specNo, status: "approved" });
  return specNo;
}

const openCustomer = async (page: Page, code: string, name: string) => {
  await page.goto(`/customers/${code}`);
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
};

test("two people editing a customer and a contact keep each other's changes", async ({
  page,
  context,
  rpc,
}) => {
  const { code, name } = await newCustomer(rpc);
  const contact = await rpc.createContact({
    customerCode: code,
    surname: "Zzshared",
  });
  const other = await context.newPage();
  await openCustomer(page, code, name);
  await openCustomer(other, code, name);

  // Both open Edit; one puts the account on stop, the other changes the phone number.
  const sheet = page.getByRole("dialog", { name: `Edit ${name}` });
  const theirs = other.getByRole("dialog", { name: `Edit ${name}` });
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await other.getByRole("button", { name: "Edit", exact: true }).click();
  await theirs.getByLabel("Credit status").click();
  await other.getByRole("option", { name: "On stop" }).click();
  await theirs.getByRole("button", { name: "Save" }).click();
  await expect(theirs).toBeHidden();
  await sheet.getByLabel("Phone").fill("555-0142");
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(sheet).toBeHidden();
  await expect
    .poll(() => rpc.getCustomer({ code }))
    .toMatchObject({ creditStatus: "on_stop", phone: "555-0142" });

  // The same on a contact: one adds an email, the other a mobile number.
  const edit = async (on: Page) => {
    await on.getByRole("tab", { name: /Contacts/ }).click();
    await on.getByRole("button", { name: "Actions for Zzshared" }).click();
    await on.getByRole("menuitem", { name: "Edit" }).click();
    return on.getByRole("dialog", { name: "Edit contact" });
  };
  const mine = await edit(page);
  const hers = await edit(other);
  await hers.getByLabel("Email").fill("zz.shared@example.com");
  await hers.getByRole("button", { name: "Save" }).click();
  await expect(hers).toBeHidden();
  await mine.getByLabel("Mobile").fill("555-0188");
  await mine.getByRole("button", { name: "Save" }).click();
  await expect(mine).toBeHidden();
  const contacts = await rpc.listContacts({ customerCode: code });
  expect(contacts.find((c) => c.id === contact.id)).toMatchObject({
    email: "zz.shared@example.com",
    mobile: "555-0188",
  });
});

test("a call-off schedule someone else has saved is not wiped, and ends with its line", async ({
  page,
  context,
  rpc,
}) => {
  const { orderNo } = await newJob(rpc);
  const other = await context.newPage();
  const open = async (on: Page) => {
    await on.goto(`/orders/${orderNo}`);
    await on.getByRole("button", { name: "Schedule call-offs" }).click({ timeout: 30_000 });
    return on.getByRole("dialog", { name: "Call-offs for line 1" });
  };
  const mine = await open(page);
  const theirs = await open(other);
  await theirs.getByLabel("Due date, call-off 1").fill(businessDaysFromToday(20));
  await theirs.getByLabel("Quantity, call-off 1").fill("600");
  await theirs.getByLabel("Reference, call-off 1").fill("ZZREL-1");
  await theirs.getByRole("button", { name: "Save schedule" }).click();
  await expect(theirs).toBeHidden();

  await mine.getByLabel("Due date, call-off 1").fill(businessDaysFromToday(40));
  await mine.getByLabel("Quantity, call-off 1").fill("300");
  await mine.getByRole("button", { name: "Save schedule" }).click();
  await expect(mine.getByRole("alert")).toContainText("changed since you opened them");

  const order = await rpc.getSalesOrder({
    orderNo,
  });
  await rpc.cancelOrderLine({ lineId: order.lines[0]!.id });
  await page.goto(`/orders/${orderNo}`);
  const schedule = page.getByRole("region", { name: "Call-offs for line 1" });
  await expect(schedule).toContainText("ZZREL-1");
  await expect(schedule).toContainText("Remaining0");
  await expect(schedule).toContainText("Cancelled");
});

test("a customer's quantities are read as they wrote them, or not at all", async ({
  page,
  browser,
  rpc,
}) => {
  const { code } = await newCustomer(rpc);
  const specNo = await approvedItem(rpc, code);
  await rpc.createOrderFromSpec({
    specNo,
    quantity: 1000,
    dueOn: businessDaysFromToday(15),
  });
  await page.goto(`/customers/${code}?tab=details`);
  const panel = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "Customer status link" }) });
  await panel.getByRole("button", { name: "New link" }).click({ timeout: 30_000 });
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("checkbox", { name: "Let them send requests" }).check();
  await dialog.getByRole("button", { name: "Create link" }).click();
  const url = await dialog.getByRole("textbox", { name: "Status link" }).inputValue();

  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  try {
    const view = await context.newPage();
    await view.goto(new URL(url, page.url()).toString());
    await view.getByRole("button", { name: "Ask for a quote" }).click({ timeout: 30_000 });
    const quote = view.getByRole("form", { name: "Ask for a quote" });
    const quantities = quote.getByLabel("Quantities");
    await quantities.fill("2,500 and 5k");
    await expect(quote.getByTestId("read-as")).toHaveText("We read this as 2,500 and 5,000.");
    await quantities.fill("700.5");
    await expect(quote).toContainText("Give up to six whole quantities");
    await quote.getByLabel("Your name").fill("ZZ Buyer");
    await quote.getByLabel("What is it?").fill("ZZ tray");
    await expect(quote.getByRole("button", { name: "Send quote request" })).toBeDisabled();
    await quantities.fill("2,500");
    await quote.getByRole("button", { name: "Send quote request" }).click();
    await expect(quote).toBeHidden();

    await view.getByRole("button", { name: "Order again" }).click();
    const order = view.getByRole("form", { name: "Order again" });
    await order.getByLabel("Quantity", { exact: true }).fill("1000.5");
    await expect(order).toContainText("Give a whole quantity");
  } finally {
    await context.close();
  }
  const requests = await rpc.listCustomerRequests({ customerCode: code });
  expect(requests.map((r) => r.quantities)).toEqual([[2500]]);
});

test("an order line takes whole quantities, and an emptied price comes back", async ({
  page,
  rpc,
}) => {
  const { code } = await newCustomer(rpc);
  const specNo = await approvedItem(rpc, code);
  await page.goto(`/orders/new?customer=${code}&spec=${specNo}`);
  const line = page.getByRole("region", { name: "Line 1", exact: true });
  await line.getByLabel("Quantity").fill("1000", { timeout: 30_000 });
  const price = line.getByLabel("Price each");
  await expect(price).toHaveValue("1.5");
  await price.fill("9");
  await price.fill("");
  await price.blur();
  await expect(price).toHaveValue("1.5");
  await line.getByLabel("Quantity").fill("500");
  await expect(price).toHaveValue("2");
  // More decimals than are kept are rounded before the value is worked out.
  await line.getByLabel("Quantity").fill("10000");
  await price.fill("0.123456");
  await expect(line).toContainText("$1,230.00");
});

test("lists are narrowed to a customer looked up by name", async ({ page, rpc }) => {
  const { code, name } = await newCustomer(rpc);
  for (const path of ["/order-lines", "/prices", "/samples", "/customer-requests"]) {
    await page.goto(path);
    await pickCustomer(page, code, name);
    await expect(page).toHaveURL(new RegExp(`customer=(%22)?${code}`));
    await expect(page.getByText("Something went wrong")).toHaveCount(0);
  }
  // An address with a name where the code goes says so, and asks the server for nothing.
  await page.goto("/order-lines?customer=zz-kestrel%20auto");
  await expect(page.getByText("isn't a customer code").first()).toBeVisible();
  await expect(page.getByText("Something went wrong")).toHaveCount(0);
});

test("a customer's US$ and C$ orders are added up in C$", async ({ page, rpc }) => {
  const { code, name } = await newCustomer(rpc);
  const first = await approvedItem(rpc, code);
  const second = await approvedItem(rpc, code);
  const dueOn = businessDaysFromToday(15);
  await rpc.createOrderFromSpec({ specNo: first, quantity: 1000, dueOn });
  await rpc.updateCustomer({ code, currencyCode: "USD" });
  const { order } = await rpc.createOrderFromSpec({ specNo: second, quantity: 1000, dueOn });
  const total = Math.round(1500 + order.lines[0]!.lineValue * order.exchangeRate);
  await openCustomer(page, code, name);
  await expect(page.getByText(`$${total.toLocaleString("en-CA")}`).first()).toBeVisible();
  await expect(
    page.getByText("US$ orders and invoices at their order's rate").first(),
  ).toBeVisible();
});

test("a box with no length is flagged and can't be sent", async ({ page, rpc }) => {
  const customer = await newCustomer(rpc);
  const quote = await newQuote(rpc, { quoteType: "slotted", customerCode: customer.code });
  await openQuote(page, quote);
  await page.getByLabel("Length", { exact: true }).first().fill("0");
  await expect(page.getByText("Enter the length of the box").first()).toBeVisible();
  await page.keyboard.press("Control+s");
  await expect(page.getByRole("button", { name: "Saved", exact: true })).toBeVisible();
  await sendButton(page).click();
  const send = page.getByRole("dialog", { name: `Send quote ${quote.reference}` });
  await send.getByRole("textbox", { name: "Sent to" }).fill("zz.buyer@example.com");
  await send.getByRole("button", { name: "Mark sent" }).click();
  await expect(page.getByText("The box has no length.")).toBeVisible();
});

test("the order and sales order pages stay put on a phone", async ({ page, rpc }) => {
  const { orderNo } = await newJob(rpc);
  await page.setViewportSize({ width: 390, height: 844 });
  for (const path of [`/orders/${orderNo}`, "/orders", "/crm"]) {
    await page.goto(path);
    const list = page.getByRole("table").or(page.getByText("No CRM tasks match."));
    await expect(list.first()).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
      `${path} is wider than the screen`,
    ).toBeLessThanOrEqual(390);
  }
});
