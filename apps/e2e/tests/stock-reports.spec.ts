import { readFile } from "node:fs/promises";
import { type APIRequestContext, expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { testCode } from "./test-codes.ts";

test.use({ storageState: STAFF_STATE });
test.describe.configure({ timeout: 120_000 });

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

test("runs the stock reports, prints and exports CSV", async ({ page, request }) => {
  const partNo = testCode("E2E-", 14);
  const part = await rpc<{ id: number }>(request, "createPart", {
    kind: "other",
    partNo,
    description: "ZZ e2e report widget",
    minStock: 50,
    sheetCost: 2,
  });
  await rpc(request, "adjustStock", {
    confirmSharedStock: true,
    partId: part.id,
    quantityDelta: 10,
    reasonText: "ZZ e2e opening stock",
  });
  const freeNo = testCode("E2E-", 14);
  const free = await rpc<{ id: number }>(request, "createPart", {
    kind: "other",
    partNo: freeNo,
    description: "ZZ e2e uncosted widget",
  });
  await rpc(request, "adjustStock", {
    confirmSharedStock: true,
    partId: free.id,
    quantityDelta: 7,
    reasonText: "ZZ e2e no cost given",
  });

  // What was adjusted, for the period-end journal.
  await page.goto("/stock/valuation");
  const adjusted = page
    .getByTestId("stock-adjustments")
    .getByRole("row")
    .filter({ hasText: "Adjustment" });
  await expect(adjusted.first()).toContainText("$", { timeout: 30_000 });

  await page.goto("/reports/minimum-stock");
  await expect(page.getByRole("heading", { name: "Minimum stock list", level: 1 })).toBeVisible();
  const minimumRow = page.getByRole("row").filter({ hasText: partNo });
  await expect(minimumRow).toBeVisible({ timeout: 30_000 });
  await expect(minimumRow).toContainText("40");
  await expect(page.getByRole("button", { name: "Print" })).toBeVisible();

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download CSV" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^minimum-stock-\d{4}-\d{2}-\d{2}\.csv$/);
  const csv = await readFile((await file.path()) ?? "", "utf8");
  expect(csv).toContain("Part,Type,Description,Customer,Unit,Minimum");
  expect(csv).toContain(`${partNo},Other,ZZ e2e report widget`);

  await page.goto(`/reports/material-stock?q=${partNo}`);
  await expect(page.getByRole("row").filter({ hasText: partNo })).toContainText("10", {
    timeout: 30_000,
  });

  await page.goto("/reports/material-stock-valuation?detailed=true&kind=other");
  await expect(page.getByRole("columnheader", { name: "Pallet" })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("row").filter({ hasText: partNo })).toContainText("20.00");
  await expect(page.getByText("pallet's own unit cost")).toBeVisible();

  // Only what should have a cost and has none.
  await page.getByLabel("Only stock at no cost").check();
  await expect(page.getByRole("row").filter({ hasText: partNo })).toHaveCount(0);
  await expect(page.getByRole("row").filter({ hasText: freeNo })).toContainText("No cost");
});
