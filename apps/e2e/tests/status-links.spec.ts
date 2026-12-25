import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday, shownDate } from "./dates.ts";
import { rpc, testCode } from "./print-helpers.ts";

test.use({ storageState: STAFF_STATE });

/** A ZZ customer and an order for 1,000 at 1.25 with a PO, due in three weeks. */
async function newOrder(request: Parameters<typeof rpc>[0]) {
  const code = testCode();
  await rpc(request, "createCustomer", { code, name: `ZZ Status ${code}` });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ status carton",
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo: spec.specNo,
    breaks: [{ quantity: 1000, priceEach: 1.25 }],
  });
  await rpc(request, "setSpecStatus", { specNo: spec.specNo, status: "approved" });
  const dueOn = businessDaysFromToday(21);
  const created = await rpc<{ order: { orderNo: number } }>(request, "createOrderFromSpec", {
    specNo: spec.specNo,
    quantity: 1000,
    price: 1.25,
    dueOn,
    customerPo: "ZZ-PO-77",
  });
  return { code, orderNo: created.order.orderNo, dueOn };
}

test("staff send a customer a status link, and revoking it closes the page", async ({
  page,
  request,
  browser,
}) => {
  const { orderNo } = await newOrder(request);
  await page.goto(`/orders/${orderNo}`);
  const panel = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "Customer status link" }) });
  await expect(panel.getByText("No links yet")).toBeVisible();

  await panel.getByRole("button", { name: "New link" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText(`order ${orderNo}`);
  await dialog.getByRole("button", { name: "Create link" }).click();
  await expect(dialog.getByRole("heading", { name: "Copy the link now" })).toBeVisible();
  const url = await dialog.getByRole("textbox", { name: "Status link" }).inputValue();
  expect(url).toMatch(/\/s\/[A-Za-z0-9_-]{43}$/);
  await dialog.getByRole("button", { name: "Done" }).click();

  const links = panel.getByRole("list", { name: "Status links" });
  await expect(links.getByRole("listitem")).toHaveCount(1);
  await expect(links).toContainText("Active");
  await expect(links).toContainText("by zz-e2e");
  await expect(links).toContainText("Expires after");

  // The customer opens it with no session at all.
  const baseURL = test.info().project.use.baseURL;
  const customer = await browser.newContext(baseURL ? { baseURL } : {});
  try {
    const view = await customer.newPage();
    await view.goto(url);
    await expect(view.getByRole("heading", { name: "Order status" })).toBeVisible();
    const order = view.getByRole("region", { name: `Order ${orderNo}` });
    await expect(order).toContainText("ZZ-PO-77");
    await expect(order).toContainText("ZZ status carton");
    await expect(order).toContainText("In production");
    await expect(order).toContainText("0 of 1,000 shipped");
    await expect(order).toContainText("Expected to ship");
    // No prices, and nothing of the staff side.
    const text = ((await view.locator("main").textContent()) ?? "").toLowerCase();
    for (const hidden of ["1.25", "1,250", "$", "zz-e2e", "@rlpackaging.ca"]) {
      expect(text).not.toContain(hidden);
    }
    await expect(view.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);

    // A made-up token gets the neutral page.
    await view.goto(`/s/${"A".repeat(43)}`);
    await expect(view.getByRole("heading", { name: "This link is no longer valid" })).toBeVisible();

    // Staff revoke it; the customer's link stops working.
    await panel.getByRole("button", { name: "Revoke" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Revoke link" }).click();
    await expect(links).toContainText("Revoked");
    await expect(panel.getByRole("button", { name: "Revoke" })).toHaveCount(0);

    await view.goto(url);
    await expect(view.getByRole("heading", { name: "This link is no longer valid" })).toBeVisible();
    await expect(view.getByText("ZZ status carton")).toHaveCount(0);
  } finally {
    await customer.close();
  }
});

test("the order is in the page's HTML: it shows without JavaScript, which counts no view", async ({
  request,
  browser,
}) => {
  const { orderNo, dueOn } = await newOrder(request);
  const { token } = await rpc<{ token: string }>(request, "createStatusLink", { orderNo });
  const viewCount = async () =>
    (await rpc<ReadonlyArray<{ viewCount: number }>>(request, "listStatusLinks", { orderNo }))[0]
      ?.viewCount;
  const baseURL = test.info().project.use.baseURL;
  const customer = (javaScriptEnabled: boolean) =>
    browser.newContext({ javaScriptEnabled, ...(baseURL ? { baseURL } : {}) });

  const plain = await customer(false);
  try {
    const view = await plain.newPage();
    const response = await view.goto(`/s/${token}`);
    expect(response?.status()).toBe(200);
    expect(response?.headers()["cache-control"]).toContain("no-store");
    const order = view.getByRole("region", { name: `Order ${orderNo}` });
    await expect(order).toContainText("ZZ status carton");
    await expect(order).toContainText("0 of 1,000 shipped");
    await expect(order).toContainText(shownDate(dueOn));
    const wrong = await view.goto(`/s/${"A".repeat(43)}`);
    expect(wrong?.status()).toBe(200);
    await expect(view.getByRole("heading", { name: "This link is no longer valid" })).toBeVisible();
  } finally {
    await plain.close();
  }
  // An email scanner reads the page the same way: not the customer opening it.
  expect(await viewCount()).toBe(0);

  const real = await customer(true);
  try {
    const view = await real.newPage();
    const problems: Array<string> = [];
    view.on("console", (m) => {
      if (m.type() === "error" && /hydrat/i.test(m.text())) problems.push(m.text());
    });
    const addresses: Array<string> = [];
    view.on("request", (r) => {
      if (r.resourceType() !== "document") addresses.push(r.url());
    });
    await view.goto(`/s/${token}`);
    await expect.poll(viewCount).toBe(1);
    await expect(view.getByRole("region", { name: `Order ${orderNo}` })).toBeVisible();
    expect(problems).toEqual([]);
    expect(addresses.filter((url) => url.includes(token))).toEqual([]);
  } finally {
    await real.close();
  }
});

test("the status page lists a line's call-offs with their dates", async ({ page, request }) => {
  const { orderNo } = await newOrder(request);
  const order = await rpc<{
    customerCode: string;
    lines: ReadonlyArray<{ id: number; worksOrderNo: number }>;
  }>(request, "getSalesOrder", { orderNo });
  const line = order.lines[0];
  if (line === undefined) throw new Error("the order has no line");
  await rpc(request, "setCallOffs", {
    lineId: line.id,
    callOffs: [
      { dueOn: businessDaysFromToday(5), quantity: 300, reference: "ZZREL-1" },
      { dueOn: businessDaysFromToday(35), quantity: 300, reference: "ZZREL-2" },
      { dueOn: businessDaysFromToday(65), quantity: 300, reference: "ZZREL-3" },
    ],
  });
  await rpc(request, "bookToStock", { woNo: line.worksOrderNo, quantity: 600 });
  await rpc(request, "createDespatch", {
    customerCode: order.customerCode,
    lines: [{ salesOrderLineId: line.id, quantity: 300 }],
  });
  const { token } = await rpc<{ token: string }>(request, "createStatusLink", { orderNo });

  await page.goto(`/s/${token}`);
  const deliveries = page.getByRole("list", { name: "Deliveries of item 1" });
  const rows = deliveries.getByRole("listitem");
  await expect(rows).toHaveCount(4);
  await expect(rows.nth(0)).toContainText(/ZZREL-1.*Shipped/);
  await expect(rows.nth(1)).toContainText(/ZZREL-2.*Ready to ship/);
  await expect(rows.nth(2)).toContainText(/ZZREL-3.*In production/);
  await expect(rows.nth(3)).toContainText("100 not yet scheduled");
  const card = page.getByRole("region", { name: `Order ${orderNo}` });
  await expect(card).toContainText("Next delivery expected");
  await expect(card).not.toContainText("To be confirmed");
});

test("a customer link lists every open order of the customer", async ({ page, request }) => {
  const first = await newOrder(request);
  await page.goto(`/customers/${first.code}`);
  const panel = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "Customer status link" }) });
  await panel.getByRole("button", { name: "New link" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("this customer's open orders");
  await dialog.getByRole("combobox").click();
  await page.getByRole("option", { name: "Never expires" }).click();
  await dialog.getByRole("button", { name: "Create link" }).click();
  const url = await dialog.getByRole("textbox", { name: "Status link" }).inputValue();
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(panel).toContainText("No expiry");

  await page.goto(url);
  await expect(page.getByRole("region", { name: `Order ${first.orderNo}` })).toBeVisible();
});

test("a lost link is replaced: the old one stops working and the new one can be copied", async ({
  page,
  request,
  browser,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const { code, orderNo } = await newOrder(request);
  const { token: oldToken } = await rpc<{ token: string }>(request, "createStatusLink", {
    orderNo,
  });

  // A just-made link says this is the one time to copy it.
  await page.goto(`/customers/${code}`);
  const customerPanel = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "Customer status link" }) });
  await customerPanel.getByRole("button", { name: "New link" }).click();
  let dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Create link" }).click();
  await expect(dialog.getByRole("note")).toContainText(
    "This is the only time the full link is shown",
  );
  await dialog.getByRole("button", { name: "Done" }).click();
  const customerLinks = customerPanel.getByRole("list", { name: "Status links" });
  await expect(customerLinks.getByRole("button", { name: "Replace link" })).toBeVisible();

  // The order's link was made elsewhere and never copied: replace it.
  await page.goto(`/orders/${orderNo}`);
  const panel = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "Customer status link" }) });
  const links = panel.getByRole("list", { name: "Status links" });
  await expect(links.getByRole("listitem")).toHaveCount(1);
  await expect(links).toContainText(`/s/${oldToken.slice(0, 6)}`);
  await links.getByRole("button", { name: "Replace link" }).click();
  dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "Replace this link?" })).toBeVisible();
  await expect(dialog).toContainText("stops working straight away");
  await dialog.getByRole("button", { name: "Replace link" }).click();
  await expect(dialog.getByRole("heading", { name: "Copy the link now" })).toBeVisible();
  await expect(dialog).toContainText("The old link has stopped working");
  const url = await dialog.getByRole("textbox", { name: "Status link" }).inputValue();
  expect(url).toMatch(/\/s\/[A-Za-z0-9_-]{43}$/);
  expect(url).not.toContain(oldToken);
  await dialog.getByRole("button", { name: "Copy link" }).click();
  await expect(dialog.getByRole("button", { name: "Copied" })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(url);
  await dialog.getByRole("button", { name: "Done" }).click();

  await expect(links.getByRole("listitem")).toHaveCount(2);
  await expect(links.getByRole("listitem").nth(0)).toContainText("Active");
  await expect(links.getByRole("listitem").nth(1)).toContainText("Revoked");
  await expect(links.getByRole("button", { name: "Replace link" })).toHaveCount(1);

  const baseURL = test.info().project.use.baseURL;
  const customer = await browser.newContext(baseURL ? { baseURL } : {});
  try {
    const view = await customer.newPage();
    await view.goto(`/s/${oldToken}`);
    await expect(view.getByRole("heading", { name: "This link is no longer valid" })).toBeVisible();
    await view.goto(url);
    await expect(view.getByRole("region", { name: `Order ${orderNo}` })).toBeVisible();
  } finally {
    await customer.close();
  }
});
