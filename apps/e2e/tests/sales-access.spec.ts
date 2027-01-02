import { type APIRequestContext, expect, test } from "@playwright/test";
import { pageAs, STAFF_STATE } from "./auth.ts";
import { testCode } from "./test-codes.ts";

test.use({ storageState: STAFF_STATE });

/** Calls a staff RPC with the signed-in cookies and returns its success value. */
async function rpc<A = unknown>(
  request: APIRequestContext,
  tag: string,
  payload: unknown,
): Promise<A> {
  const response = await request.post("/rpc", {
    headers: { "content-type": "application/json" },
    data: { _tag: "Request", id: "1", tag, payload, headers: [] },
  });
  const body = await response.text();
  const messages = JSON.parse(body) as Array<{
    _tag: string;
    exit?: { _tag: string; value?: unknown };
  }>;
  const exit = messages.find((m) => m._tag === "Exit")?.exit;
  if (exit?._tag !== "Success") throw new Error(`${tag} failed: ${body}`);
  return exit.value as A;
}

/** An admin sets up a ZZ customer with a priced spec and a charge. */
async function pricedSpec(request: APIRequestContext) {
  const code = testCode();
  await rpc(request, "createCustomer", { code, name: `ZZ Access ${code}` });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: `ZZ access item ${code}`,
    length16ths: 293,
    width16ths: 200,
    depth16ths: 168,
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo: spec.specNo,
    breaks: [{ quantity: 500, totalCostPer1000: 900, priceEach: 1.25 }],
  });
  await rpc(request, "setSpecCharges", {
    specNo: spec.specNo,
    charges: [{ description: "ZZ cutting die", price: 345 }],
  });
  return { code, specNo: spec.specNo };
}

test("read-only staff see a customer without edit buttons or prices", async ({
  browser,
  request,
}) => {
  const { code } = await pricedSpec(request);
  const page = await pageAs(browser, ["readonly"]);
  try {
    await page.goto(`/customers/${code}`);
    await expect(page.getByRole("heading", { level: 1, name: `ZZ Access ${code}` })).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByRole("tab", { name: /Contacts/ })).toBeVisible();
    for (const name of ["Edit", "Add contact"]) {
      await expect(page.getByRole("button", { name, exact: true })).toHaveCount(0);
    }
    // Customer prices need prices.view.
    await expect(page.getByRole("tab", { name: "Prices" })).toHaveCount(0);

    await page.getByRole("tab", { name: /Contact log/ }).click();
    await expect(page.getByText("No contacts logged")).toBeVisible();
    await expect(page.getByRole("button", { name: "Log activity" })).toHaveCount(0);
    await page.getByRole("tab", { name: /CRM tasks/ }).click();
    await expect(page.getByText("No CRM tasks")).toBeVisible();
    await expect(page.getByRole("button", { name: "New task" })).toHaveCount(0);
  } finally {
    await page.context().close();
  }
});

test("read-only staff see an item's quantities but not its prices or costs", async ({
  browser,
  request,
}) => {
  const { specNo } = await pricedSpec(request);
  const page = await pageAs(browser, ["readonly"]);
  try {
    await page.goto(`/specs/${specNo}`);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(String(specNo), {
      timeout: 15_000,
    });
    await expect(page.getByRole("heading", { name: "Quantity breaks" })).toBeVisible();
    await expect(page.getByText("500+")).toBeVisible();
    await expect(page.getByText("Cost / 1,000")).toHaveCount(0);
    await expect(page.getByText("$1.25")).toHaveCount(0);
    await expect(page.getByText("ZZ cutting die")).toBeVisible();
    await expect(page.getByText("$345.00")).toHaveCount(0);
    await page.getByRole("tab", { name: "Samples" }).click();
    await expect(page.getByText("No samples.")).toBeVisible();
    await expect(page.getByRole("button", { name: "New sample" })).toHaveCount(0);
  } finally {
    await page.context().close();
  }
});

test("a link to a screen the role can't open is plain text, or not there", async ({
  browser,
  request,
}) => {
  const { code, specNo } = await pricedSpec(request);
  // Customers aren't the warehouse's: their name on an item leads nowhere.
  const warehouse = await pageAs(browser, ["warehouse"]);
  try {
    await warehouse.goto(`/specs/${specNo}`);
    const main = warehouse.getByRole("main");
    await expect(main.getByText(`ZZ Access ${code}`).first()).toBeVisible({ timeout: 15_000 });
    await expect(main.locator(`a[href^="/customers/"]`)).toHaveCount(0);
  } finally {
    await warehouse.context().close();
  }
  // Board to order shows costs, so read-only staff have no button to it.
  const readonly = await pageAs(browser, ["readonly"]);
  try {
    await readonly.goto("/stock/board");
    await expect(
      readonly.getByRole("link", { name: "Roll stock", exact: true }).last(),
    ).toBeVisible({ timeout: 15_000 });
    await expect(readonly.locator(`a[href^="/board-to-order"]`)).toHaveCount(0);
  } finally {
    await readonly.context().close();
  }
});

test("the shop floor's dashboard shows production without money or errors", async ({ browser }) => {
  const page = await pageAs(browser, ["shopfloor"]);
  try {
    await page.goto("/");
    await expect(page.getByRole("link", { name: /^Late jobs: / })).toBeVisible({
      timeout: 15_000,
    });
    await expect(
      page.getByRole("list", { name: "Shortcuts" }).getByRole("link", { name: /Machine tablet/ }),
    ).toBeVisible();
    await expect(page.getByRole("heading", { name: "Production load" })).toBeVisible();
    // Only the jobs: the order lines behind them are the office's.
    await expect(page.getByRole("link", { name: /^Late order lines: / })).toHaveCount(0);
    for (const hidden of ["Sales this month", "Open order book", "To issue"]) {
      await expect(page.getByText(hidden, { exact: true })).toHaveCount(0);
    }
    for (const panel of ["Net sales", "Top customers", "Order intake", "Recent orders"]) {
      await expect(page.getByRole("heading", { name: panel })).toHaveCount(0);
    }
    await expect(page.getByRole("tablist", { name: "Dashboards" })).toHaveCount(0);
    await expect(page.getByText("couldn't load")).toHaveCount(0);
  } finally {
    await page.context().close();
  }
});
