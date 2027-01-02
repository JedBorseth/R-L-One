import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { acquireQuotingSettingsLock, testCode } from "./quotes-helpers.ts";

// The buying exchange rate is a shared quoting setting: hold the settings lock against
// parallel specs and put it back in afterEach. The tests never reach the Bank of Canada: they
// read whatever rate the server has saved (none, on a fresh database) and expect that.
test.describe.configure({ mode: "serial" });

interface FxRate {
  readonly rateDate: string;
  readonly rate: number;
  readonly fetchedAt: string;
}

interface Setup {
  readonly settings: { readonly fxAuto?: boolean; readonly fxUSDCAD?: number };
  readonly fx: FxRate | null;
}

async function openRates(page: Page) {
  await page.goto("/setup/quoting-rates");
  await expect(page.getByRole("heading", { name: "Quoting rates", level: 1 })).toBeVisible();
  await expect(page.getByRole("button", { name: "Save settings" })).toBeVisible();
}

let releaseLock: (() => void) | undefined;
let restore: Setup["settings"] | undefined;

test.afterEach(async ({ rpc }) => {
  try {
    if (restore !== undefined) {
      const before = restore;
      restore = undefined;
      await rpc.updateQuotingSettings({
        settings: { fxAuto: before.fxAuto ?? true, fxUSDCAD: before.fxUSDCAD ?? 1.38 },
      });
    }
  } finally {
    releaseLock?.();
    releaseLock = undefined;
  }
});

test("the buying exchange rate follows the Bank of Canada until it is turned off", async ({
  page,
  rpc,
}) => {
  releaseLock = await acquireQuotingSettingsLock(test.info().project.use.baseURL);
  restore = (await rpc.getQuotingSetup(null)).settings;
  await rpc.updateQuotingSettings({ settings: { fxAuto: true } });
  const fx = await rpc.latestFxRate(null);

  await openRates(page);
  const follow = page.getByRole("switch", { name: "Follow the Bank of Canada daily rate" });
  const rate = page.getByRole("textbox", { name: "FX US$ → CA$" });
  const buffer = page.getByRole("textbox", { name: "Buffer on the bank's rate" });
  await expect(follow).toBeChecked();
  await expect(rate).toBeDisabled();
  // The cushion on the bank's rate applies only while following it.
  await expect(buffer).toBeEnabled();
  await expect(page.getByRole("button", { name: "Check now" })).toBeVisible();
  if (fx === null) {
    await expect(page.getByText("No Bank of Canada rate fetched yet.")).toBeVisible();
  } else {
    await expect(rate).toHaveValue(String(fx.rate));
    await expect(page.getByText(/^Bank of Canada rate for .+ · updated .+/)).toBeVisible();
  }

  // Off: the rate is typed in, saved, and kept.
  await follow.click();
  await expect(follow).not.toBeChecked();
  await expect(rate).toBeEnabled();
  await expect(buffer).toBeDisabled();
  await rate.fill("1.2345");
  await page.getByRole("button", { name: "Save settings" }).click();
  await expect(page.getByText("Quoting settings saved")).toBeVisible();

  await page.reload();
  await expect(follow).not.toBeChecked();
  await expect(rate).toBeEnabled();
  await expect(rate).toHaveValue("1.2345");
  await expect(page.getByText("CA$ per US$ when buying from a US$ price book")).toBeVisible();

  // On again: read-only, following the bank once saved.
  await follow.click();
  await expect(follow).toBeChecked();
  await expect(rate).toBeDisabled();
  await page.getByRole("button", { name: "Save settings" }).click();
  await expect(page.getByText("Quoting settings saved")).toBeVisible();
  await page.reload();
  await expect(follow).toBeChecked();
  await expect(rate).toBeDisabled();
  if (fx !== null) await expect(rate).toHaveValue(String(fx.rate));
});

test("a new US$ purchase order starts with the Bank of Canada rate", async ({ page, rpc }) => {
  const code = testCode();
  const name = `ZZ US Supplies ${code}`;
  await rpc.createSupplier({ code, name, currencyCode: "USD" });
  const fx = await rpc.latestFxRate(null);

  await page.goto("/purchasing");
  await expect(page.getByPlaceholder("Search PO, supplier, job, grade, size…")).toBeVisible();
  await page.getByRole("button", { name: "New PO", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "New purchase order" });
  await dialog.getByLabel("Supplier").click();
  await page.getByRole("option", { name: new RegExp(name) }).click();
  const rate = dialog.getByLabel(/Exchange rate/);
  if (fx === null) {
    await expect(rate).toHaveValue("");
    await expect(dialog.getByText(/Bank of Canada/)).toBeHidden();
  } else {
    await expect(rate).toHaveValue(String(fx.rate));
    await expect(dialog.getByText(/^Bank of Canada, /)).toBeVisible();
  }

  // A rate typed in is kept, and the bank's hint goes.
  await rate.fill("1.25");
  await expect(rate).toHaveValue("1.25");
  await expect(dialog.getByText(/^Bank of Canada, /)).toBeHidden();
});
