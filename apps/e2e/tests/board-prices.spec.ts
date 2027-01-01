import { expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { newPriceBook, retirePriceBook, rpc, testCode } from "./quotes-helpers.ts";

test.use({ storageState: STAFF_STATE });

const booksToRetire: Array<string> = [];

test.afterEach(async ({ request }) => {
  while (booksToRetire.length > 0) {
    const code = booksToRetire.pop();
    if (code) await retirePriceBook(request, code);
  }
});

/** A grade key no other book lists, so Auto (cheapest) can only pick the test book. */
const testGrade = () => `ECT${700 + Math.floor(Math.random() * 280)}`;

async function openBoardPrices(page: Page, code?: string) {
  await page.goto(code ? `/setup/board-prices?book=${code}` : "/setup/board-prices");
  await expect(page.getByRole("heading", { name: "Board prices", level: 1 })).toBeVisible();
  // The books render in the browser only: wait for them (or the empty state) before using the page.
  await expect(
    page.getByRole("heading", { name: "Price check" }).or(page.getByText("No price books yet")),
  ).toBeVisible({
    timeout: 30_000,
  });
}

/** The Price check panel's board picker. */
const priceCheck = (page: Page) =>
  page.locator("section").filter({ has: page.getByRole("heading", { name: "Price check" }) });

test("creates a book, edits and pastes prices, restores a version and deactivates it", async ({
  page,
}) => {
  // A long flow over several screens: give a cold dev server time.
  test.slow();
  const code = testCode();
  booksToRetire.push(code);
  const grade = testGrade();
  const gradeName = `ZZ ${grade.slice(3)} test grade`;
  const name = `ZZ Board ${code}`;
  await openBoardPrices(page);

  // A new book: one tier for every order size.
  await page.getByRole("button", { name: "New book" }).click();
  const create = page.getByRole("dialog", { name: "New price book" });
  await create.getByLabel("Code").fill(code);
  await create.getByLabel("Supplier name").fill(name);
  await create.getByRole("button", { name: "Create book" }).click();
  await expect(create).toBeHidden();
  await expect(page).toHaveURL(new RegExp(`book=${code}`));
  await expect(page.getByLabel("Supplier name")).toHaveValue(name);
  await expect(page.getByText("No grades yet.")).toBeVisible();

  // Add a grade, price it in the grid.
  await page.getByRole("button", { name: "Add grade", exact: true }).click();
  const addGrade = page.getByRole("dialog", { name: `Add grade to ${name}` });
  await addGrade.getByLabel("Grade", { exact: true }).selectOption("_custom");
  await addGrade.getByLabel("Grade code").fill(grade);
  await addGrade.getByLabel("Name as on the price list").fill(gradeName);
  await addGrade.getByRole("button", { name: "Add grade" }).click();
  await expect(addGrade).toBeHidden();
  const price = page.getByRole("textbox", { name: `${gradeName} All orders` });
  await price.fill("100");

  // And an adder.
  await page.getByRole("tab", { name: /Adders/ }).click();
  await page.getByRole("button", { name: "Add adder" }).click();
  await page.getByRole("textbox", { name: "Adder label" }).fill("ZZ wax coat");
  await page.getByRole("textbox", { name: "ZZ wax coat per MSF" }).fill("7.5");
  await expect(page.getByRole("tab", { name: "Adders (1)" })).toBeVisible();

  // Save with a reason.
  const unsaved = page.getByRole("status").filter({ hasText: "Unsaved changes" });
  await expect(unsaved).toBeVisible();
  await unsaved.getByRole("button", { name: "Save prices" }).click();
  const save = page.getByRole("dialog", { name: `Save ${name}` });
  await save.getByLabel("Reason").fill("ZZ first prices");
  await save.getByRole("button", { name: "Save prices" }).click();
  await expect(save).toBeHidden();
  await expect(unsaved).toBeHidden();

  // The price check prices the new grade from the saved book.
  const check = priceCheck(page);
  await check.getByLabel("Grade", { exact: true }).selectOption(grade);
  const line = check.getByRole("status");
  await expect(line).toContainText(name);
  await expect(line).toContainText("$100.00/MSF");

  // Paste a new grid from Excel (tab-separated, with a header row).
  await page.getByRole("button", { name: "Paste new prices" }).click();
  const paste = page.getByRole("dialog", { name: `Paste new prices — ${name}` });
  await paste.getByLabel("Paste from Excel").fill(`Grade\tAll orders\n${gradeName}\t$112.50`);
  await expect(paste).toContainText("1 price change");
  await expect(paste.getByRole("row").filter({ hasText: gradeName })).toContainText("+12.5%");
  await paste.getByRole("button", { name: "Apply and save" }).click();
  await expect(paste).toBeHidden();
  await page.getByRole("tab", { name: "Base prices" }).click();
  await expect(price).toHaveValue("112.5");
  await expect(line).toContainText("$112.50/MSF");

  // Supplier compare lists the book at its new price.
  await check.getByRole("button", { name: "Compare suppliers" }).click();
  const compareRow = check.getByRole("row").filter({ hasText: name });
  await expect(compareRow).toContainText("$112.50");
  await expect(compareRow.getByRole("button", { name: `Use ${name}` })).toBeVisible();

  // History keeps each replaced version; restoring the 100.00 one brings it back.
  await page.getByRole("tab", { name: "History", exact: true }).click();
  const versions = page.getByRole("tabpanel", { name: "History", exact: true }).locator("tbody tr");
  await expect(versions).toHaveCount(2);
  await expect(versions.first()).toContainText("Pasted new prices: 1 price changed");
  await expect(versions.nth(1)).toContainText("ZZ first prices");
  await versions.first().getByRole("button", { name: "Restore" }).click();
  const restore = page.getByRole("dialog", { name: /Restore version/ });
  await restore.getByRole("button", { name: "Restore this version" }).click();
  await expect(restore).toBeHidden();
  await expect(versions).toHaveCount(3);
  await expect(versions.first()).toContainText("Before restoring version");
  await expect(line).toContainText("$100.00/MSF");
  await page.getByRole("tab", { name: "Base prices" }).click();
  await expect(price).toHaveValue("100");

  // Deactivate: the book leaves the picker, so nothing prices the grade any more.
  await page.getByRole("button", { name: "Deactivate" }).click();
  const deactivate = page.getByRole("dialog", { name: `Deactivate ${name}?` });
  await expect(deactivate.getByLabel("Reason")).toHaveValue("Deactivated");
  await deactivate.getByRole("button", { name: "Deactivate" }).click();
  await expect(deactivate).toBeHidden();
  await expect(page.getByRole("button", { name: "Activate" })).toBeVisible();
  await expect(
    page.getByRole("table", { name: "Price books" }).getByRole("row").filter({ hasText: code }),
  ).toContainText("Inactive");
  // With other active books the grade shows as not listed; with none (a fresh database) the
  // picker has no books to price from at all.
  await expect(
    check
      .getByLabel("Grade", { exact: true })
      .locator(`option[value="${grade}"]`)
      .filter({ hasText: /not listed/ })
      .or(check.getByText("No board price books yet")),
  ).toHaveCount(1);

  // The reason the dialog offers follows the book's state (Activate now).
  await page.getByRole("button", { name: "Activate" }).click();
  const activate = page.getByRole("dialog", { name: `Activate ${name}?` });
  await expect(activate.getByLabel("Reason")).toHaveValue("Activated");
  await activate.getByRole("button", { name: "Cancel" }).click();
  await expect(activate).toBeHidden();
});

test("refuses a book code that is taken", async ({ page, request }) => {
  const existing = await newPriceBook(request);
  booksToRetire.push(existing.code);
  await openBoardPrices(page, existing.code);
  await page.getByRole("button", { name: "New book" }).click();
  const create = page.getByRole("dialog", { name: "New price book" });
  await create.getByLabel("Code").fill(existing.code);
  await create.getByLabel("Supplier name").fill("ZZ duplicate");
  await expect(create.getByText("A book already has this code.")).toBeVisible();
  await expect(create.getByRole("button", { name: "Create book" })).toBeDisabled();
});

test("keeps a grade's sheet limits on the book (Adjust Material Prices)", async ({
  page,
  request,
}) => {
  const book = await newPriceBook(request);
  booksToRetire.push(book.code);
  await openBoardPrices(page, book.code);

  await page.getByRole("tab", { name: "Sheet limits" }).click();
  const limits = page.getByRole("tabpanel", { name: "Sheet limits" });
  await limits.getByRole("textbox", { name: "ZZ 32 Min width (in)" }).fill("20");
  await limits.getByRole("textbox", { name: "ZZ 32 Min length (in)" }).fill("30.5");
  await limits.getByRole("textbox", { name: "ZZ 32 Max scores" }).fill("4");
  await limits.getByRole("textbox", { name: "ZZ 32 Min score gap (in)" }).fill("1.25");

  const unsaved = page.getByRole("status").filter({ hasText: "Unsaved changes" });
  await unsaved.getByRole("button", { name: "Save prices" }).click();
  const save = page.getByRole("dialog", { name: /^Save / });
  await save.getByLabel("Reason").fill("ZZ sheet limits");
  await save.getByRole("button", { name: "Save prices" }).click();
  await expect(save).toBeHidden();
  await expect(unsaved).toBeHidden();

  const books = await rpc<Array<{ code: string; body: { grades: Array<{ limits?: object }> } }>>(
    request,
    "listPriceBooks",
    {},
  );
  expect(books.find((b) => b.code === book.code)?.body.grades[0]?.limits).toEqual({
    minDeckle: 20,
    minChop: 30.5,
    maxScores: 4,
    minScoreGap: 1.25,
  });

  // The limits come back with the book after a reload.
  await page.reload();
  await expect(page.getByRole("heading", { name: "Price check" })).toBeVisible({ timeout: 30_000 });
  await page.getByRole("tab", { name: "Sheet limits" }).click();
  const deckle = page
    .getByRole("tabpanel", { name: "Sheet limits" })
    .getByRole("textbox", { name: "ZZ 32 Min width (in)" });
  await expect(deckle).toHaveValue("20");

  // What can't be read stays in its box, unsaved: neither another tab nor a save goes past it.
  const stopped = page.getByText("Check ZZ 32 Min width (in) first");
  await deckle.fill("abc");
  await expect(unsaved).toBeVisible();
  await page.getByRole("tab", { name: "Base prices" }).click();
  await expect(stopped).toBeVisible();
  await expect(deckle).toBeFocused();
  await expect(deckle).toHaveValue("abc");
  await expect(stopped).toHaveCount(0, { timeout: 10_000 });
  await unsaved.getByRole("button", { name: "Save prices" }).click();
  await expect(stopped).toBeVisible();
  await expect(save).toBeHidden();
  await unsaved.getByRole("button", { name: "Discard" }).click();
  await expect(deckle).toHaveValue("20");
  await expect(unsaved).toBeHidden();

  // So does a price below zero, which used to go back to the old one by itself.
  await page.getByRole("tab", { name: "Base prices" }).click();
  const price = page.getByRole("textbox", { name: "ZZ 32 0-10 MSF" });
  await price.fill("-5");
  await price.blur();
  await expect(price).toHaveValue("-5");
  await expect(unsaved).toBeVisible();
  await price.fill("200");
  await expect(unsaved).toBeHidden();
});
