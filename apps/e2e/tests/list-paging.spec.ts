import { readFile } from "node:fs/promises";
import { expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { rpc } from "./quotes-helpers.ts";

/**
 * The big staff lists have no row cap: they load a page from the server at a time as you
 * scroll, and search, filters, sort and Export CSV run over every matching row, not just the
 * loaded ones. Uses 105 made-up ZZ customers that share a tag, so a search for the tag lists
 * only them and the first page (100) leaves five to load.
 */
test.use({ storageState: STAFF_STATE });
test.describe.configure({ timeout: 120_000 });

const COUNT = 105;

/** `ZZ` + a five-character tag + a three-digit index: ten characters, the longest code. */
const codeOf = (tag: string, i: number) => `ZZ${tag}${String(i).padStart(3, "0")}`;

const bodyRows = (page: Page) => page.getByRole("row").filter({ has: page.getByRole("cell") });

test("a list loads more rows as you scroll, and searches, sorts and exports on the server", async ({
  page,
  request,
}) => {
  const tag = Date.now().toString(36).toUpperCase().slice(-5);
  // The first one alone, so it is the oldest and off the first (newest-first) page; the rest a
  // few at a time.
  const make = (i: number) =>
    rpc(request, "createCustomer", {
      code: codeOf(tag, i),
      name: `ZZ Paging ${tag} ${String(i).padStart(3, "0")}`,
    });
  await make(0);
  for (let from = 1; from < COUNT; from += 15) {
    await Promise.all(Array.from({ length: Math.min(15, COUNT - from) }, (_, k) => make(from + k)));
  }

  await page.goto(`/customers?q=${tag}`);
  const count = page.getByTestId("list-count");
  // The first page: 100 of them, and the list says there is more.
  await expect(count).toHaveText("First 100 accounts", { timeout: 30_000 });
  await expect(bodyRows(page)).toHaveCount(100);
  await expect(page.getByRole("button", { name: "Load more" })).toBeVisible();

  // Export CSV covers every matching customer, not only the loaded page.
  const saved = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export CSV" }).click();
  const csv = await readFile((await (await saved).path()) ?? "", "utf8");
  const lines = csv
    .replace(/^\uFEFF/, "")
    .trimEnd()
    .split("\r\n");
  expect(lines).toHaveLength(COUNT + 1);

  // Scrolling to the foot of the list loads the rest.
  await count.scrollIntoViewIfNeeded();
  await expect(count).toHaveText(`${COUNT} accounts`);
  await expect(bodyRows(page)).toHaveCount(COUNT);
  await expect(page.getByRole("button", { name: "Load more" })).toHaveCount(0);

  // Sorted by name on the server: the oldest one, which was not on the first page, comes top.
  await page.goto(`/customers?q=${tag}`);
  await expect(count).toHaveText("First 100 accounts", { timeout: 30_000 });
  await expect(page.getByRole("row").filter({ hasText: codeOf(tag, 0) })).toHaveCount(0);
  const nameHeader = page.getByRole("columnheader", { name: "Name" });
  await nameHeader.getByRole("button", { name: "Name" }).click();
  await expect(nameHeader).toHaveAttribute("aria-sort", "ascending");
  await expect(bodyRows(page).first()).toContainText(codeOf(tag, 0));

  // A search finds a customer that was never loaded.
  await page.goto("/customers");
  await page.getByLabel("Search").fill(codeOf(tag, 1));
  await expect(bodyRows(page)).toHaveCount(1);
  await expect(bodyRows(page).first()).toContainText(`ZZ Paging ${tag} 001`);
  await expect(count).toHaveText("1 account");
});
