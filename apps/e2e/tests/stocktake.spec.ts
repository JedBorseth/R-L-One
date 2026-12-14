import { type APIRequestContext, expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";

test.use({ storageState: STAFF_STATE });
test.describe.configure({ timeout: 120_000 });

/** A made-up code (tests only use codes starting with ZZ). */
const testCode = (prefix: string) =>
  `ZZ${prefix}${Date.now().toString(36).toUpperCase()}`.slice(0, 10);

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

test("freezes a count list, counts by scan on the count screen and posts the variance", async ({
  page,
  request,
}) => {
  // A location of its own, so no other run's stocktake overlaps this one.
  const location = testCode("L");
  await rpc(request, "upsertReferenceCode", {
    kind: "location",
    code: location,
    description: "ZZ e2e bay",
  });
  const partNo = `ZZE2E-${Date.now().toString(36).toUpperCase()}`;
  const part = await rpc<{ id: number }>(request, "createPart", {
    kind: "other",
    partNo,
    description: "ZZ e2e counted widget",
  });
  const pallet = await rpc<{ id: number }>(request, "adjustStock", {
    partId: part.id,
    quantityDelta: 20,
    reasonText: "ZZ e2e opening stock",
    locationCode: location,
  });

  await page.goto("/stock/stocktakes");
  await expect(page.getByRole("heading", { name: "Stocktakes", level: 1 })).toBeVisible();
  // The list renders in the browser only: once it has, the page is hydrated and clickable.
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0, { timeout: 30_000 });
  await page.getByRole("button", { name: "New stocktake" }).click();
  const dialog = page.getByRole("dialog", { name: "New stocktake" });
  await dialog.getByRole("radio", { name: "Material" }).click();
  await dialog.getByRole("combobox", { name: "Location" }).click();
  await page.getByRole("option", { name: new RegExp(location) }).click();
  await dialog.getByRole("button", { name: "Freeze count list" }).click();

  await expect(page.getByRole("heading", { name: /^Stocktake \d+/, level: 1 })).toBeVisible({
    timeout: 30_000,
  });
  const row = page.getByRole("row").filter({ hasText: partNo });
  await expect(row).toContainText("20");
  await expect(page.getByText("0 of 1")).toBeVisible();

  // Count on the touch screen: a pallet number then a part number, as a scanner types them.
  await page.getByRole("link", { name: "Count" }).click();
  await expect(page.getByRole("heading", { name: /^Count · stocktake \d+/ })).toBeVisible();
  const code = page.getByLabel("Part or pallet number");
  const quantity = page.getByLabel("Quantity counted");
  await expect(code).toBeFocused();
  await code.fill(`P${pallet.id}`);
  await code.press("Enter");
  await expect(quantity).toBeFocused();
  await quantity.fill("10");
  await quantity.press("Enter");
  await expect(page.getByRole("status").filter({ hasText: "Counted 10" })).toContainText(
    `${partNo} at ${location}`,
  );
  await expect(code).toBeFocused();
  await code.fill(partNo.toLowerCase());
  await expect(page.getByText(/book 20 EAC · counted so far 10/)).toBeVisible();
  await code.press("Enter");
  await quantity.fill("8");
  await quantity.press("Enter");
  await expect(page.getByRole("status").filter({ hasText: "Counted 8" })).toContainText(
    "Line total 18",
  );
  await expect(page.getByRole("row").filter({ hasText: `P${pallet.id}` })).toBeVisible();

  // Back on the stocktake: the variance, then post it.
  await page.getByRole("link", { name: /^Stocktake \d+$/ }).click();
  await page.getByRole("radio", { name: "Variances" }).click();
  await expect(
    page.getByRole("row").filter({ hasText: partNo }).filter({ hasText: "-2" }),
  ).toHaveCount(1);
  await page.getByRole("button", { name: "Post adjustments" }).click();
  const post = page.getByRole("dialog", { name: "Post adjustments" });
  await post.getByRole("button", { name: /^Post 1 adjustments/ }).click();
  await expect(post).toBeHidden();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Posted");

  const after = await rpc<{ physical: number }>(request, "getPart", { id: part.id });
  expect(after.physical).toBe(18);
});
