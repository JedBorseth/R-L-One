import { type APIRequestContext, expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";

test.use({ storageState: STAFF_STATE });

/** A made-up account code (tests only use codes starting with ZZ). */
const testCode = () =>
  `ZZ${(Date.now().toString(36) + Math.random().toString(36).slice(2, 4)).toUpperCase().slice(-6)}`;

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

/** A customer with one spec: 18 5/16" × 12 1/2" × 10 1/2", two price breaks. */
async function newSpec(request: APIRequestContext) {
  const code = testCode();
  await rpc(request, "createCustomer", { code, name: `ZZ Specs ${code}` });
  const spec = await rpc<{ specNo: number }>(request, "createSpec", {
    customerCode: code,
    description: `ZZ spec ${code}`,
    customerRef: `REF-${code}`,
    length16ths: 293,
    width16ths: 200,
    depth16ths: 168,
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo: spec.specNo,
    breaks: [
      { quantity: 500, priceEach: 1.25 },
      { quantity: 2000, priceEach: 0.98 },
    ],
  });
  return { code, specNo: spec.specNo };
}

test("lists a spec with its size in inches and opens the quick look", async ({ page, request }) => {
  const { code, specNo } = await newSpec(request);
  await page.goto("/specs");
  await expect(page.getByRole("heading", { name: "Specifications" })).toBeVisible();
  await expect(page.getByRole("table")).toBeVisible();

  await page.getByRole("textbox", { name: "Search" }).fill(code);
  const row = page.getByRole("row").filter({ hasText: String(specNo) });
  await expect(row).toBeVisible();
  await expect(row).toContainText("18 5/16″ × 12 1/2″ × 10 1/2″");
  await expect(row).toContainText(`REF-${code}`);
  await expect(row).toContainText("Pending");

  await row.click();
  await expect(page).toHaveURL(new RegExp(`spec=${specNo}`));
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByRole("heading", { name: String(specNo) })).toBeVisible();
  await expect(sheet.getByText("Price breaks")).toBeVisible();
  await expect(sheet.getByRole("row").filter({ hasText: "2,000+" })).toContainText("$0.98");

  await sheet.getByRole("link", { name: "Open full spec" }).click();
  await expect(page).toHaveURL(new RegExp(`/specs/${specNo}$`));
  await expect(page.getByRole("heading", { level: 1 })).toContainText(String(specNo));
  await expect(page.getByText("Never ordered")).toBeVisible();
});

test("filters specs by status", async ({ page, request }) => {
  const { code, specNo } = await newSpec(request);
  await page.goto("/specs");
  await expect(page.getByRole("table")).toBeVisible();
  await page.getByRole("textbox", { name: "Search" }).fill(code);
  const row = page.getByRole("row").filter({ hasText: String(specNo) });
  await expect(row).toBeVisible();

  await page.getByRole("button", { name: "Filter by Status" }).click();
  await page.getByRole("option", { name: /Live/ }).click();
  await page.keyboard.press("Escape");
  await expect(row).toHaveCount(0);
  await expect(page.getByText("No specs match")).toBeVisible();
});

test("an unknown spec number says so", async ({ page }) => {
  await page.goto("/specs/999999999");
  await expect(page.getByText("Spec 999999999 doesn't exist")).toBeVisible();
});
