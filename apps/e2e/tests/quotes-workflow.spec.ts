import { expect, test } from "@playwright/test";
import { STAFF_STATE, signIn, TEST_EMAIL } from "./auth.ts";
import {
  acquireQuotingSettingsLock,
  newCustomer,
  newQuote,
  openQuote,
  rpc,
} from "./quotes-helpers.ts";

test.use({ storageState: STAFF_STATE });

interface Approval {
  readonly required: string;
  readonly approvers: ReadonlyArray<string>;
  readonly autoApproveUnder: number;
}
interface Setup {
  readonly settings: { readonly approval: Approval };
}

test("marks a quote sent, lost with a reason, and reopens it", async ({ page, request }) => {
  await rpc(request, "upsertReferenceCode", {
    kind: "lost_reason",
    code: "ZZPRICE",
    description: "ZZ Price",
  });
  const customer = await newCustomer(request);
  const quote = await newQuote(request, { quoteType: "partition", customerCode: customer.code });
  await openQuote(page, quote);
  const header = page
    .getByRole("heading", { level: 1, name: `Quote ${quote.reference}` })
    .locator("..")
    .locator("..");

  await page.getByRole("button", { name: "Mark sent" }).click();
  await expect(page.getByText(`Quote ${quote.reference} marked sent`)).toBeVisible();
  await expect(header.getByText("Sent", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Mark sent" })).toHaveCount(0);

  await page.getByRole("button", { name: "Lost" }).click();
  const dialog = page.getByRole("dialog", { name: `Mark quote ${quote.reference} lost` });
  await dialog.getByRole("combobox", { name: "Why did we lose it?" }).click();
  await page.getByRole("option", { name: "ZZ Price" }).click();
  await dialog.getByRole("textbox", { name: "Note (optional)" }).fill("ZZ went elsewhere");
  await dialog.getByRole("button", { name: "Mark lost" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText("This quote is lost (ZZ went elsewhere)")).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Partition height" })).toBeDisabled();
  await expect(page.getByText("ZZ Price: ZZ went elsewhere")).toBeVisible();

  await page.getByRole("button", { name: "Reopen" }).click();
  await expect(page.getByText(`Quote ${quote.reference} reopened`)).toBeVisible();
  await expect(header.getByText("Draft", { exact: true })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Partition height" })).toBeEnabled();
});

test("converting a quote wins it and makes a spec and a sales order", async ({ page, request }) => {
  const customer = await newCustomer(request);
  const quote = await newQuote(request, {
    quoteType: "partition",
    customerCode: customer.code,
    title: "ZZ convert",
  });
  await openQuote(page, quote);
  // Converting is what wins the quote (there is no separate Won step).
  await page.getByRole("button", { name: "Convert to order" }).click();
  const dialog = page.getByRole("dialog", { name: `Convert quote ${quote.reference} to a spec` });
  await expect(dialog.getByRole("checkbox", { name: /^1,000 @/ })).toBeChecked();
  await dialog.getByRole("checkbox", { name: "Also raise a sales order" }).click();
  await dialog.getByRole("textbox", { name: "Customer PO / reference" }).fill("ZZ-PO-1");
  await dialog.getByRole("button", { name: "Create spec and order" }).click();
  await expect(dialog).toHaveCount(0);

  const banner = page.getByText(/^Converted to spec \d+ with order \d+\.$/);
  await expect(banner).toBeVisible();
  const match = /spec (\d+) with order (\d+)/.exec((await banner.textContent()) ?? "");
  const specNo = match?.[1] ?? "";
  const orderNo = match?.[2] ?? "";
  expect(specNo).not.toBe("");
  await expect(
    page
      .getByRole("heading", { level: 1, name: `Quote ${quote.reference}` })
      .locator("..")
      .locator(".."),
  ).toContainText("Won");
  await expect(page.getByRole("button", { name: "Convert to order" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Reopen" })).toHaveCount(0);

  await banner.getByRole("link", { name: specNo }).click();
  await expect(page).toHaveURL(new RegExp(`/specs/${specNo}$`));
  await expect(page.getByRole("heading", { level: 1, name: new RegExp(specNo) })).toBeVisible();
  await page.goBack();
  await banner.getByRole("link", { name: orderNo }).click();
  await expect(page).toHaveURL(new RegExp(`/orders/${orderNo}$`));
  await expect(page.getByRole("heading", { level: 1, name: new RegExp(orderNo) })).toBeVisible();
  await expect(page.getByText(customer.name).first()).toBeVisible();
});

test("the customer's copy shows prices, never costs or margins", async ({ page, request }) => {
  const customer = await newCustomer(request);
  const quote = await newQuote(request, {
    quoteType: "partition",
    customerCode: customer.code,
    title: "ZZ print",
  });
  await openQuote(page, quote);
  await page.getByRole("button", { name: "Print" }).click();
  await expect(page).toHaveURL(new RegExp(`/quotes/${quote.quoteNo}/print$`));
  const main = page.getByRole("main");
  await expect(main.getByText("QUOTATION", { exact: false }).first()).toBeVisible();
  await expect(main.getByText(customer.name).first()).toBeVisible();
  await expect(main.getByText(quote.reference).first()).toBeVisible();
  await expect(main.getByRole("columnheader", { name: /Unit price/ })).toBeVisible();
  await expect(main.getByRole("cell", { name: "1,000", exact: true })).toBeVisible();
  await expect(main.getByText(/cost|margin/i)).toHaveCount(0);
});

test.describe("approval", () => {
  /** The approval settings before the test changed them. */
  let previous: Approval | undefined;
  let releaseLock: (() => void) | undefined;

  // Restored here rather than in the test so a timeout cannot leave the test user approving.
  test.afterEach(async ({ request }) => {
    try {
      if (!previous) return;
      const before = previous;
      previous = undefined;
      const current = (await rpc<Setup>(request, "getQuotingSetup", null)).settings.approval;
      const approvers = before.approvers.includes(TEST_EMAIL)
        ? current.approvers
        : current.approvers.filter((e) => e !== TEST_EMAIL);
      await rpc(request, "updateQuotingSettings", {
        settings: { approval: { ...current, ...before, approvers } },
      });
    } finally {
      releaseLock?.();
      releaseLock = undefined;
    }
  });

  test("a quote waits for approval: saved and submitted, withdrawn, then approved", async ({
    page,
    request,
    browser,
  }) => {
    test.setTimeout(90_000);
    // Hold the shared settings lock so parallel quoting-rates tests cannot race on quoting_settings.
    releaseLock = await acquireQuotingSettingsLock(test.info().project.use.baseURL);
    // The test user approves; another staff member writes the quote, so it needs approval.
    // Approvers' own quotes need none, so the other tests are not affected meanwhile.
    const setup = await rpc<Setup>(request, "getQuotingSetup", null);
    previous = setup.settings.approval;
    await rpc(request, "updateQuotingSettings", {
      settings: {
        approval: {
          ...previous,
          required: "all",
          approvers: [...previous.approvers.filter((e) => e !== TEST_EMAIL), TEST_EMAIL],
          autoApproveUnder: 0,
        },
      },
    });
    const baseURL = test.info().project.use.baseURL;
    const author = await browser.newContext(baseURL ? { baseURL } : {});
    try {
      await signIn(author.request, "zz-e2e-author@rlpackaging.ca");
      const customer = await newCustomer(author.request);
      const quote = await newQuote(author.request, {
        quoteType: "partition",
        customerCode: customer.code,
      });
      const authorPage = await author.newPage();
      await openQuote(authorPage, quote);
      const bar = authorPage.getByRole("region", { name: "Approval" });
      await expect(bar).toContainText("Needs approval before it goes to the customer");
      await expect(authorPage.getByRole("button", { name: "Mark sent" })).toBeDisabled();
      await expect(authorPage.getByRole("button", { name: "Convert to order" })).toBeDisabled();
      await expect(authorPage.getByRole("button", { name: "Print" })).toBeDisabled();

      // An unsaved change is saved before the quote goes for approval.
      const height = authorPage.getByRole("textbox", { name: "Partition height" });
      await height.fill("20");
      await expect(authorPage.getByText("Unsaved changes")).toBeVisible();
      await bar.getByRole("button", { name: "Submit for approval" }).click();
      const dialog = authorPage.getByRole("dialog", {
        name: `Submit quote ${quote.reference} for approval`,
      });
      await expect(authorPage.getByText("Unsaved changes")).toHaveCount(0);
      await dialog.getByRole("textbox", { name: "Note to the approver" }).fill("ZZ rush");
      await dialog.getByRole("button", { name: "Submit for approval" }).click();
      await expect(dialog).toHaveCount(0);
      await expect(bar).toContainText("Waiting for approval");
      await expect(bar).toContainText("ZZ rush");
      await expect(height).toBeDisabled();
      await expect(height).toHaveValue("20");

      // Withdrawn: editable again.
      await bar.getByRole("button", { name: "Withdraw" }).click();
      await expect(bar).toContainText("Withdrawn from approval");
      await expect(height).toBeEnabled();
      await bar.getByRole("button", { name: "Submit for approval" }).click();
      await dialog.getByRole("button", { name: "Submit for approval" }).click();
      await expect(bar).toContainText("Waiting for approval");

      // The approver sees the margins and approves.
      await page.goto("/quotes?tab=approval");
      await expect(page.getByRole("row").filter({ hasText: quote.reference })).toBeVisible();
      await openQuote(page, quote);
      const approverBar = page.getByRole("region", { name: "Approval" });
      await expect(approverBar.getByRole("columnheader", { name: "Margin" })).toBeVisible();
      await approverBar.getByRole("button", { name: "Approve" }).click();
      await expect(approverBar).toContainText("Approved by");
      await expect(approverBar).not.toContainText("sends it back for approval");

      await authorPage.reload();
      await expect(bar).toContainText("Approved by");
      await expect(authorPage.getByRole("textbox", { name: "Partition height" })).toHaveValue("20");
      await authorPage.getByRole("button", { name: "Mark sent" }).click();
      await expect(authorPage.getByText(`Quote ${quote.reference} marked sent`)).toBeVisible();
    } finally {
      await author.close();
    }
  });
});
