import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { rpc } from "./quotes-helpers.ts";

/**
 * Staff lists are continuous: no pages, more rows as you scroll, and the search box, filters and
 * column headings stay in view. Uses 70 made-up ZZ suppliers that share a tag, so a search for
 * the tag lists only them.
 */
test.use({ storageState: STAFF_STATE });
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

const codeOf = (tag: string, i: number) => `ZZ${tag}${String(i).padStart(3, "0")}`;

/** Suppliers `ZZ<tag>000` on, and the tag. */
async function newSuppliers(request: APIRequestContext) {
  const tag = `${Date.now().toString(36).slice(-4)}${Math.floor(Math.random() * 36).toString(36)}`;
  const upper = tag.toUpperCase();
  for (let from = 0; from < COUNT; from += 10) {
    await Promise.all(
      Array.from({ length: 10 }, (_, k) =>
        rpc(request, "createSupplier", {
          code: codeOf(upper, from + k),
          name: `ZZ Scroll ${upper} ${String(from + k).padStart(3, "0")}`,
        }),
      ),
    );
  }
  return upper;
}

const bodyRows = (page: Page) => page.getByRole("row").filter({ has: page.getByRole("cell") });
const rowOf = (page: Page, code: string) => page.getByRole("row").filter({ hasText: code });
const top = async (locator: ReturnType<Page["locator"]>) => (await locator.boundingBox())!.y;

/** Wait for the list, sorted by code so each row's place is known. */
async function openSuppliers(page: Page, tag: string) {
  // `page` is from when lists had pages: an old bookmark still opens the list.
  await page.goto(`/suppliers?q=${tag}&sort=code&page=3`);
  await expect(page.getByTestId("list-count")).toHaveText(`First 50 of ${COUNT} suppliers`, {
    timeout: 30_000,
  });
  await expect(bodyRows(page)).toHaveCount(50);
}

test("a list that had pages shows every row by scrolling, its search and headings in view", async ({
  page,
  request,
}) => {
  const tag = await newSuppliers(request);
  await openSuppliers(page, tag);
  await expect(page.getByRole("button", { name: "Next page" })).toHaveCount(0);

  const search = page.getByLabel("Search", { exact: true });
  const heading = page.getByRole("columnheader", { name: "Name" });

  // Past the old 25 rows, and on to the ones not shown at first.
  await rowOf(page, codeOf(tag, 45)).scrollIntoViewIfNeeded();
  await page.getByTestId("list-count").scrollIntoViewIfNeeded();
  await expect(page.getByTestId("list-count")).toHaveText(`${COUNT} suppliers`);
  await expect(bodyRows(page)).toHaveCount(COUNT);
  await rowOf(page, codeOf(tag, COUNT - 1)).scrollIntoViewIfNeeded();
  await expect(rowOf(page, codeOf(tag, COUNT - 1))).toBeInViewport();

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
  const far = rowOf(page, codeOf(tag, 60));
  await far.getByRole("link").first().click();
  await expect(page).toHaveURL(new RegExp(`/suppliers/${codeOf(tag, 60)}$`));
  await expect(page.getByRole("heading", { level: 1 })).toContainText(`ZZ Scroll ${tag} 060`);
  await page.goBack();
  await expect(bodyRows(page)).toHaveCount(COUNT);
  await expect(far).toBeInViewport();

  // Searching from down there shows the first match, without scrolling up for the box.
  await search.fill(codeOf(tag, 3));
  await expect(bodyRows(page)).toHaveCount(1);
  await expect(rowOf(page, codeOf(tag, 3))).toBeInViewport();
  await search.fill(tag);
  await expect(page.getByTestId("list-count")).toHaveText(`First 50 of ${COUNT} suppliers`);

  // Sorting from down there starts again from the top of the list too.
  await rowOf(page, codeOf(tag, 45)).scrollIntoViewIfNeeded();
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
  request,
}) => {
  const tag = await newSuppliers(request);
  await page.setViewportSize({ width: 390, height: 800 });
  await openSuppliers(page, tag);
  await rowOf(page, codeOf(tag, 30)).scrollIntoViewIfNeeded();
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

test("a list with labelled filters keeps them and its headings in view", async ({
  page,
  request,
}) => {
  const tag = `${Date.now().toString(36).slice(-5)}`.toUpperCase();
  const gradeOf = (i: number) => `ZZ ${tag} ${String(i).padStart(3, "0")}`;
  for (let from = 0; from < COUNT; from += 10) {
    await Promise.all(
      Array.from({ length: 10 }, (_, k) =>
        rpc(request, "createMaterial", { grade: gradeOf(from + k), description: "ZZ scroll" }),
      ),
    );
  }
  await page.goto(`/setup/materials?q=${tag}`);
  const search = page.getByLabel("Search", { exact: true });
  const grades = page.getByRole("row").filter({ hasText: tag });
  await expect(grades).toHaveCount(COUNT, { timeout: 30_000 });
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
  await search.fill(gradeOf(3));
  await expect(grades).toHaveCount(1);
  await expect(search).toBeInViewport({ ratio: 1 });
  await expect(grades.first()).toBeInViewport();
});

/** What the browser tells the page as it starts to print, without its print dialog. */
const aboutToPrint = (page: Page) =>
  page.evaluate(() => {
    window.dispatchEvent(new Event("beforeprint"));
  });

test("board inventory and reports draw 100 rows, and the rest when they are needed", async ({
  page,
  request,
}) => {
  const LONG = 230;
  const tag = `${Date.now().toString(36).slice(-5)}`.toUpperCase();
  const { id: materialId } = await rpc<{ id: number }>(request, "createMaterial", {
    grade: `ZZ ${tag}`,
    description: "ZZ scroll",
  });
  // Stock sheets of one grade, each a sixteenth longer than the last.
  for (let from = 0; from < LONG; from += 10) {
    await Promise.all(
      Array.from({ length: 10 }, (_, k) =>
        rpc(request, "createPart", {
          kind: "board",
          materialId,
          deckle16ths: 640,
          chop16ths: 800 + from + k,
          isStockBoard: true,
        }),
      ),
    );
  }
  const rows = page.getByRole("row").filter({ hasText: `ZZ ${tag}` });
  const count = page.getByTestId("list-count");

  // Board inventory: more rows come by scrolling, and Back returns to as long a list.
  await page.goto(`/stock/board?q=${encodeURIComponent(`ZZ ${tag}`)}`);
  await expect(count).toHaveText(`First 100 of ${LONG} rows`, { timeout: 30_000 });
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
  await page.goto(`/stock/board?job=true&q=${encodeURIComponent(`ZZ ${tag}`)}`);
  await expect(rows).toHaveCount(100, { timeout: 30_000 });
  await rows.first().getByRole("checkbox").click();
  await expect(page.getByRole("list", { name: "Sizes to order" })).toBeVisible();
  await count.scrollIntoViewIfNeeded();
  await expect(count).toHaveText(`First 100 of ${LONG} rows`);
  await page.getByRole("button", { name: "Load more" }).click();
  await expect(rows).toHaveCount(200);

  // A report prints whole.
  await page.goto(`/reports/material-stock?show=all&q=${encodeURIComponent(`ZZ ${tag}`)}`);
  await expect(count).toHaveText(`First 100 of ${LONG} rows`, { timeout: 30_000 });
  await expect(rows).toHaveCount(100);
  await aboutToPrint(page);
  await expect(rows).toHaveCount(LONG);
});

test("a plain table draws 100 rows, and every one for the browser's find", async ({
  page,
  request,
}) => {
  const LONG = 110;
  const tag = `${Date.now().toString(36).slice(-5)}`.toUpperCase();
  for (let from = 0; from < LONG; from += 10) {
    await Promise.all(
      Array.from({ length: 10 }, (_, k) =>
        rpc(request, "createMaterial", {
          grade: `ZZ ${tag} ${String(from + k).padStart(3, "0")}`,
          description: "ZZ scroll",
        }),
      ),
    );
  }
  await page.goto(`/setup/materials?q=${tag}`);
  const grades = page.getByRole("row").filter({ hasText: tag });
  await expect(page.getByTestId("list-count")).toHaveText(`First 100 of ${LONG} rows`, {
    timeout: 30_000,
  });
  await expect(grades).toHaveCount(100);
  await page.keyboard.press("Control+f");
  await expect(grades).toHaveCount(LONG);
  await expect(page.getByTestId("list-count")).toHaveText(`${LONG} rows`);
});
