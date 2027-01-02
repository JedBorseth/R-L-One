import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { newPriceBook, testCode } from "./quotes-helpers.ts";
import { closeWith, customerNamed } from "./records.ts";
import { fillIn, openDialog, press, rowWith, says } from "./screen.ts";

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

test("records a flute's board flutes, take-up and end cell difference", async ({ page, rpc }) => {
  const code = testCode(6);
  cleanup.push(() => rpc.upsertFlute({ code, active: false }));
  await page.goto("/setup/flutes");
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  const dialog = await openDialog(page, "New flute");
  await fillIn(
    dialog,
    {
      Code: code,
      "Board flutes": "b c",
      "Take-up": "1.43",
      "End cell from (in)": "1/8",
      "End cell to (in)": "1/4",
    },
    { exact: true },
  );
  await closeWith(dialog, "Add flute");
  const row = rowWith(page, code);
  await says(row, "B + C", "1.43", '0.125" – 0.25"');
});

test("gives a style components and route conditions, and copies it", async ({ page, rpc }) => {
  const suffix = testCode(6).slice(2);
  const flute = `ZZ${suffix}`;
  const other = `ZY${suffix}`;
  const machine = `Z${suffix}M`;
  for (const code of [flute, other]) {
    await rpc.upsertFlute({ code, description: "ZZ e2e flute" });
    cleanup.push(() => rpc.upsertFlute({ code, active: false }));
  }
  await rpc.createMachine({ code: machine, description: "ZZ e2e gluer" });
  cleanup.push(() => rpc.updateMachine({ code: machine, active: false }));
  const style = await rpc.createStyle({
    styleNo: `ZZ${suffix}`,
    fluteCode: flute,
    description: "ZZ two-piece",
    route: [{ seq: 10, machineCode: machine }],
  });
  cleanup.push(() => rpc.updateStyle({ id: style.id, live: false }));

  await page.goto(`/setup/styles/${style.id}`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(`Style ZZ${suffix}`);
  const edit = await openDialog(page, "Edit style");
  await choose(page, "Blank layout (FEFCO)", "0201 Regular slotted (RSC)");
  await choose(page, "Dimensions", "Calculated blank, manual scores");
  await edit.getByLabel("Slits", { exact: true }).click();
  await press(edit, "Add component");
  await fillIn(
    edit,
    { "Component 1 description": "Half box", "Component 1 quantity": "2" },
    { exact: true },
  );
  await closeWith(edit, "Save style");
  await expect(detail(page, "Blank layout")).toContainText("0201 Regular slotted (RSC)");
  await expect(detail(page, "Dimensions")).toContainText("Calculated blank, manual scores");
  await expect(detail(page, "Options")).toContainText("Slits");
  await expect(rowWith(page, "Half box")).toContainText("2");

  // The step is copied only to glued items.
  const step = await openDialog(page, "Conditions of step 10", `Step 10 · ${machine}`);
  await choose(page, "Join type", "Glued job");
  await closeWith(step, "Save step");
  await expect(rowWith(page, machine)).toContainText("Glued job");

  // Editing the route keeps the step's conditions.
  await press(page, "Edit route");
  await page.getByLabel("Step 1 operators", { exact: true }).fill("3");
  await page.getByRole("button", { name: "Save route" }).press("Enter");
  await expect(page.getByRole("button", { name: "Edit route" })).toBeVisible();
  await expect(rowWith(page, machine)).toContainText("Glued job");

  const copy = await openDialog(page, "Copy style", /^Copy style/);
  await choose(page, "New flute", new RegExp(`^${other}`));
  await closeWith(copy, "Copy style");
  await expect(page.getByRole("heading", { level: 1 })).toContainText(other);
  const copyId = Number(page.url().split("/").pop());
  cleanup.push(() => rpc.updateStyle({ id: copyId, live: false }));
  await expect(rowWith(page, "Half box")).toBeVisible();
  await expect(rowWith(page, machine)).toContainText("Glued job");
});

test("costs an item made without a quote on the quote engine", async ({ page, rpc }) => {
  await rpc.upsertFlute({ code: "B" });
  await newPriceBook(rpc);
  const customer = await customerNamed(rpc, "ZZ Costing");
  const style = await rpc.createStyle({
    styleNo: `ZZ${testCode(6).slice(2)}`,
    fluteCode: "B",
    description: "ZZ RSC",
    blankLayout: "rsc",
  });
  cleanup.push(() => rpc.updateStyle({ id: style.id, live: false }));
  // An inside 12 x 10 x 8 RSC in B flute.
  const spec = await rpc.createSpec({
    customerCode: customer,
    styleId: style.id,
    description: "ZZ costed RSC",
    length16ths: 192,
    width16ths: 160,
    depth16ths: 128,
    glueFlap16ths: 26,
  });
  await rpc.setSpecQtyBreaks({
    specNo: spec.specNo,
    breaks: [{ quantity: 500 }, { quantity: 1000 }],
  });

  await page.goto(`/specs/${spec.specNo}`);
  await expect(page.getByText("Not costed on the quote engine")).toBeVisible();
  const dialog = await openDialog(page, "Cost it", `Cost ${spec.specNo}`);
  await expect(dialog.getByText("The item has no board yet: pick the board.")).toBeVisible();
  await closeWith(dialog, "Apply costing");
  await expect(page.getByRole("button", { name: "Recost" })).toBeVisible();

  const costed = await rpc.getSpec({ specNo: spec.specNo });
  expect(costed.qtyBreaks.map((b) => b.quantity)).toEqual([500, 1000]);
  for (const b of costed.qtyBreaks) {
    expect(b.totalCostPer1000).toBeGreaterThan(0);
    expect(b.priceEach).toBeGreaterThan(b.totalCostPer1000! / 1000);
  }
});
