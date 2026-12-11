import { type APIRequestContext, expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";

test.use({ storageState: STAFF_STATE });

/** A made-up supplier code (tests only use codes starting with ZZ). */
const testCode = () =>
  `ZZP${Date.now().toString(36).slice(-3)}${Math.random().toString(36).slice(2, 6)}`.toUpperCase();

/** Calls one RPC the way the web app does (JSON over POST /rpc) and returns its value. */
async function rpc<A>(request: APIRequestContext, tag: string, payload: unknown): Promise<A> {
  const response = await request.post("/rpc", {
    data: { _tag: "Request", id: "1", tag, payload, headers: [] },
  });
  expect(response.status(), await response.text()).toBe(200);
  const [message] = (await response.json()) as Array<{
    exit: { _tag: string; value: A; cause?: unknown };
  }>;
  expect(message?.exit._tag, JSON.stringify(message)).toBe("Success");
  return message?.exit.value as A;
}

const isoDaysFromNow = (days: number) => {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return date.toISOString().slice(0, 10);
};

/** A made-up supplier with a two-line sundry purchase order. */
async function createOrder(request: APIRequestContext) {
  const code = testCode();
  await rpc(request, "createSupplier", { code, name: `ZZ Sundries ${code}` });
  const order = await rpc<{ poNo: number }>(request, "createPurchaseOrder", {
    type: "sundry",
    supplierCode: code,
    lines: [
      {
        description: "ZZ stretch wrap",
        quantity: 10,
        unitCode: "EAC",
        price: 20,
        dueOn: isoDaysFromNow(-2),
      },
      {
        description: "ZZ pallet labels",
        quantity: 4,
        unitCode: "EAC",
        price: 5,
        dueOn: isoDaysFromNow(10),
      },
    ],
  });
  return { code, poNo: order.poNo };
}

test("lists purchase orders and opens one", async ({ page, request }) => {
  const { code, poNo } = await createOrder(request);

  await page.goto("/purchasing");
  await expect(page.getByRole("heading", { name: "Purchase orders", level: 1 })).toBeVisible();
  const search = page.getByPlaceholder("Search POs, suppliers…");
  await expect(search).toBeVisible({ timeout: 30_000 });
  for (const label of [
    "Open purchase orders",
    "Value on order",
    "Due this week",
    "Overdue lines",
  ]) {
    await expect(page.getByText(label, { exact: true })).toBeVisible();
  }

  await search.fill(code);
  const row = page.getByRole("row").filter({ hasText: String(poNo) });
  await expect(row).toContainText("Open");
  await expect(row).toContainText("late");
  await expect(row).toContainText("$220.00");
  await row.click();

  await expect(page).toHaveURL(new RegExp(`/purchasing/${poNo}$`));
  await expect(page.getByRole("heading", { name: `PO ${poNo}` })).toBeVisible();
  await expect(page.getByText("ZZ stretch wrap")).toBeVisible();
  await expect(page.getByText("Nothing received yet")).toBeVisible();
});

test("receives goods against a purchase order", async ({ page, request }) => {
  const { poNo } = await createOrder(request);

  await page.goto(`/purchasing/${poNo}`);
  await page.getByRole("button", { name: "Receive goods" }).click({ timeout: 30_000 });
  const dialog = page.getByRole("dialog", { name: "Receive goods" });
  await expect(dialog).toBeVisible();

  // All of line 1, none of line 2.
  await dialog.getByLabel("Supplier advice note").fill("ZZ-ADV-E2E");
  await expect(dialog.getByLabel("Quantity received for line 1")).toHaveValue("10");
  await dialog.getByLabel("Quantity received for line 2").fill("");
  await expect(dialog.getByText("1 of 2 lines on this receipt")).toBeVisible();
  await dialog.getByRole("button", { name: "Book receipt" }).click();

  await expect(dialog).toBeHidden();
  await expect(page.getByText(/Goods received · GRN \d+/)).toBeVisible();
  await expect(page.getByText("Advice ZZ-ADV-E2E")).toBeVisible();
  await expect(page.getByText("Part received").first()).toBeVisible();
  const line1 = page.getByRole("row").filter({ hasText: "ZZ stretch wrap" });
  await expect(line1).toContainText("Complete");
});

test("explains an unknown purchase order", async ({ page }) => {
  await page.goto("/purchasing/9999999");
  await expect(page.getByText("Purchase order 9999999 not found")).toBeVisible({
    timeout: 30_000,
  });
});
