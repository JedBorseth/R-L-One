import { expect, test } from "@playwright/test";
import { STAFF_STATE, signIn, TEST_EMAIL } from "./auth.ts";
import {
  acquireQuotingSettingsLock,
  marginOf,
  newCustomer,
  newQuote,
  newTaxCode,
  openMore,
  openQuote,
  openQuoteTab,
  pickStatus,
  rpc,
  sendButton,
  testCode,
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

test("sends a quote with a log, keeps it as sent, loses it and requotes it", async ({
  page,
  request,
}) => {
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

  // Mark sent records who it went to; the prices as sent are kept with the record.
  await sendButton(page).click();
  const send = page.getByRole("dialog", { name: `Send quote ${quote.reference}` });
  await send.getByRole("textbox", { name: "Sent to" }).fill("zz.buyer@example.com");
  await send.getByRole("textbox", { name: "Note (optional)" }).fill("ZZ emailed the PDF");
  await send.getByRole("button", { name: "Mark sent" }).click();
  await expect(send).toHaveCount(0);
  await expect(page.getByText(`Quote ${quote.reference} sent`)).toBeVisible();
  await expect(header.getByText("Sent", { exact: true })).toBeVisible();
  await expect(sendButton(page)).toHaveCount(0);
  await openQuoteTab(page, "History");
  const log = page.getByRole("list", { name: "Sent log" });
  await expect(log).toContainText("zz.buyer@example.com");
  await expect(log).toContainText("ZZ emailed the PDF");

  // Kept as the customer got it: the inputs lock, internal notes still save.
  await openQuoteTab(page, "Quote");
  await expect(page.getByText(/kept as the customer got it/)).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Partition height" })).toBeDisabled();
  await openMore(page, "Notes");
  await page
    .getByRole("textbox", { name: "Internal notes (not shown to the customer)" })
    .fill("ZZ follow up Friday");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText(`Quote ${quote.reference} saved`)).toBeVisible();

  await pickStatus(page, quote.reference, "Lost");
  const dialog = page.getByRole("dialog", { name: `Mark quote ${quote.reference} lost` });
  await dialog.getByRole("combobox", { name: "Why did we lose it?" }).click();
  await page.getByRole("option", { name: "ZZ Price" }).click();
  await dialog.getByRole("textbox", { name: "Note (optional)" }).fill("ZZ went elsewhere");
  await dialog.getByRole("button", { name: "Mark lost" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText(/This quote is lost \(ZZ Price: ZZ went elsewhere\)/)).toBeVisible();
  await openQuoteTab(page, "History");
  await expect(page.getByText("ZZ Price: ZZ went elsewhere", { exact: true })).toBeVisible();

  // Requoting makes the next version as a new draft; the lost one stays as it was.
  await page.getByRole("button", { name: "Requote" }).click();
  const requote = page.getByRole("dialog", { name: `Requote ${quote.reference}` });
  await requote.getByRole("radio", { name: /The prices sent/ }).check();
  await requote.getByRole("textbox", { name: "Detail (optional)" }).fill("ZZ came back");
  await requote.getByRole("button", { name: "Make new version" }).click();
  await expect(page).not.toHaveURL(new RegExp(`/quotes/${quote.quoteNo}$`));
  await expect(page.getByRole("textbox", { name: "Partition height" })).toBeEnabled();
  await openQuoteTab(page, "History");
  const versions = page.getByRole("list", { name: "Versions" });
  await expect(versions).toContainText(quote.reference);
  await expect(versions).toContainText("ZZ came back");

  await versions.getByRole("link", { name: quote.reference }).click();
  await expect(page).toHaveURL(new RegExp(`/quotes/${quote.quoteNo}$`));
  // The customer still holds this one until the new version is sent.
  await expect(page.getByText(/is being made from this one/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Requote" })).toHaveCount(0);
});

test("converting a quote wins it and makes an item and a sales order", async ({
  page,
  request,
}) => {
  const customer = await newCustomer(request);
  const quote = await newQuote(request, {
    quoteType: "partition",
    customerCode: customer.code,
    title: "ZZ convert",
  });
  await openQuote(page, quote);
  // Converting is what wins the quote (there is no separate Won step).
  await page.getByRole("button", { name: "Convert to order" }).click();
  const dialog = page.getByRole("dialog", { name: `Convert quote ${quote.reference} to an order` });
  // It asks for the order's own details; what was quoted and approved is not asked for again.
  await expect(dialog.getByRole("button", { name: /^1,000 @/ })).toBeVisible();
  await expect(dialog.getByRole("checkbox")).toHaveCount(0);
  await dialog.getByRole("textbox", { name: "Customer PO / reference" }).fill("ZZ-PO-1");
  await dialog.getByRole("button", { name: "Create order" }).click();
  await expect(dialog).toHaveCount(0);

  const banner = page.getByText(/^Converted to item [A-Z]{2,5}\d+ with order \d+\.$/);
  await expect(banner).toBeVisible();
  const match = /item ([A-Z]{2,5}\d+) with order (\d+)/.exec((await banner.textContent()) ?? "");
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

  await banner.getByRole("link", { name: orderNo }).click();
  await expect(page).toHaveURL(new RegExp(`/orders/${orderNo}$`));
  await expect(page.getByRole("heading", { level: 1, name: new RegExp(orderNo) })).toBeVisible();
  await expect(page.getByText(customer.name).first()).toBeVisible();
});

test("a second quote won on the same PO goes on the first one's order", async ({
  page,
  request,
}) => {
  const customer = await newCustomer(request);
  const make = (title: string) =>
    newQuote(request, { quoteType: "partition", customerCode: customer.code, title });
  const first = await make("ZZ first of the PO");
  const second = await make("ZZ second of the PO");
  const converted = page.getByText(/^Converted to item [A-Z]{2,5}\d+ with order \d+\.$/);

  await openQuote(page, first);
  await page.getByRole("button", { name: "Convert to order" }).click();
  const dialog = page.getByRole("dialog", { name: /^Convert quote/ });
  await dialog.getByRole("textbox", { name: "Customer PO / reference" }).fill("ZZ-PO-BOTH");
  await dialog.getByRole("button", { name: "Create order" }).click();
  await expect(converted).toBeVisible();
  const orderNo = /order (\d+)/.exec((await converted.textContent()) ?? "")?.[1] ?? "";
  expect(orderNo).not.toBe("");

  await openQuote(page, second);
  await page.getByRole("button", { name: "Convert to order" }).click();
  await dialog.getByRole("combobox", { name: "Order", exact: true }).click();
  await page.getByRole("option", { name: new RegExp(`^${orderNo}`) }).click();
  // The order's PO fills in, and is not warned about as a duplicate of itself.
  await expect(dialog.getByRole("textbox", { name: "Customer PO / reference" })).toHaveValue(
    "ZZ-PO-BOTH",
  );
  await expect(dialog.getByText(/is already on order/)).toHaveCount(0);
  await dialog.getByRole("button", { name: `Add to order ${orderNo}` }).click();
  await expect(converted).toContainText(`with order ${orderNo}.`);
});

test("converting a prospect's quote converts the prospect before its first order", async ({
  page,
  request,
}) => {
  const code = testCode();
  const name = `ZZ Prospect ${code}`;
  // Its tax code fills in the convert box, which asks for one.
  const taxCode = await newTaxCode(request);
  await rpc(request, "createCustomer", {
    code,
    name,
    accountType: "prospect",
    taxCode: taxCode.code,
  });
  const quote = await newQuote(request, {
    quoteType: "partition",
    customerCode: code,
    title: "ZZ first order",
  });
  await openQuote(page, quote);
  await page.getByRole("button", { name: "Convert to order" }).click();
  const dialog = page.getByRole("dialog", { name: `Convert quote ${quote.reference} to an order` });
  await expect(dialog).toContainText(`${name} is a prospect.`);
  await expect(dialog.getByRole("button", { name: "Create order" })).toBeDisabled();

  await dialog.getByRole("button", { name: "Convert to customer" }).click();
  const account = page.getByRole("dialog", { name: "Convert to customer" });
  await account.getByLabel("Convert without them").check();
  await account.getByRole("button", { name: "Convert", exact: true }).click();
  await expect(account).toHaveCount(0);
  await dialog.getByRole("button", { name: "Create order" }).click();
  await expect(page.getByText(/^Converted to item [A-Z]{2,5}\d+ with order \d+\.$/)).toBeVisible();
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
    test.setTimeout(120_000);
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
      await expect(sendButton(authorPage)).toBeDisabled();
      await expect(authorPage.getByRole("button", { name: "Convert to order" })).toBeDisabled();
      await expect(authorPage.getByRole("button", { name: "Print", exact: true })).toBeDisabled();

      // An unsaved change is saved before the quote goes for approval.
      const height = authorPage.getByRole("textbox", { name: "Partition height" });
      await height.fill("20");
      await expect(authorPage.getByText("Unsaved changes")).toBeVisible();
      await bar.getByRole("button", { name: "Submit for approval" }).click();
      const dialog = authorPage.getByRole("dialog", {
        name: `Submit quote ${quote.reference} for approval`,
      });
      await expect(authorPage.getByText("Unsaved changes")).toHaveCount(0);
      await expect(dialog).toContainText(/Goes to .+They're notified now/);
      await dialog.getByRole("textbox", { name: "Note to the approver" }).fill("ZZ rush");
      await dialog.getByRole("button", { name: "Submit for approval" }).click();
      await expect(dialog).toHaveCount(0);
      await expect(bar).toContainText("Waiting for approval");
      await expect(bar).toContainText(/Waiting for .+ to approve it/);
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
      await expect(approverBar).toContainText(/Why it needs approval: .+ Minimum margin: /);
      const news = page.getByRole("list", { name: "Notifications" });
      await page.getByRole("button", { name: /^Notifications/ }).click();
      await expect(
        news.getByRole("button").filter({ hasText: `Approval of Quote ${quote.reference}` }),
      ).toContainText("submitted it for your approval");
      await page.keyboard.press("Escape");
      await expect(news).toHaveCount(0);
      // One price may go no lower than the approver says.
      await approverBar.getByText("Answer each price").click();
      await approverBar
        .getByRole("textbox", { name: /^Minimum price at/ })
        .first()
        .fill("0.01");
      await approverBar.getByRole("button", { name: "Approve", exact: true }).click();
      await expect(approverBar).toContainText("Approved by");
      await expect(approverBar.getByRole("list", { name: "Approval of each price" })).toContainText(
        "no lower than $0.01",
      );
      await expect(approverBar).not.toContainText("sends it back for approval");

      // The next one waiting is approved beside the list, without opening its page.
      const second = await newQuote(author.request, {
        quoteType: "partition",
        customerCode: customer.code,
      });
      await rpc(author.request, "submitQuote", { quoteNo: second.quoteNo, note: "ZZ second" });
      const third = await newQuote(author.request, {
        quoteType: "partition",
        customerCode: customer.code,
      });
      await rpc(author.request, "submitQuote", { quoteNo: third.quoteNo, note: "ZZ third" });
      // Only this customer's two, whatever else waits.
      await page.goto(`/quotes?tab=approval&q=${customer.code}`);
      const waiting = page.getByRole("row").filter({ hasText: second.reference });
      await waiting.getByRole("link").first().click();
      await expect(page).toHaveURL(new RegExp(`quote=${second.quoteNo}`));
      const drawer = page.getByRole("dialog", { name: `Quote ${second.reference}` });
      const drawerBar = drawer.getByRole("region", { name: "Approval" });
      await expect(drawerBar).toContainText("ZZ second");
      await expect(drawer.getByRole("link", { name: "Open full quote" })).toBeVisible();
      await drawerBar.getByRole("button", { name: "Approve" }).click();
      // Answering it opens the next one; the last one stays, and says who approved it.
      const next = page.getByRole("dialog", { name: `Quote ${third.reference}` });
      const nextBar = next.getByRole("region", { name: "Approval" });
      await expect(nextBar).toContainText("ZZ third");
      await expect(page).toHaveURL(new RegExp(`quote=${third.quoteNo}`));
      await nextBar.getByRole("button", { name: "Approve" }).click();
      await expect(nextBar).toContainText("Approved by");
      await page.keyboard.press("Escape");
      await expect(next).toBeHidden();
      await expect(waiting).toHaveCount(0);

      // One with no cost yet: the words in its margin box stop neither a save nor a submit.
      const uncosted = await newQuote(author.request, {
        quoteType: "custom",
        customerCode: customer.code,
      });
      const uncostedPage = await author.newPage();
      const uncostedBar = uncostedPage.getByRole("region", { name: "Approval" });
      await openQuote(uncostedPage, uncosted);
      await expect(marginOf(uncostedPage, "1,000")).toHaveValue("no cost");
      const title = uncostedPage.getByRole("textbox", { name: "Title: what is it?" });
      await title.fill("ZZ no cost yet");
      await uncostedPage.getByRole("button", { name: /^Save\b/ }).click();
      await expect(uncostedPage.getByRole("button", { name: "Saved", exact: true })).toBeDisabled();
      await title.fill("ZZ still no cost");
      await uncostedBar.getByRole("button", { name: "Submit for approval" }).click();
      const uncostedDialog = uncostedPage.getByRole("dialog", {
        name: `Submit quote ${uncosted.reference} for approval`,
      });
      await expect(uncostedPage.getByText("Unsaved changes")).toHaveCount(0);
      await uncostedDialog.getByRole("button", { name: "Submit for approval" }).click();
      await expect(uncostedBar).toContainText("Waiting for approval");
      await expect(marginOf(uncostedPage, "1,000")).toHaveValue("no cost");
      await uncostedPage.close();

      // An approver's own quote needs no approval, but can be submitted for it.
      const own = await newQuote(request, {
        quoteType: "partition",
        customerCode: customer.code,
      });
      await openQuote(page, own);
      await expect(sendButton(page)).toBeEnabled();
      await page.getByRole("button", { name: "More actions" }).click();
      await page.getByRole("menuitem", { name: "Submit for approval" }).click();
      const ownDialog = page.getByRole("dialog", {
        name: `Submit quote ${own.reference} for approval`,
      });
      await expect(ownDialog).toContainText("This quote needs no approval");
      await ownDialog.getByRole("button", { name: "Submit for approval" }).click();
      await expect(approverBar).toContainText("Waiting for approval");
      await expect(sendButton(page)).toBeDisabled();
      await page.goto("/quotes?tab=approval");
      await expect(page.getByRole("row").filter({ hasText: own.reference })).toBeVisible();

      await authorPage.reload();
      await expect(bar).toContainText("Approved by");
      await authorPage.getByRole("button", { name: /^Notifications/ }).click();
      await expect(
        authorPage
          .getByRole("list", { name: "Notifications" })
          .getByRole("button")
          .filter({ hasText: `Approval of Quote ${quote.reference}` }),
      ).toContainText("Approved, with a minimum price at");
      await authorPage.keyboard.press("Escape");
      await expect(authorPage.getByRole("textbox", { name: "Partition height" })).toHaveValue("20");
      await sendButton(authorPage).click();
      const send = authorPage.getByRole("dialog", { name: `Send quote ${quote.reference}` });
      await send.getByRole("textbox", { name: "Sent to" }).fill("zz.buyer@example.com");
      await send.getByRole("button", { name: "Mark sent" }).click();
      await expect(authorPage.getByText(`Quote ${quote.reference} sent`)).toBeVisible();

      // An approval can be taken back.
      await openQuote(page, quote);
      await approverBar.getByRole("button", { name: "Take back approval" }).click();
      const back = page.getByRole("dialog", { name: /^Take back approval/ });
      await back.getByRole("button", { name: "Take back approval" }).click();
      await expect(approverBar).toContainText("Waiting for approval");
    } finally {
      await author.close();
    }
  });
});
