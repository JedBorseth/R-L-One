import type { Page } from "@playwright/test";
import { businessDaysFromToday } from "./dates.ts";
import { expect, type Rpc, test } from "./fixtures.ts";
import { customerNamed, orderItem, priceAndApprove } from "./records.ts";
import { fillIn, openDialog, rowWith, says } from "./screen.ts";

/** A ZZ customer with an approved item ordered once before. */
async function customerWithItem(rpc: Rpc) {
  const code = await customerNamed(rpc, "ZZ Requests");
  const spec = await rpc.createSpec({ customerCode: code, description: "ZZ repeat carton" });
  await priceAndApprove(rpc, spec.specNo, [{ quantity: 1000, priceEach: 1.25 }]);
  await orderItem(rpc, spec.specNo, 1000, { price: 1.25, dueIn: 15 });
  return { code, specNo: spec.specNo };
}

/** Opens the customer's page in a context with no session. */
async function asCustomer(page: Page, url: string) {
  const baseURL = test.info().project.use.baseURL;
  const context = await page
    .context()
    .browser()!
    .newContext(baseURL ? { baseURL } : {});
  const view = await context.newPage();
  await view.goto(url);
  return { view, close: () => context.close() };
}

test("a customer sends quote and order requests that staff decide", async ({ page, rpc }) => {
  const { code, specNo } = await customerWithItem(rpc);

  // Staff open a customer link to requests.
  await page.goto(`/customers/${code}?tab=details`);
  const panel = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "Customer status link" }) });
  const dialog = await openDialog(panel, "New link");
  await dialog.getByRole("checkbox", { name: "Let them send requests" }).check();
  await dialog.getByRole("button", { name: "Create link" }).click();
  const url = await dialog.getByRole("textbox", { name: "Status link" }).inputValue();
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(panel).toContainText("Takes requests");

  const { view, close } = await asCustomer(page, url);
  try {
    const requests = view.getByRole("region", { name: "Requests" });
    await expect(requests).toContainText("No requests yet.");

    // A repeat order of the item they buy.
    await requests.getByRole("button", { name: "Order again" }).click();
    const order = view.getByRole("form", { name: "Order again" });
    await order.getByLabel("Your name").fill("ZZ Buyer");
    await expect(order.getByRole("combobox", { name: "Item" })).toContainText(specNo);
    await order.getByLabel("Quantity", { exact: true }).fill("2000");
    await order.getByLabel("Wanted by").fill(businessDaysFromToday(20));
    await order.getByLabel("Your PO (optional)").fill("ZZ-PO-PORTAL");
    await order.getByRole("button", { name: "Send order request" }).click();
    const mine = requests.getByRole("list", { name: "Your requests" });
    await expect(mine.getByRole("listitem")).toHaveCount(1);
    await says(mine, "Waiting for us", "ZZ-PO-PORTAL");

    // A quote for something new.
    await requests.getByRole("button", { name: "Ask for a quote" }).click();
    const quote = view.getByRole("form", { name: "Ask for a quote" });
    await fillIn(quote, { "Your name": "ZZ Buyer", "What is it?": "ZZ mailer for books" });
    await fillIn(quote, { Quantities: "500, 1000", "Size (optional)": "12 1/2 x 8 x 6" });
    await quote.getByRole("button", { name: "Send quote request" }).click();
    await expect(mine.getByRole("listitem")).toHaveCount(2);

    // Staff see both, and turn the order request into an order.
    await page.goto(`/customer-requests?customer=${code}`);
    const rows = page.getByRole("row");
    await expect(rows.filter({ hasText: "ZZ mailer for books" })).toHaveCount(1);
    await rows.filter({ hasText: "Repeat order" }).getByRole("link").first().click();
    await expect(page.getByRole("heading", { name: /Repeat order request \d+/ })).toBeVisible();
    const accept = await openDialog(page, "Create order");
    await expect(accept.getByLabel("Quantity")).toHaveValue("2000");
    await accept.getByLabel("Reply to the customer (optional)").fill("Thanks, booked in.");
    await accept.getByRole("button", { name: "Enter order" }).click();
    await expect(page).toHaveURL(/\/orders\/\d+$/);
    const orderNo = page.url().split("/").pop();

    // And decline the quote request with a reply. A quote would start at what they asked for.
    await page.goto(`/customer-requests?customer=${code}&kind=quote`);
    await rowWith(page, "ZZ mailer").getByRole("link").first().click();
    await expect(page.getByRole("navigation", { name: "breadcrumb" })).toContainText(/Request \d+/);
    const create = await openDialog(page, "Create quote");
    await expect(create).toContainText("Quoted at 12.5 × 8 × 6 in, for 500, 1,000.");
    await page.keyboard.press("Escape");
    await expect(create).toBeHidden();
    const decline = await openDialog(page, "Decline", undefined, { exact: true });
    await decline.getByLabel("Reply to the customer").fill("We don't make mailers.");
    await decline.getByRole("button", { name: "Decline request" }).click();
    await expect(page.getByRole("heading", { name: /Quote request \d+/ })).toContainText(
      "Declined",
    );

    // The customer sees both outcomes.
    await view.reload();
    await says(mine, `our order ${orderNo}`, "Thanks, booked in.", "Declined");
    await expect(mine).toContainText("We don't make mailers.");
    const text = ((await view.locator("main").textContent()) ?? "").toLowerCase();
    for (const hidden of ["1.25", "$", "@rlpackaging.ca"]) expect(text).not.toContain(hidden);
  } finally {
    await close();
  }
});
