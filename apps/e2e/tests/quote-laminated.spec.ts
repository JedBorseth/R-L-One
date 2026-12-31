import { expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { openMore, priceOf, pricePanel } from "./quotes-helpers.ts";

test.use({ storageState: STAFF_STATE });

/**
 * Laminated quotes (docs/quoting.md, "Laminated"): the outer's own inside size, the inner's own
 * size beside it, quoting by the blank size (an octagon), and Custom laminated with as many
 * layers as the job needs. Boards are priced with a typed $/MSF, so no price book is needed.
 */

async function save(page: Page) {
  await page.getByRole("button", { name: /^Save\b/ }).click();
  await expect(page.getByRole("button", { name: "Saved", exact: true })).toBeDisabled();
}

test("a laminated quote is priced by its blank size", async ({ page }) => {
  await page.goto("/quotes/new");
  await page.getByRole("button", { name: /^Laminated/ }).click();
  await expect(page).toHaveURL(/\/quotes\/\d+$/);

  // The outer has its own inside size, always shown.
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
  const outer = page.getByRole("region", { name: "Outer piece" });
  const width = outer.getByRole("textbox", { name: "Blank width" });
  const length = outer.getByRole("textbox", { name: "Blank length" });
  await expect(width).not.toHaveValue("0");
  await expect(page.getByRole("group", { name: "Outer piece style" })).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Glue tab" })).toHaveCount(0);

  await width.fill("40");
  await length.fill("48");
  await expect(outer.getByText(/Cut to the blank: 40 × 48 in/)).toBeVisible();
  await expect(selling).not.toHaveValue(byInside);

  // The inner is cut to the outer's blank until it is given its own.
  const inner = page.getByRole("region", { name: "Inner piece" });
  await expect(inner.getByText(/Cut to the outer's blank: 40 × 48 in/)).toBeVisible();
  await inner.getByRole("textbox", { name: "Blank width" }).fill("38");
  await expect(inner.getByText(/Cut to its own blank: 38 × 48 in/)).toBeVisible();
  await expect(inner.getByTestId("inner-sheet")).toContainText("Sheet 38 × 48 in");
  await expect(outer.getByTestId("outer-sheet")).toContainText("Sheet 40 × 48 in");

  await save(page);
  await page.reload();
  await expect(byBlank).toBeChecked();
  await expect(width).toHaveValue("40");
  await expect(length).toHaveValue("48");
  await expect(inner.getByRole("textbox", { name: "Blank width" })).toHaveValue("38");
});

test("a laminated quote's inner piece has its own size and sheet", async ({ page }) => {
  await page.goto("/quotes/new");
  await page.getByRole("button", { name: /^Laminated/ }).click();
  await expect(page).toHaveURL(/\/quotes\/\d+$/);

  const msf = page.getByRole("textbox", { name: "Your $/MSF" });
  await msf.nth(0).fill("500");
  await msf.nth(1).fill("400");
  const selling = priceOf(page, "1,000");
  await expect(selling).toHaveValue(/^\$\d/);
  const same = await selling.inputValue();

  // Two sections, each with its own size and sheet: the inner starts at the outer's size.
  const outer = page.getByRole("region", { name: "Outer piece" });
  const inner = page.getByRole("region", { name: "Inner piece" });
  await expect(inner.getByText("(the outer's size until you change it)")).toBeVisible();
  const outerSheet = outer.getByTestId("outer-sheet");
  const innerSheet = inner.getByTestId("inner-sheet");
  await expect(outerSheet).toContainText(/Sheet .+ up · .+ sheets for/);
  await expect(innerSheet).toContainText(/Sheet .+ up · .+ sheets for/);
  const outerBefore = (await outerSheet.textContent()) ?? "";
  const innerBefore = (await innerSheet.textContent()) ?? "";
  await expect(inner.getByRole("button", { name: "Same as the outer" })).toHaveCount(0);

  // The outer is 12 × 10 × 8; the inner sleeve 11 × 9 × 7.
  await inner.getByRole("textbox", { name: "Inside length" }).fill("11");
  await inner.getByRole("textbox", { name: "Inside width" }).fill("9");
  await inner.getByRole("textbox", { name: "Inside depth" }).fill("7");
  await expect(inner.getByText("(its own size)")).toBeVisible();
  await expect(inner.getByText(/Inside 11 × 9 × 7/)).toBeVisible();
  // A sleeve's sheet is as wide as its height: each piece's sheet now differs.
  await expect(innerSheet).toContainText("Sheet 7 × ");
  await expect(innerSheet).not.toHaveText(innerBefore);
  await expect(outerSheet).toHaveText(outerBefore);
  await expect(selling).not.toHaveValue(same);

  await save(page);
  await page.reload();
  await expect(inner.getByRole("textbox", { name: "Inside length" })).toHaveValue("11");
  await expect(inner.getByRole("textbox", { name: "Inside depth" })).toHaveValue("7");
  await expect(innerSheet).toContainText("Sheet 7 × ");

  // Back to the outer's size: the sheet and price it had.
  await inner.getByRole("button", { name: "Same as the outer" }).click();
  await expect(inner.getByText("(the outer's size until you change it)")).toBeVisible();
  await expect(innerSheet).toHaveText(innerBefore);
  await expect(selling).toHaveValue(same);
});

test("a laminated quote is die cut, with outside work and parts in its price", async ({ page }) => {
  await page.goto("/quotes/new");
  await page.getByRole("button", { name: /^Laminated/ }).click();
  await expect(page).toHaveURL(/\/quotes\/\d+$/);
  const msf = page.getByRole("textbox", { name: "Your $/MSF" });
  await msf.nth(0).fill("500");
  await msf.nth(1).fill("400");
  const selling = priceOf(page, "1,000");
  await expect(selling).toHaveValue(/^\$\d/);
  const each = async () => Number((await selling.inputValue()).replace(/[$,]/g, ""));
  const uncut = await each();

  const cutting = page.getByRole("region", { name: "Die cutting" });
  await cutting.getByRole("checkbox", { name: "Die cut after laminating" }).check();
  await cutting.getByRole("textbox", { name: "New die (one-time)" }).fill("350");
  await expect.poll(each).toBeGreaterThan(uncut);
  // Two out on the die takes half the strokes.
  const oneOut = await each();
  await cutting.getByRole("textbox", { name: "Number out on the die" }).fill("2");
  await expect.poll(each).toBeLessThan(oneOut);
  const cut = await each();

  // A part passed on at cost adds what it costs, to the cent.
  const extras = page.getByRole("region", { name: "Extras" });
  await extras.getByRole("button", { name: "Add an extra" }).click();
  await page.getByRole("menuitem", { name: "Bought-in part" }).click();
  await extras.getByRole("textbox", { name: "Extra 1" }).fill("ZZ handle");
  await extras.getByRole("textbox", { name: "ZZ handle cost" }).fill("0.25");
  await extras
    .getByRole("group", { name: "ZZ handle is priced" })
    .getByRole("button", { name: "At cost" })
    .click();
  await expect.poll(each).toBeCloseTo(cut + 0.25, 2);

  await save(page);
  await page.reload();
  await expect(cutting.getByRole("textbox", { name: "New die (one-time)" })).toHaveValue("350");
  await expect(cutting.getByRole("textbox", { name: "Number out on the die" })).toHaveValue("2");
  await expect(extras.getByRole("textbox", { name: "Extra 1" })).toHaveValue("ZZ handle");
});

test("a laminated quote has hand holes, and its pallets counted for a price each", async ({
  page,
}) => {
  await page.goto("/quotes/new");
  await page.getByRole("button", { name: /^Laminated/ }).click();
  await expect(page).toHaveURL(/\/quotes\/\d+$/);
  const handHoles = page.getByRole("checkbox", { name: "Handholes" });
  await handHoles.check();

  const pallets = await openMore(page, "Pallets and freight");
  await pallets.getByRole("textbox", { name: "Pieces per pallet" }).fill("300");
  const panel = pricePanel(page);
  await panel.getByRole("combobox", { name: "Price per pallet" }).selectOption({
    label: "Custom pallet",
  });
  await panel.getByRole("textbox", { name: "Custom pallet price" }).fill("10");
  await expect(panel).toContainText("1,000: 4 pallets $40.00");

  await save(page);
  await page.reload();
  await expect(handHoles).toBeChecked();

  // Quoted by the blank it has them still.
  await page.getByRole("checkbox", { name: "Quote by the blank size" }).check();
  await expect(handHoles).toBeChecked();
});

test("a laminated quote is joined from two sheets, glued, cut two ways and priced by MSF", async ({
  page,
}) => {
  await page.goto("/quotes/new");
  await page.getByRole("button", { name: /^Laminated/ }).click();
  await expect(page).toHaveURL(/\/quotes\/\d+$/);
  const msf = page.getByRole("textbox", { name: "Your $/MSF" });
  await msf.nth(0).fill("500");
  await msf.nth(1).fill("400");
  const selling = priceOf(page, "1,000");
  await expect(selling).toHaveValue(/^\$\d/);
  const each = async () => Number((await selling.inputValue()).replace(/[$,]/g, ""));
  // A new laminated box is priced glued; unglued, the quote says the joint is left out.
  const joint = page
    .getByRole("region", { name: "Gluing the joint" })
    .getByRole("checkbox", { name: "Glue the joint" });
  await expect(joint).toBeChecked();
  const withGlue = await each();
  await joint.uncheck();
  await expect.poll(each).toBeLessThan(withGlue);
  await expect(page.getByText(/Gluing the joint is not in this price/).first()).toBeVisible();
  const plain = await each();

  await joint.check();
  await expect.poll(each).toBeGreaterThan(plain);

  const outer = page.getByRole("region", { name: "Outer piece" });
  const inner = page.getByRole("region", { name: "Inner piece" });
  const two = { name: "Joined from two sheets" };
  const glued = await each();
  await outer.getByRole("checkbox", two).check();
  await inner.getByRole("checkbox", two).check();
  await expect.poll(each).toBeGreaterThan(glued);

  // A target $ an hour sets the price; clearing it goes back to the margin.
  const byMargin = await each();
  const target = pricePanel(page).getByRole("textbox", { name: "Target $ an hour" });
  await target.fill("2000");
  await expect.poll(each).toBeGreaterThan(byMargin);
  await target.fill("");
  await expect.poll(each).toBe(byMargin);

  // Large quantities run on a cutter and die of their own.
  const cutting = page.getByRole("region", { name: "Die cutting" });
  await cutting.getByRole("checkbox", { name: "Die cut after laminating" }).check();
  await cutting.getByRole("button", { name: "Another process for larger quantities" }).click();
  await cutting.getByRole("textbox", { name: "Process 1 from quantity" }).fill("2500");

  // By MSF it starts at the company's bands.
  await pricePanel(page).getByRole("button", { name: "Sq ft" }).click();
  await expect(priceOf(page, "100,000")).toHaveValue(/^\$\d/);

  await save(page);
  await page.reload();
  await expect(outer.getByRole("checkbox", two)).toBeChecked();
  await expect(inner.getByRole("checkbox", two)).toBeChecked();
  await expect(cutting.getByRole("textbox", { name: "Process 1 from quantity" })).toHaveValue(
    "2500",
  );
  await expect(priceOf(page, "100,000")).toHaveValue(/^\$\d/);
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

test("a laminated quote die cut 4 out shows its finished size, trim and sheet size", async ({
  page,
}) => {
  await page.goto("/quotes/new");
  await page.getByRole("button", { name: /^Laminated/ }).click();
  await expect(page).toHaveURL(/\/quotes\/\d+$/);
  const msf = page.getByRole("textbox", { name: "Your $/MSF" });
  await msf.nth(0).fill("500");
  await msf.nth(1).fill("400");
  await page.getByRole("checkbox", { name: "Quote by the blank size" }).check();
  const outer = page.getByRole("region", { name: "Outer piece" });
  await outer.getByRole("textbox", { name: "Blank width" }).fill("12");
  await outer.getByRole("textbox", { name: "Blank length" }).fill("20");

  const cutting = page.getByRole("region", { name: "Die cutting" });
  await cutting.getByRole("checkbox", { name: "Die cut after laminating" }).check();
  await expect(cutting.getByRole("textbox", { name: "Sheet width" })).toHaveValue("13");
  await cutting.getByRole("textbox", { name: "Number out across" }).fill("2");
  await cutting.getByRole("textbox", { name: "Number out along" }).fill("2");
  await expect(cutting.getByRole("textbox", { name: "Finished width" })).toHaveValue("24");
  await expect(cutting.getByRole("textbox", { name: "Sheet length" })).toHaveValue("41");
  // Both boards are bought at that size: 263 sheets for 1,000 at 5% spoilage.
  await expect(page.getByTestId("outer-sheet")).toContainText("Sheet 25 × 41 in, 4 up");
  await expect(page.getByTestId("inner-sheet")).toContainText("Sheet 25 × 41 in, 4 up");

  await save(page);
  await page.reload();
  await expect(cutting.getByRole("textbox", { name: "Sheet width" })).toHaveValue("25");
});
