import type { Page } from "@playwright/test";
import { expect, type Rpc, test } from "./fixtures.ts";
import { makeMany } from "./office-helpers.ts";
import { testCode } from "./quotes-helpers.ts";
import { press, rowWith } from "./screen.ts";

test.describe.configure({ timeout: 120_000 });

const COUNT = 70;
/** The height of the bar the frozen part sits under: shorter in compact view. */
const topBar = (page: Page) =>
  page.evaluate(
    () =>
      Number.parseFloat(
        getComputedStyle(document.documentElement).getPropertyValue("--app-header-h"),
      ) * Number.parseFloat(getComputedStyle(document.documentElement).fontSize),
  );

const numbered = (i: number) => String(i).padStart(3, "0");
const codeOf = (tag: string, i: number) => `ZZ${tag}${numbered(i)}`;
const newTag = () => testCode(7).slice(2);
const listCount = (page: Page) => page.getByTestId("list-count");

/** Suppliers `ZZ<tag>000` on, and the tag. */
async function newSuppliers(rpc: Rpc) {
  const tag = newTag();
  await makeMany(COUNT, (i) =>
    rpc.createSupplier({ code: codeOf(tag, i), name: `ZZ Scroll ${tag} ${numbered(i)}` }),
  );
  return tag;
}

/** Board grades `ZZ <tag> 000` on, and the tag. */
async function newGrades(rpc: Rpc, count: number) {
  const tag = newTag();
  await makeMany(count, (i) =>
    rpc.createMaterial({ grade: `ZZ ${tag} ${numbered(i)}`, description: "ZZ scroll" }),
  );
  return tag;
}

const bodyRows = (page: Page) => page.getByRole("row").filter({ has: page.getByRole("cell") });
const top = async (locator: ReturnType<Page["locator"]>) => (await locator.boundingBox())!.y;

/** Wait for the list, sorted by code so each row's place is known. */
async function openSuppliers(page: Page, tag: string) {
  await page.goto(`/suppliers?q=${tag}&sort=code`);
  await expect(listCount(page)).toHaveText(`First 50 of ${COUNT} suppliers`);
  await expect(bodyRows(page)).toHaveCount(50);
}

test("a list that had pages shows every row by scrolling, its search and headings in view", async ({
  page,
  rpc,
}) => {
  const tag = await newSuppliers(rpc);
  await openSuppliers(page, tag);

  const search = page.getByLabel("Search", { exact: true });
  const heading = page.getByRole("columnheader", { name: "Name" });

  // Past the old 25 rows, and on to the ones not shown at first.
  await rowWith(page, codeOf(tag, 45)).scrollIntoViewIfNeeded();
  await listCount(page).scrollIntoViewIfNeeded();
  await expect(listCount(page)).toHaveText(`${COUNT} suppliers`);
  await expect(bodyRows(page)).toHaveCount(COUNT);
  await rowWith(page, codeOf(tag, COUNT - 1)).scrollIntoViewIfNeeded();
  await expect(rowWith(page, codeOf(tag, COUNT - 1))).toBeInViewport();

  // The title has gone; the search box and headings sit under the top bar, in that order.
  await expect(page.getByRole("heading", { name: "Suppliers", level: 1 })).not.toBeInViewport();
  await expect(search).toBeInViewport({ ratio: 1 });
  await expect(heading).toBeInViewport({ ratio: 1 });
  expect(await top(search)).toBeGreaterThan(await topBar(page));
  expect(await top(heading)).toBeGreaterThan(await top(search));
  // No row shows in or above the frozen part: what is on screen there belongs to it.
  const covered = await heading.evaluate((th) => {
    const box = th.getBoundingClientRect();
    const rows = new Set<string>();
    for (let y = 1; y < box.bottom - 1; y += 4) {
      const row = document.elementFromPoint(box.left + 20, y)?.closest("tbody tr");
      if (row) rows.add(row.textContent ?? "");
    }
    return [...rows];
  });
  expect(covered).toEqual([]);

  // Opening a row and going back returns to the same place in as long a list.
  const far = rowWith(page, codeOf(tag, 60));
  await far.getByRole("link").first().click();
  await expect(page).toHaveURL(new RegExp(`/suppliers/${codeOf(tag, 60)}$`));
  await expect(page.getByRole("heading", { level: 1 })).toContainText(`ZZ Scroll ${tag} 060`);
  await page.goBack();
  await expect(bodyRows(page)).toHaveCount(COUNT);
  await expect(far).toBeInViewport();

  // Searching from down there shows the first match, without scrolling up for the box.
  await search.fill(codeOf(tag, 3));
  await expect(bodyRows(page)).toHaveCount(1);
  await expect(rowWith(page, codeOf(tag, 3))).toBeInViewport();
  await search.fill(tag);
  await expect(listCount(page)).toHaveText(`First 50 of ${COUNT} suppliers`);

  // Sorting from down there starts again from the top of the list too.
  await rowWith(page, codeOf(tag, 45)).scrollIntoViewIfNeeded();
  await heading.getByRole("button").click();
  await expect(heading).toHaveAttribute("aria-sort", /ascending|descending/);
  await expect(bodyRows(page).first()).toBeInViewport({ ratio: 1 });

  // In print the list is whole paper: nothing sticks over the rows.
  await page.emulateMedia({ media: "print" });
  expect(await heading.evaluate((th) => getComputedStyle(th.closest("thead")!).position)).not.toBe(
    "sticky",
  );
});

test("on a phone, a table that scrolls sideways keeps its headings over their columns", async ({
  page,
  rpc,
}) => {
  const tag = await newSuppliers(rpc);
  await page.setViewportSize({ width: 390, height: 800 });
  await openSuppliers(page, tag);
  await rowWith(page, codeOf(tag, 30)).scrollIntoViewIfNeeded();
  await page.mouse.move(200, 600);
  await page.mouse.wheel(0, 400);

  await expect(page.getByLabel("Search", { exact: true })).toBeInViewport({ ratio: 1 });
  // The real headings have scrolled away: a copy of them shows over the rows.
  const pinned = page.locator("[data-pinned-head]");
  await expect(pinned.getByText("Name", { exact: true })).toBeInViewport();

  // Scrolled sideways, each heading stays over its column.
  await page.getByRole("table").evaluate((table) => {
    table.parentElement!.scrollLeft = 120;
  });
  const left = (selector: string) =>
    page.locator(selector).evaluate((el) => Math.round(el.getBoundingClientRect().left));
  await expect
    .poll(async () =>
      Math.abs(
        (await left("[data-pinned-head] th:nth-child(3)")) -
          (await left("tbody tr:first-child td:nth-child(3)")),
      ),
    )
    .toBeLessThanOrEqual(1);

  // Pressing one sorts, like the real one.
  await page.getByRole("table").evaluate((table) => {
    table.parentElement!.scrollLeft = 0;
  });
  await pinned.locator("button", { hasText: "Name" }).click();
  await expect(page).toHaveURL(/[?&]sort=-?name/);
  // The page itself never scrolls sideways.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
});

test("a list with labelled filters keeps them and its headings in view", async ({ page, rpc }) => {
  const tag = await newGrades(rpc, COUNT);
  await page.goto(`/setup/materials?q=${tag}`);
  const search = page.getByLabel("Search", { exact: true });
  const grades = rowWith(page, tag);
  await expect(grades).toHaveCount(COUNT);
  // Until the page has loaded, the router puts it back to the top.
  await expect(async () => {
    await grades.nth(60).scrollIntoViewIfNeeded();
    await expect(search).toBeInViewport({ ratio: 1, timeout: 1_000 });
    // The table may be wider than the page, when a copy of its headings shows.
    await expect(
      page.getByText("Board type", { exact: true }).filter({ visible: true }).first(),
    ).toBeInViewport({ ratio: 1, timeout: 1_000 });
  }).toPass();

  // Filtering from down there keeps the filters under the hand and shows the first match.
  // `fill` alone presses nothing, and the page only moves for someone using the filters.
  await search.click();
  await search.fill(`ZZ ${tag} 003`);
  await expect(grades).toHaveCount(1);
  await expect(search).toBeInViewport({ ratio: 1 });
  await expect(grades.first()).toBeInViewport();
});

test("board inventory and reports draw 100 rows, and the rest when they are needed", async ({
  page,
  rpc,
}) => {
  const LONG = 230;
  const tag = newTag();
  const { id: materialId } = await rpc.createMaterial({
    grade: `ZZ ${tag}`,
    description: "ZZ scroll",
  });
  // Stock sheets of one grade, each a sixteenth longer than the last.
  await makeMany(LONG, (i) =>
    rpc.createPart({
      kind: "board",
      materialId,
      deckle16ths: 640,
      chop16ths: 800 + i,
      isStockBoard: true,
    }),
  );
  const rows = rowWith(page, `ZZ ${tag}`);
  const count = listCount(page);

  // Board inventory: more rows come by scrolling, and Back returns to as long a list.
  await page.goto(`/stock/board?q=ZZ%20${tag}`);
  await expect(count).toHaveText(`First 100 of ${LONG} rows`);
  await expect(rows).toHaveCount(100);
  await expect(async () => {
    await count.scrollIntoViewIfNeeded();
    await expect(count).toHaveText(`${LONG} rows`, { timeout: 1_000 });
  }).toPass();
  await expect(rows).toHaveCount(LONG);
  const far = rows.nth(200);
  await far.scrollIntoViewIfNeeded();
  await far.getByRole("link").first().click();
  await expect(page).toHaveURL(/\/stock\/\d+/);
  await page.goBack();
  await expect(rows).toHaveCount(LONG);
  await expect(far).toBeInViewport();

  // Opened afresh it starts from the first rows. With a size ticked, Re-order stays in reach
  // under them: more come only with Load more.
  await page.goto(`/stock/board?job=true&q=ZZ%20${tag}`);
  await expect(rows).toHaveCount(100);
  await rows.first().getByRole("checkbox").click();
  await expect(page.getByRole("table", { name: "Sizes to order" })).toBeVisible();
  await count.scrollIntoViewIfNeeded();
  await expect(count).toHaveText(`First 100 of ${LONG} rows`);
  await press(page, "Load more");
  // The ticked size has a row under Re-order as well.
  await expect(rows.and(page.locator('[data-testid^="board-"]'))).toHaveCount(200);

  // A report prints whole.
  await page.goto(`/reports/material-stock?show=all&q=ZZ%20${tag}`);
  await expect(count).toHaveText(`First 100 of ${LONG} rows`);
  await expect(rows).toHaveCount(100);
  await page.evaluate(() => window.dispatchEvent(new Event("beforeprint")));
  await expect(rows).toHaveCount(LONG);
});

test("a plain table draws 100 rows, and every one for the browser's find", async ({
  page,
  rpc,
}) => {
  const LONG = 110;
  const tag = await newGrades(rpc, LONG);
  await page.goto(`/setup/materials?q=${tag}`);
  const grades = rowWith(page, tag);
  await expect(listCount(page)).toHaveText(`First 100 of ${LONG} rows`);
  await expect(grades).toHaveCount(100);
  await page.keyboard.press("Control+f");
  await expect(grades).toHaveCount(LONG);
  await expect(listCount(page)).toHaveText(`${LONG} rows`);
});
