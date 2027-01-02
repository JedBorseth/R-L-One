import { expect, test } from "./fixtures.ts";
import { drawnRow } from "./long-table.ts";
import {
  newCustomer,
  newQuote,
  openQuote,
  openQuoteTab,
  pricePanel,
  testCode,
} from "./quotes-helpers.ts";
import { openPage } from "./screen.ts";

test("read-only staff see a quote's overview, without prices or edit buttons", async ({
  rpc,
  pageAs,
}) => {
  const customer = await newCustomer(rpc);
  const quote = await newQuote(rpc, {
    quoteType: "partition",
    customerCode: customer.code,
    title: `ZZ access ${testCode()}`,
  });

  const page = await pageAs(["readonly"]);

  await openPage(page, "/quotes", "Quotes");
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  await expect(page.getByRole("link", { name: "New quote" })).toHaveCount(0);
  await expect(page.getByRole("columnheader", { name: "Min qty" })).toBeVisible();
  for (const name of ["Unit price", "Total", "Margin"]) {
    await expect(page.getByRole("columnheader", { name, exact: true })).toHaveCount(0);
  }

  await openQuote(page, quote);
  await expect(page.getByText("Prices are not shown for your role")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Save/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Print" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Send \d+ price/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "More actions" })).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: /^Price each/ })).toHaveCount(0);

  await page.goto("/quotes/new");
  await expect(page.getByText("You can't create quotes")).toBeVisible();
});

test("sales price quotes by their margins, without seeing costs", async ({ rpc, pageAs }) => {
  const customer = await newCustomer(rpc);
  const quote = await newQuote(rpc, {
    quoteType: "partition",
    customerCode: customer.code,
    title: `ZZ sales ${testCode()}`,
  });

  const page = await pageAs(["sales"]);

  await openQuote(page, quote);
  await expect(page.getByRole("button", { name: /^Save/ })).toBeVisible();
  await expect(page.getByText("Prices are not shown for your role")).toHaveCount(0);
  const prices = pricePanel(page);
  await expect(prices.getByRole("textbox", { name: /^Price each/ }).first()).toBeVisible();
  await expect(prices.getByRole("columnheader", { name: "Cost" })).toHaveCount(0);
  await expect(prices.getByRole("columnheader", { name: "Margin" })).toBeVisible();
  const costing = await openQuoteTab(page, "Board and costing");
  await expect(costing.getByRole("rowheader", { name: "Price each" })).toBeVisible();
  await expect(costing.getByRole("rowheader", { name: "Margin", exact: true })).toBeVisible();
});

test("read-only staff see setup screens without edit buttons, rates or costs", async ({
  rpc,
  pageAs,
}) => {
  const code = testCode(6);
  await rpc.createMachine({ code, description: "ZZ access gluer", labourRate: 70 });

  const page = await pageAs(["readonly"]);

  await page.goto("/setup/machines");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Machines");
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  await expect(await drawnRow(page, code)).toContainText("ZZ access gluer");
  await expect(page.getByRole("button", { name: "New machine" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: `Edit ${code}` })).toHaveCount(0);
  await expect(page.getByRole("columnheader", { name: "Labour /h" })).toHaveCount(0);

  await page.goto("/setup/calendar");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Production calendar");
  await expect(page.getByRole("button", { name: "Set a day" })).toHaveCount(0);

  await page.goto("/setup/flutes");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Flutes");
  await expect(page.getByRole("button", { name: "New flute" })).toHaveCount(0);

  await page.goto("/setup/quoting-rates");
  await expect(page.getByText("Quoting rates are costs")).toBeVisible();
});

test("buyers see board prices but can't change them; quoting keeps them", async ({ pageAs }) => {
  const page = await pageAs(["purchasing"]);

  await openPage(page, "/setup/board-prices", "Board prices");
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  await expect(page.getByRole("button", { name: "New book" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Paste new prices" })).toHaveCount(0);

  const quoting = await pageAs(["estimating"]);

  await quoting.goto("/setup/board-prices");
  await expect(quoting.getByRole("button", { name: "New book" })).toBeVisible();
});
