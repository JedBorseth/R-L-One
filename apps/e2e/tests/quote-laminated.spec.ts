import { expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { priceOf } from "./quotes-helpers.ts";

test.use({ storageState: STAFF_STATE });

/**
 * Laminated quotes (docs/quoting.md, "Laminated"): the outer's own inside size, quoting by
 * the blank size (an octagon), and Custom laminated with as many layers as the job needs.
 * Boards are priced with a typed $/MSF, so no price book is needed.
 */

async function save(page: Page) {
  await page.getByRole("button", { name: /^Save\b/ }).click();
  await expect(page.getByRole("button", { name: "Saved", exact: true })).toBeDisabled();
}

test("a laminated quote is priced by its blank size", async ({ page }) => {
  await page.goto("/quotes/new");
  await page.getByRole("button", { name: /^Laminated/ }).click();
  await expect(page).toHaveURL(/\/quotes\/\d+$/);

  // The outer has its own inside size, always shown: no "same as the box inside" tick.
  await expect(page.getByText("Same as the box inside")).toHaveCount(0);
  await expect(page.getByText("the box inside until you type the outer's size")).toBeVisible();
  const msf = page.getByRole("textbox", { name: "Your $/MSF" });
  await expect(msf).toHaveCount(2);
  await msf.nth(0).fill("500");
  await msf.nth(1).fill("400");
  const selling = priceOf(page, "1,000");
  await expect(selling).toHaveValue(/^\$\d/);
  const byInside = await selling.inputValue();

  // Quoting by the blank starts from the blank the outer's style and size lay out.
  const byBlank = page.getByRole("checkbox", { name: "Quote by the blank size" });
  await byBlank.check();
  const width = page.getByRole("textbox", { name: "Blank width" });
  const length = page.getByRole("textbox", { name: "Blank length" });
  await expect(width).not.toHaveValue("0");
  await expect(page.getByRole("group", { name: "Outer piece style" })).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Glue tab" })).toHaveCount(0);

  await width.fill("40");
  await length.fill("48");
  await expect(page.getByText(/Cut to the blank: 40 × 48 in/)).toBeVisible();
  await expect(selling).not.toHaveValue(byInside);

  await save(page);
  await page.reload();
  await expect(byBlank).toBeChecked();
  await expect(width).toHaveValue("40");
  await expect(length).toHaveValue("48");
});

test("a custom laminated quote takes as many layers as the job needs", async ({ page }) => {
  await page.goto("/quotes/new");
  await page.getByRole("button", { name: /^Custom laminated/ }).click();
  await expect(page).toHaveURL(/\/quotes\/\d+$/);

  const layers = page.getByRole("region", { name: "Layers" });
  const msf = layers.getByRole("textbox", { name: "Your $/MSF" });
  await expect(msf).toHaveCount(3);
  for (const field of await msf.all()) await field.fill("500");
  const selling = priceOf(page, "1,000");
  await expect(selling).toHaveValue(/^\$\d/);
  const three = await selling.inputValue();

  // A fourth layer adds its board, a laminator pass and a glue line.
  await layers.getByRole("button", { name: "Add a layer" }).click();
  await expect(msf).toHaveCount(4);
  await msf.nth(3).fill("500");
  await expect(page.getByText(/3 passes/)).toBeVisible();
  await expect(selling).not.toHaveValue(three);

  // Only the outside layer can be printed.
  await expect(
    layers
      .getByRole("group", { name: "Layer 1 machine" })
      .getByRole("button", { name: "Jumbo printing" }),
  ).toBeVisible();
  await expect(
    layers
      .getByRole("group", { name: "Layer 2 machine" })
      .getByRole("button", { name: "Jumbo printing" }),
  ).toHaveCount(0);

  await layers.getByRole("button", { name: "Remove" }).last().click();
  await expect(msf).toHaveCount(3);
  await expect(selling).toHaveValue(three);

  await save(page);
  await page.reload();
  await expect(msf).toHaveCount(3);
});
