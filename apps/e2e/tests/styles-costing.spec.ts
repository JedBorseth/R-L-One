import { expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { newPriceBook, rpc, testCode } from "./quotes-helpers.ts";

/**
 * Flute board flutes and take-up, style components, route conditions and copying (OrderlineBOX
 * PCKm014, PCKm003), and costing an item made without a quote on the quote engine (PCKt001).
 * Made-up ZZ data only.
 */
test.use({ storageState: STAFF_STATE });
test.describe.configure({ timeout: 120_000 });

const cleanup: Array<() => Promise<unknown>> = [];
test.afterEach(async () => {
  while (cleanup.length > 0) await cleanup.pop()?.();
});

const detail = (page: Page, label: string) =>
  page.locator("dl > div").filter({ has: page.getByText(label, { exact: true }) });

async function choose(page: Page, label: string, option: string | RegExp) {
  await page.getByLabel(label, { exact: true }).click();
  await page.getByRole("option", { name: option }).click();
}

test("records a flute's board flutes, take-up and end cell difference", async ({
  page,
  request,
}) => {
  const code = testCode(6);
  cleanup.push(() => rpc(request, "upsertFlute", { code, active: false }));
  await page.goto("/setup/flutes");
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  await page.getByRole("button", { name: "New flute" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Code", { exact: true }).fill(code);
  await dialog.getByLabel("Board flutes", { exact: true }).fill("b c");
  await dialog.getByLabel("Take-up", { exact: true }).fill("1.43");
  await dialog.getByLabel("End cell from (in)", { exact: true }).fill("1/8");
  await dialog.getByLabel("End cell to (in)", { exact: true }).fill("1/4");
  await dialog.getByRole("button", { name: "Add flute" }).click();
  await expect(dialog).toBeHidden();
  const row = page.getByRole("row").filter({ hasText: code });
  await expect(row).toContainText("B + C");
  await expect(row).toContainText("1.43");
  await expect(row).toContainText('1/8" – 1/4"');
});

test("gives a style components and route conditions, and copies it", async ({ page, request }) => {
  const suffix = testCode(6).slice(2);
  const flute = `ZZ${suffix}`;
  const other = `ZY${suffix}`;
  const machine = `Z${suffix}M`;
  for (const code of [flute, other]) {
    await rpc(request, "upsertFlute", { code, description: "ZZ e2e flute" });
    cleanup.push(() => rpc(request, "upsertFlute", { code, active: false }));
  }
  await rpc(request, "createMachine", { code: machine, description: "ZZ e2e gluer" });
  cleanup.push(() => rpc(request, "updateMachine", { code: machine, active: false }));
  const style = await rpc<{ id: number }>(request, "createStyle", {
    styleNo: `ZZ${suffix}`,
    fluteCode: flute,
    description: "ZZ two-piece",
    route: [{ seq: 10, machineCode: machine }],
  });
  cleanup.push(() => rpc(request, "updateStyle", { id: style.id, live: false }));

  await page.goto(`/setup/styles/${style.id}`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(`Style ZZ${suffix}`);
  await page.getByRole("button", { name: "Edit style" }).click();
  const edit = page.getByRole("dialog");
  await choose(page, "Blank layout (FEFCO)", "0201 Regular slotted (RSC)");
  await choose(page, "Dimensions", "Calculated blank, manual scores");
  await edit.getByLabel("Slits", { exact: true }).click();
  await edit.getByRole("button", { name: "Add component" }).click();
  await edit.getByLabel("Component 1 description", { exact: true }).fill("Half box");
  await edit.getByLabel("Component 1 quantity", { exact: true }).fill("2");
  await edit.getByRole("button", { name: "Save style" }).click();
  await expect(edit).toBeHidden();
  await expect(detail(page, "Blank layout")).toContainText("0201 Regular slotted (RSC)");
  await expect(detail(page, "Dimensions")).toContainText("Calculated blank, manual scores");
  await expect(detail(page, "Options")).toContainText("Slits");
  await expect(page.getByRole("row").filter({ hasText: "Half box" })).toContainText("2");

  // The step is copied only to glued items.
  await page.getByRole("button", { name: "Conditions of step 10" }).click();
  const step = page.getByRole("dialog", { name: `Step 10 · ${machine}` });
  await choose(page, "Join type", "Glued job");
  await step.getByRole("button", { name: "Save step" }).click();
  await expect(step).toBeHidden();
  await expect(page.getByRole("row").filter({ hasText: machine })).toContainText("Glued job");

  // Editing the route keeps the step's conditions.
  await page.getByRole("button", { name: "Edit route" }).click();
  await page.getByLabel("Step 1 operators", { exact: true }).fill("3");
  await page.getByRole("button", { name: "Save route" }).press("Enter");
  await expect(page.getByRole("button", { name: "Edit route" })).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: machine })).toContainText("Glued job");

  await page.getByRole("button", { name: "Copy style" }).click();
  const copy = page.getByRole("dialog", { name: /^Copy style/ });
  await choose(page, "New flute", new RegExp(`^${other}`));
  await copy.getByRole("button", { name: "Copy style" }).click();
  await expect(copy).toBeHidden();
  await expect(page.getByRole("heading", { level: 1 })).toContainText(other);
  const copyId = Number(page.url().split("/").pop());
  cleanup.push(() => rpc(request, "updateStyle", { id: copyId, live: false }));
  await expect(page.getByRole("row").filter({ hasText: "Half box" })).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: machine })).toContainText("Glued job");
});

test("costs an item made without a quote on the quote engine", async ({ page, request }) => {
  await rpc(request, "upsertFlute", { code: "B" });
  await newPriceBook(request);
  const customer = testCode();
  await rpc(request, "createCustomer", { code: customer, name: `ZZ Costing ${customer}` });
  const style = await rpc<{ id: number }>(request, "createStyle", {
    styleNo: `ZZ${testCode(6).slice(2)}`,
    fluteCode: "B",
    description: "ZZ RSC",
    blankLayout: "rsc",
  });
  cleanup.push(() => rpc(request, "updateStyle", { id: style.id, live: false }));
  // An inside 12 x 10 x 8 RSC in B flute: the blank works out at 18 3/8" x 46".
  const spec = await rpc<{
    specNo: string;
    blankWidth16ths: number;
    blankLength16ths: number;
  }>(request, "createSpec", {
    customerCode: customer,
    styleId: style.id,
    description: "ZZ costed RSC",
    length16ths: 192,
    width16ths: 160,
    depth16ths: 128,
    glueFlap16ths: 26,
  });
  expect([spec.blankWidth16ths, spec.blankLength16ths]).toEqual([294, 736]);
  await rpc(request, "setSpecQtyBreaks", {
    specNo: spec.specNo,
    breaks: [{ quantity: 500 }, { quantity: 1000 }],
  });

  await page.goto(`/specs/${spec.specNo}`);
  await expect(page.getByText("Not costed on the quote engine")).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Cost it" }).click();
  const dialog = page.getByRole("dialog", { name: `Cost ${spec.specNo}` });
  await expect(dialog.getByText("The item has no board yet: pick the board.")).toBeVisible();
  // With no price for the board its cost would leave the board out: type one.
  await expect(dialog.getByText("No board price").first()).toBeVisible();
  await dialog.getByLabel("Your $/MSF").fill("100");
  await expect(dialog.getByText("No board price")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Apply costing" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("button", { name: "Recost" })).toBeVisible();

  const costed = await rpc<{
    qtyBreaks: ReadonlyArray<{ quantity: number; priceEach: number; totalCostPer1000: number }>;
  }>(request, "getSpec", { specNo: spec.specNo });
  expect(costed.qtyBreaks.map((b) => b.quantity)).toEqual([500, 1000]);
  for (const b of costed.qtyBreaks) {
    expect(b.totalCostPer1000).toBeGreaterThan(0);
    expect(b.priceEach).toBeGreaterThan(b.totalCostPer1000 / 1000);
  }
});
