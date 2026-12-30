import { expect, test } from "@playwright/test";
import { pageAs, STAFF_STATE } from "./auth.ts";
import { newCustomer, rpc, sendButton } from "./quotes-helpers.ts";

/**
 * Items and quotes an AI read from an old file wait for someone to check them: nothing
 * approves, sends or converts them before then (docs/departures.md, "AI-converted
 * items and quotes"). Made-up ZZ data only.
 */

test.use({ storageState: STAFF_STATE });

const SOURCE = "ZZ Quotes/ZZ1 RSC 12x10x8.xlsx";

test("an item converted by AI is approved only once someone has checked it", async ({
  page,
  request,
}) => {
  const { code } = await newCustomer(request);
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: `ZZ AI item ${code}`,
    aiConversion: {
      sourceFile: SOURCE,
      confidence: "low",
      notes: "Board grade guessed from the 32C column.",
    },
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo: spec.specNo,
    breaks: [{ quantity: 500, priceEach: 1.25 }],
  });

  // The catalogue marks it, and filters to the items waiting for a check.
  await page.goto("/specs?ai=true");
  await page.getByRole("textbox", { name: "Search" }).fill(code);
  const row = page.getByRole("row").filter({ hasText: spec.specNo });
  await expect(row).toContainText("AI, not checked");

  await page.goto(`/specs/${spec.specNo}`);
  const notice = page.getByRole("region", { name: "AI conversion" });
  await expect(notice).toContainText("Converted by AI, not checked yet");
  await expect(notice).toContainText(SOURCE);
  await expect(notice).toContainText("low confidence");
  await expect(notice).toContainText("Board grade guessed from the 32C column.");

  // Approval waits for the check.
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  const approve = page.getByRole("dialog");
  await expect(approve).toContainText("Checked after AI conversion.");
  await expect(approve.getByRole("button", { name: "Approve anyway" })).toBeDisabled();
  await approve.getByRole("button", { name: "Cancel" }).click();

  await notice.getByRole("button", { name: "Mark checked" }).click();
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toContainText(SOURCE);
  await confirm.getByRole("button", { name: "Mark checked" }).click();
  await expect(notice).toBeHidden();
  await expect(page.getByText(`Converted by AI from ${SOURCE}`)).toBeVisible();
  await page.getByRole("tab", { name: "History", exact: true }).click();
  await expect(page.getByRole("list", { name: "Item history" })).toContainText(
    "AI conversion checked",
  );

  await page.getByRole("button", { name: "Approve", exact: true }).click();
  const again = page.getByRole("dialog");
  await expect(again).not.toContainText("Checked after AI conversion");
  await again.getByRole("button", { name: "Approve anyway" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Approved");
});

test("a quote converted by AI goes nowhere until someone has checked it", async ({
  page,
  request,
}) => {
  const { code } = await newCustomer(request);
  const quote = await rpc<{ quoteNo: number; reference: string }>(request, "createQuote", {
    quoteType: "custom",
    customerCode: code,
    title: `ZZ AI quote ${code}`,
    aiConversion: { sourceFile: "ZZ Quotes/ZZ2 Pads.pdf", confidence: "medium" },
  });

  // Looked for among the items, it is found in the quotes; it is nobody's draft yet.
  await page.goto(`/specs?q=${code}`);
  await page.getByRole("link", { name: "Look for it in quotes" }).click();
  await expect(page).toHaveURL(/\/quotes\?/);
  await expect(page.getByRole("row").filter({ hasText: quote.reference })).toBeVisible();
  await page.goto(`/quotes?tab=draft&q=${code}`);
  await expect(page.getByText("No quotes match")).toBeVisible();

  // The list has a tab for the quotes waiting for a check.
  await page.goto("/quotes?tab=ai");
  const row = page.getByRole("row").filter({ hasText: quote.reference });
  await expect(row).toContainText("AI, not checked");

  await page.goto(`/quotes/${quote.quoteNo}`);
  const notice = page.getByRole("region", { name: "AI conversion" });
  await expect(notice).toContainText("Converted by AI, not checked yet");
  await expect(notice).toContainText("ZZ Quotes/ZZ2 Pads.pdf");
  await expect(sendButton(page)).toBeDisabled();
  await expect(page.getByRole("button", { name: "Convert to order" })).toBeDisabled();

  await notice.getByRole("button", { name: "Mark checked" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Mark checked" }).click();
  await expect(notice).toBeHidden();
  await expect(page.getByText("Converted by AI from ZZ Quotes/ZZ2 Pads.pdf")).toBeVisible();
});

test("an old quote keeps its original file beside it while it is checked", async ({
  page,
  request,
}) => {
  const { code } = await newCustomer(request);
  const quote = await rpc<{ quoteNo: number }>(request, "createQuote", {
    quoteType: "custom",
    customerCode: code,
    title: `ZZ old quote ${code}`,
    aiConversion: {
      sourceFile: `04 Quotes/Z/ZZ Quotes ${code} - 2026/Actualized/ZZ3 Box/ZZ3 Docket.pdf`,
      confidence: "medium",
    },
  });
  await page.goto(`/quotes/${quote.quoteNo}`);
  const notice = page.getByRole("region", { name: "AI conversion" });
  await expect(notice).toContainText("Its original quote isn't attached yet");
  await page.getByRole("tab", { name: "Documents", exact: true }).click();
  await page.getByLabel("Upload original quote").setInputFiles({
    name: "ZZ3 Docket.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.4\n% ZZ old docket\n"),
  });
  await expect(page.getByRole("list", { name: "Original quote" })).toContainText("ZZ3 Docket.pdf");
  await expect(notice.getByRole("link", { name: "Open original quote" })).toHaveAttribute(
    "href",
    /^\/files\/attachments\/\d+$/,
  );
});

test("an imported item opens its original quote, which the shop floor never sees", async ({
  page,
  request,
  browser,
}) => {
  const { code } = await newCustomer(request);
  const source = `04 Quotes/Z/ZZ Quotes ${code} - 2026/Actualized/ZZ1 Box/ZZ1 NEW Docket.pdf`;
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: `ZZ imported item ${code}`,
    aiConversion: { sourceFile: source, confidence: "medium" },
  });

  // None attached yet: the item is on the list to attach by hand.
  await page.goto("/specs?noquote=true");
  await page.getByRole("textbox", { name: "Search" }).fill(code);
  await expect(page.getByRole("row").filter({ hasText: spec.specNo })).toBeVisible({
    timeout: 30_000,
  });
  await page.goto(`/specs/${spec.specNo}`);
  const notice = page.getByRole("region", { name: "AI conversion" });
  await expect(notice).toContainText("Its original quote isn't attached yet");

  // Attached by hand under Original quote, it opens from the notice in one click.
  await page.getByRole("tab", { name: "Documents", exact: true }).click();
  const original = page.locator("section").filter({
    has: page.getByRole("heading", { name: "Original quote", exact: true }),
  });
  await original.getByLabel("Upload original quote").setInputFiles({
    name: "ZZ1 NEW Docket.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.4\n% ZZ old docket\n"),
  });
  await expect(original.getByRole("list", { name: "Original quote" })).toContainText(
    "ZZ1 NEW Docket.pdf",
  );
  const files = page.locator("section").filter({
    has: page.getByRole("heading", { name: "Files", exact: true }),
  });
  await expect(files).toContainText("No files yet");
  const open = notice.getByRole("link", { name: "Open original quote" });
  await expect(open).toHaveAttribute("href", /^\/files\/attachments\/\d+$/);
  const href = (await open.getAttribute("href")) ?? "";
  const opened = await request.get(href);
  expect(opened.status()).toBe(200);
  expect((await opened.body()).toString()).toContain("ZZ old docket");

  await page.goto("/specs?noquote=true");
  await page.getByRole("textbox", { name: "Search" }).fill(code);
  await expect(page.getByText("No items match")).toBeVisible({ timeout: 30_000 });

  // The shop floor sees the item's other files, but not this one, and can't open it.
  const floor = await pageAs(browser, ["shopfloor"]);
  try {
    await floor.goto(`/specs/${spec.specNo}`);
    await expect(floor.getByRole("region", { name: "AI conversion" })).toBeVisible({
      timeout: 30_000,
    });
    await expect(floor.getByRole("link", { name: "Open original quote" })).toHaveCount(0);
    await floor.getByRole("tab", { name: "Documents", exact: true }).click();
    await expect(floor.getByRole("heading", { name: "Original quote", exact: true })).toHaveCount(
      0,
    );
    // The AI notice still names the source path, as it always has; no file row lists it.
    await expect(floor.getByRole("listitem").filter({ hasText: "ZZ1 NEW Docket.pdf" })).toHaveCount(
      0,
    );
    const floorFiles = floor.locator("section").filter({
      has: floor.getByRole("heading", { name: "Files", exact: true }),
    });
    await expect(floorFiles).toContainText("No files.");
    const refused = await floor.request.get(href);
    expect(refused.status()).toBe(404);
  } finally {
    await floor.close();
  }
});
