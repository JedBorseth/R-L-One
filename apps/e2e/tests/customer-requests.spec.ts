import { expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { rpc, testCode } from "./print-helpers.ts";

test.use({ storageState: STAFF_STATE });

/** A ZZ customer with an approved item ordered once before. */
async function customerWithItem(request: Parameters<typeof rpc>[0]) {
  const code = testCode();
  await rpc(request, "createCustomer", { code, name: `ZZ Requests ${code}` });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ repeat carton",
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo: spec.specNo,
    breaks: [{ quantity: 1000, priceEach: 1.25 }],
  });
  await rpc(request, "setSpecStatus", { specNo: spec.specNo, status: "approved" });
  await rpc(request, "createOrderFromSpec", {
    specNo: spec.specNo,
    quantity: 1000,
    price: 1.25,
    dueOn: businessDaysFromToday(15),
  });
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

test("a customer sends quote and order requests that staff decide", async ({ page, request }) => {
  const { code, specNo } = await customerWithItem(request);

  // Staff open a customer link to requests.
  await page.goto(`/customers/${code}`);
  const panel = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "Customer status link" }) });
  await panel.getByRole("button", { name: "New link" }).click();
  const dialog = page.getByRole("dialog");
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
    await expect(mine).toContainText("Waiting for us");
    await expect(mine).toContainText("ZZ-PO-PORTAL");

    // A quote for something new.
    await requests.getByRole("button", { name: "Ask for a quote" }).click();
    const quote = view.getByRole("form", { name: "Ask for a quote" });
    await quote.getByLabel("Your name").fill("ZZ Buyer");
    await quote.getByLabel("What is it?").fill("ZZ mailer for books");
    await quote.getByLabel("Quantities").fill("500, 1000");
    await quote.getByRole("button", { name: "Send quote request" }).click();
    await expect(mine.getByRole("listitem")).toHaveCount(2);

    // Staff see both, and turn the order request into an order.
    await page.goto(`/customer-requests?customer=${code}`);
    const rows = page.getByRole("row");
    await expect(rows.filter({ hasText: "ZZ mailer for books" })).toHaveCount(1);
    await rows.filter({ hasText: "Repeat order" }).getByRole("link").first().click();
    await expect(page.getByRole("heading", { name: /Repeat order request \d+/ })).toBeVisible();
    await page.getByRole("button", { name: "Create order" }).click();
    const accept = page.getByRole("dialog");
    await expect(accept.getByLabel("Quantity")).toHaveValue("2000");
    await accept.getByLabel("Reply to the customer (optional)").fill("Thanks, booked in.");
    await accept.getByRole("button", { name: "Enter order" }).click();
    await expect(page).toHaveURL(/\/orders\/\d+$/);
    const orderNo = page.url().split("/").pop();

    // And decline the quote request with a reply.
    await page.goto(`/customer-requests?customer=${code}&kind=quote`);
    await page.getByRole("row").filter({ hasText: "ZZ mailer" }).getByRole("link").first().click();
    await page.getByRole("button", { name: "Decline", exact: true }).click();
    const decline = page.getByRole("dialog");
    await decline.getByLabel("Reply to the customer").fill("We don't make mailers.");
    await decline.getByRole("button", { name: "Decline request" }).click();
    await expect(page.getByRole("heading", { name: /Quote request \d+/ })).toContainText(
      "Declined",
    );

    // The customer sees both outcomes.
    await view.reload();
    await expect(mine).toContainText(`our order ${orderNo}`);
    await expect(mine).toContainText("Thanks, booked in.");
    await expect(mine).toContainText("Declined");
    await expect(mine).toContainText("We don't make mailers.");
    const text = ((await view.locator("main").textContent()) ?? "").toLowerCase();
    for (const hidden of ["1.25", "$", "@rlpackaging.ca"]) expect(text).not.toContain(hidden);
  } finally {
    await close();
  }
});

test("a link without requests shows no request forms", async ({ page, request }) => {
  const { code } = await customerWithItem(request);
  const { token } = await rpc<{ token: string }>(request, "createStatusLink", {
    customerCode: code,
  });
  await page.goto(`/s/${token}`);
  await expect(page.getByRole("heading", { name: "Order status" })).toBeVisible();
  await expect(page.getByText("ZZ repeat carton")).toBeVisible();
  await expect(page.getByRole("region", { name: "Requests" })).toHaveCount(0);
});
