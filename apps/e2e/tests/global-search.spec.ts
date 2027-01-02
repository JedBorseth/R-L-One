import type { Locator, Page } from "@playwright/test";
import { openCommandMenu } from "./command-menu.ts";
import { businessDaysFromToday, businessToday, shownDate } from "./dates.ts";
import { expect, type Rpc, test } from "./fixtures.ts";
import { holdCalls } from "./lost-answer.ts";
import { testCode } from "./print-helpers.ts";
import { customerNamed, orderedItem } from "./records.ts";
import { says } from "./screen.ts";

/** An order placed under the customer's own PO number. */
async function newOrder(rpc: Rpc) {
  const customerPo = `ZZPO${testCode()}`;
  const order = await orderedItem(rpc, "ZZ Search", { price: 0.5, customerPo, dueIn: 15 });
  return { ...order, customerPo, name: `ZZ Search ${order.code}` };
}

/** Opens the ⌘K menu on `path`. `found(kind)` is the records it lists under that heading. */
async function openMenu(page: Page, path = "/") {
  await page.goto(path);
  const { menu, input } = await openCommandMenu(page);
  const found = (kind: string) => menu.getByRole("group", { name: kind }).getByRole("option");
  return { menu, input, found };
}

/** The option Enter opens. */
const isNext = (option: Locator) => expect(option).toHaveAttribute("aria-selected", "true");

test("screens come before records: “produ” opens Production", async ({ page, rpc }) => {
  const code = await customerNamed(rpc, "ZZ Produce");
  const { menu, input, found } = await openMenu(page);
  // The shortcut closes it and opens it again, now that the page is listening.
  await page.keyboard.press("ControlOrMeta+k");
  await expect(menu).toBeHidden();
  await page.keyboard.press("ControlOrMeta+k");
  await input.fill("produ");

  const first = menu.getByRole("option").first();
  await expect(first).toHaveText("Production");
  await isNext(first);

  // The customer is found too, under the screens, and leaves the highlight where it was.
  await expect(found("Customers").filter({ hasText: `ZZ Produce ${code}` })).toBeVisible();
  await expect(menu.getByRole("group").first()).toHaveAccessibleName("Screens");
  await expect(first).toHaveText("Production");
  await isNext(first);

  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/production$/);
  await expect(menu).toBeHidden();
});

test("finds an order by the customer's PO number, and offers it again as a recent", async ({
  page,
  rpc,
}) => {
  const { customerPo, orderNo } = await newOrder(rpc);
  const { menu, input, found } = await openMenu(page);
  await input.fill(customerPo.toLowerCase());

  // No screen matches, so the first record is highlighted once it arrives.
  const row = found("Sales orders");
  await says(
    row,
    String(orderNo),
    `Ordered ${shownDate(businessToday())} · Due ${shownDate(businessDaysFromToday(15))}`,
  );
  await isNext(row);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`/orders/${orderNo}$`));
  await expect(menu).toBeHidden();

  await openMenu(page, "/customers");
  const recent = found("Recent").first();
  await expect(recent).toContainText(String(orderNo));
  await isNext(recent);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`/orders/${orderNo}$`));
});

test("a prefix looks for one kind of record", async ({ page, rpc }) => {
  const { code, name } = await newOrder(rpc);
  const { menu, input } = await openMenu(page);

  await input.fill(`customer ${code}`);
  await expect(menu.getByText("Only customers")).toBeVisible();
  await expect(menu.getByRole("option")).toHaveCount(1);
  await expect(menu.getByRole("group", { name: "Customers" })).toContainText(name);
});

// The database offers names at 0.6 likeness or more until the search lowers that to 0.4 for
// itself. "merdian" is 0.545 like "Meridian", so it is found only if the settings the server
// sends reach the search. Server tests can't tell: their database client isn't the worker's.
test("offers a customer whose name is misspelled", async ({ page, rpc }) => {
  const code = await customerNamed(rpc, "ZZ Meridian Coffee");
  const { menu, input } = await openMenu(page);
  await input.fill("customer merdian");
  await expect(menu.getByRole("group", { name: "Similar names" })).toContainText(
    `ZZ Meridian Coffee ${code}`,
  );
});

test("leaves out records the user can't open", async ({ rpc, pageAs }) => {
  const { code, customerPo, orderNo } = await newOrder(rpc);
  // The shop floor sees orders but not customers.
  const page = await pageAs(["shopfloor"]);
  const { menu, input } = await openMenu(page);
  await input.fill(customerPo);
  await expect(menu.getByRole("group", { name: "Sales orders" })).toContainText(String(orderNo));

  await input.fill(`customer ${code}`);
  await expect(menu.getByText("Nothing matches.")).toBeVisible();
  await expect(menu.getByRole("option")).toHaveCount(0);
});

test("Enter never opens results for text that has changed", async ({ page, rpc }) => {
  const code = await customerNamed(rpc, "ZZ Late");
  // Every search for the longer text waits until the test lets it go.
  const held = await holdCalls(page, "globalSearch", "nosuch");
  const { menu, input } = await openMenu(page);
  await input.fill(code);
  const row = menu.getByRole("option").filter({ hasText: `ZZ Late ${code}` });
  await isNext(row);

  await input.fill(`${code} nosuch`);
  await expect(row).toHaveAttribute("aria-disabled", "true");
  await expect(row).toHaveAttribute("aria-selected", "false");
  await page.keyboard.press("Enter");
  await expect(menu).toBeVisible();
  await expect(page).toHaveURL(/\/$/);

  held.release();
  // Whatever the new search found (nothing, or similar names) is open to pick again.
  await expect(menu.locator('[aria-disabled="true"]')).toHaveCount(0);
});

test("Enter pressed before the results are in opens the record with that number, not a name", async ({
  page,
  rpc,
}) => {
  const { name, orderNo } = await newOrder(rpc);
  const { menu, input, found } = await openMenu(page);
  const waits = menu.getByText("Opens as soon as it is found");

  // A name is read first, whatever it finds.
  let held = await holdCalls(page, "globalSearch");
  await input.fill(name.replace(/\s\S+$/, ""));
  await input.press("Enter");
  held.release();
  await expect(menu.getByRole("group", { name: "Customers" })).toBeVisible();
  await expect(menu).toBeVisible();

  // Typing on takes the Enter back.
  held = await holdCalls(page, "globalSearch");
  await input.fill(String(orderNo).slice(0, -1));
  await input.press("Enter");
  await expect(waits).toBeVisible();
  await input.press("End");
  await expect(waits).toBeHidden();
  await input.press("Enter");
  await expect(waits).toBeVisible();
  await input.pressSequentially(String(orderNo).slice(-1));
  await expect(waits).toBeHidden();
  held.release();
  const row = found("Sales orders").first();
  await expect(row).toContainText(String(orderNo));
  await expect(page).toHaveURL(/\/$/);

  // Left alone, it opens the order.
  await input.fill("");
  held = await holdCalls(page, "globalSearch");
  await input.fill(`so ${orderNo}`);
  await input.press("Enter");
  await expect(waits).toBeVisible();
  held.release();
  await expect(page).toHaveURL(new RegExp(`/orders/${orderNo}$`));
  await expect(menu).toBeHidden();
});
