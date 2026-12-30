import { type APIRequestContext, expect, type Locator, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessToday } from "./dates.ts";
import { downloadPdf } from "./pdf-text.ts";
import { stubPrint } from "./print-helpers.ts";
import {
  acquireQuotingSettingsLock,
  newTaxCode,
  priceOf,
  priceRow,
  rpc,
  sendButton,
  testCode,
} from "./quotes-helpers.ts";

/**
 * One brand-new job from quote to issued invoice, on screen only (docs/quote-to-invoice-gaps.md,
 * "No test of the whole chain"). What a company sets up once comes in through the RPCs: the
 * machines, the quoting rates' machines, a board grade a mill sells with its price book, a tax
 * code and an operator. Everything staff do for the job itself is clicks and typing. ZZ data only.
 */
test.use({ storageState: STAFF_STATE });

/** The once-only setup: machines, board on file, a tax code and an operator. */
async function companySetup(request: APIRequestContext) {
  const tag = testCode(6).slice(-4);
  // A printer and a gluer for the slotted box's two steps.
  const printer = `ZP${tag}`;
  const gluer = `ZG${tag}`;
  await rpc(request, "createMachine", { code: printer, description: `ZZ jumbo printer ${tag}` });
  await rpc(request, "createMachine", { code: gluer, description: `ZZ gluer ${tag}` });

  // A board grade only this test quotes, a mill that sells it and the mill's price book.
  const grade = `ECT${100000 + Math.floor(Math.random() * 899999)}`;
  const millCode = testCode(10);
  const millName = `ZZ Mill ${millCode}`;
  await rpc(request, "createSupplier", { code: millCode, name: millName });
  const material = await rpc<{ id: number }>(request, "createMaterial", {
    grade: `${grade} C`,
    description: "ZZ chain board",
  });
  await rpc(request, "upsertSupplierMaterial", {
    materialId: material.id,
    supplierCode: millCode,
    bands: [{ fromFt2: 0, toFt2: 999999, pricePerMsf: 120 }],
  });
  const bookCode = testCode(10);
  const bookName = `ZZ Chain ${bookCode}`;
  await rpc(request, "upsertPriceBook", {
    code: bookCode,
    name: bookName,
    supplierCode: millCode,
    currency: "CAD",
    effectiveDate: businessToday(),
    active: true,
    body: {
      tiers: [{ key: "t1", label: "Any", minMsf: 0 }],
      grades: [
        {
          id: "g1",
          key: grade,
          label: `ZZ ${grade}`,
          wall: "SW",
          flutes: ["C", "B"],
          liner: "kraft",
          mediums: 1,
          prices: [150],
        },
      ],
      adders: [],
      surcharges: [],
      sizeAdders: [],
      setup: [],
    },
  });

  // GST-like 5%, so the invoice's tax is easy to check.
  const tax = await newTaxCode(request, 5);
  const operatorCode = `ZZOP${tag}`;
  const operatorName = `ZZ Operator ${tag}`;
  await rpc(request, "upsertReferenceCode", {
    kind: "operator",
    code: operatorCode,
    description: operatorName,
  });
  return {
    printer,
    gluer,
    grade,
    mill: { code: millCode, name: millName },
    book: { code: bookCode, option: `${bookName} (CAD)` },
    tax,
    operatorName,
  };
}

interface BoxesRates {
  readonly machines?: ReadonlyArray<Record<string, unknown> & { readonly key: string }>;
}

/**
 * Puts the printer and gluer on the slotted box rates' gluing and printing rows (Setup >
 * Quoting rates) and returns how to put the rows back. The rates are shared by every test, so
 * the caller holds the quoting settings lock for as long as they are changed.
 */
async function routeRates(request: APIRequestContext, printer: string, gluer: string) {
  const setup = await rpc<{ rates: Record<string, unknown> }>(request, "getQuotingSetup", null);
  const before = (setup.rates.boxes ?? {}) as BoxesRates;
  const rows = (before.machines ?? []).filter((m) => m.key !== "gluing" && m.key !== "jumboprint");
  const saved = (key: string) => before.machines?.find((m) => m.key === key) ?? { key };
  await rpc(request, "setQuotingRates", {
    ratesKey: "boxes",
    value: {
      ...before,
      machines: [
        ...rows,
        { ...saved("gluing"), machineCode: gluer },
        { ...saved("jumboprint"), machineCode: printer },
      ],
    },
  });
  return () => rpc(request, "setQuotingRates", { ratesKey: "boxes", value: before });
}

/** Picks `option` in the shadcn select labelled `label` within `scope`. */
async function choose(page: Page, scope: Locator, label: string, option: string | RegExp) {
  await scope.getByRole("combobox", { name: label }).click();
  await page
    .getByRole(
      "option",
      typeof option === "string" ? { name: option, exact: true } : { name: option },
    )
    .click();
}

/** The value next to a label in a spec page's facts list. */
const fact = (page: Page, label: string) =>
  page.locator("dt", { hasText: new RegExp(`^${label}$`) }).locator("xpath=..");

test("takes a new job from quote to issued invoice on screen", async ({ page, request }) => {
  test.setTimeout(600_000);
  await stubPrint(page);
  const setup = await companySetup(request);
  const code = testCode();
  const customerName = `ZZ Chain Co ${code}`;
  const po = `ZZ-PO-${code}`;

  // 1. A new customer, with its tax code and a delivery address.
  await test.step("new customer", async () => {
    await page.goto("/customers");
    await expect(page.getByRole("table").or(page.getByText("No customers yet"))).toBeVisible({
      timeout: 30_000,
    });
    await page.getByRole("button", { name: "New customer" }).click();
    const dialog = page.getByRole("dialog", { name: "New customer" });
    await dialog.getByLabel("Code", { exact: true }).fill(code);
    await dialog.getByLabel("Name", { exact: true }).fill(customerName);
    await choose(page, dialog, "Tax code", setup.tax.label);
    await dialog.getByRole("button", { name: "Add customer" }).click();
    await expect(page).toHaveURL(new RegExp(`/customers/${code}$`));
    await page.getByRole("tab", { name: "Details" }).click();
    await expect(page.getByRole("tabpanel", { name: "Details" })).toContainText(setup.tax.code);

    // The billing address the invoice is sent to.
    await page.getByRole("button", { name: "Edit" }).click();
    const sheet = page.getByRole("dialog", { name: new RegExp(`Edit ${customerName}`) });
    await sheet.getByLabel("Street address", { exact: true }).fill("1 ZZ Billing Way");
    await sheet.getByLabel("City", { exact: true }).fill("Zedton");
    await sheet.getByLabel("Province / state", { exact: true }).fill("BC");
    await sheet.getByLabel("Postcode", { exact: true }).fill("V0Z 0Z0");
    await sheet.getByRole("button", { name: "Save" }).click();
    await expect(sheet).toBeHidden();

    await page.getByRole("tab", { name: /Delivery addresses/ }).click();
    const panel = page.getByRole("tabpanel");
    await panel.getByRole("button", { name: "Add address" }).click();
    const address = page.getByRole("dialog", { name: "New delivery address" });
    await address.getByLabel("Name", { exact: true }).fill("ZZ Chain Dock");
    await address.getByLabel("Address", { exact: true }).fill("2 ZZ Dock Road");
    await address.getByLabel("City").fill("Zedton");
    await address.getByLabel("Province").fill("BC");
    await address.getByLabel("Default address").check();
    await address.getByRole("button", { name: "Add address" }).click();
    await expect(address).toBeHidden();
    await expect(panel.getByRole("region", { name: "Address 1" })).toContainText("ZZ Chain Dock");
  });

  // 2. A slotted box quote, priced on the mill's board, sent and won.
  let reference = "";
  await test.step("quote", async () => {
    await page.goto("/quotes/new");
    await page.getByRole("combobox", { name: "Customer" }).click();
    await page.getByPlaceholder("Search customer name or code…").fill(code);
    await page.getByRole("option", { name: new RegExp(code) }).click();
    await page.getByRole("button", { name: /^Slotted boxes/ }).click();
    await expect(page).toHaveURL(/\/quotes\/\d+$/);
    const heading = page.getByRole("heading", { level: 1, name: /^Quote [A-Z]{2,5}\d{4,}$/ });
    await expect(heading).toBeVisible();
    reference = ((await heading.textContent()) ?? "").replace(/^Quote/, "").trim();

    await page.getByRole("textbox", { name: "Title: what is it?" }).fill("ZZ chain carton");
    await page.getByRole("textbox", { name: "Length" }).fill("16");
    await page.getByRole("textbox", { name: "Width" }).fill("12");
    await page.getByRole("textbox", { name: "Depth" }).fill("10");
    await page
      .getByRole("combobox", { name: "Supplier" })
      .selectOption({ label: setup.book.option });
    await page
      .getByRole("group", { name: "Flute" })
      .getByRole("button", { name: "C", exact: true })
      .click();
    await page.getByLabel("Grade", { exact: true }).selectOption({ value: setup.grade });
    await expect(page.getByRole("status").filter({ hasText: "$150.00/MSF" })).toBeVisible();
    // The 1,000 column at a price the rep settles on.
    const price = priceOf(page, "1,000");
    await price.fill("2.5");
    await expect(priceRow(page, "1,000")).toContainText("$2,500.00");
    // A new quote charges the standard pallet; this customer's pallets are not charged.
    const pallet = page.getByRole("combobox", { name: "Price per pallet" });
    await expect(pallet.locator("option:checked")).toContainText("40 × 48");
    await pallet.selectOption({ label: "No pallet charge" });
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText(`Quote ${reference} saved`)).toBeVisible();

    // An approver's own quote needs no approval (quotes-workflow.spec.ts covers one that does).
    await sendButton(page).click();
    const send = page.getByRole("dialog", { name: `Send quote ${reference}` });
    await send.getByRole("textbox", { name: "Sent to" }).fill("zz.buyer@example.com");
    await send.getByRole("button", { name: "Mark sent" }).click();
    await expect(page.getByText(`Quote ${reference} sent`)).toBeVisible();
  });

  // 3. Won: converted with its order. The spec carries the board and the route.
  let specNo = "";
  let orderNo = 0;
  let woNo = 0;
  await test.step("convert to item and order", async () => {
    // The route's machines come from the shared quoting rates: hold them while converting.
    const release = await acquireQuotingSettingsLock(test.info().project.use.baseURL);
    let restore: (() => Promise<unknown>) | undefined;
    try {
      restore = await routeRates(request, setup.printer, setup.gluer);
      await page.reload();
      await page.getByRole("button", { name: "Convert to order" }).click();
      const dialog = page.getByRole("dialog", { name: `Convert quote ${reference} to an order` });
      await dialog.getByRole("button", { name: "Change", exact: true }).click();
      await expect(dialog.getByRole("combobox", { name: "Board" })).toContainText(
        `${setup.grade} C`,
      );
      await expect(dialog.getByRole("alert")).toHaveCount(0);
      await expect(dialog.getByRole("combobox", { name: "Delivery address" })).toContainText(
        "ZZ Chain Dock",
      );
      await expect(
        dialog.getByRole("checkbox", { name: "Also raise a sales order" }),
      ).toBeChecked();
      await dialog.getByRole("textbox", { name: "Pallet quantity" }).fill("250");
      await dialog.getByRole("button", { name: /^1,000 @/ }).click();
      await dialog.getByRole("textbox", { name: "Customer PO / reference" }).fill(po);
      await dialog.getByRole("button", { name: "Create order" }).click();
      await expect(dialog).toHaveCount(0);
    } finally {
      await restore?.();
      release();
    }

    const banner = page.getByText(/^Converted to item [A-Z]{2,5}\d+ with order \d+\.$/);
    await expect(banner).toBeVisible();
    const match = /item ([A-Z]{2,5}\d+) with order (\d+)/.exec((await banner.textContent()) ?? "");
    specNo = match?.[1] ?? "";
    orderNo = Number(match?.[2]);
    await expect(
      page
        .getByRole("heading", { level: 1, name: `Quote ${reference}` })
        .locator("..")
        .locator(".."),
    ).toContainText("Won");

    await banner.getByRole("link", { name: specNo }).click();
    await expect(page).toHaveURL(new RegExp(`/specs/${specNo}$`));
    await expect(fact(page, "Board")).toContainText(setup.grade);
    await expect(fact(page, "Pallet")).toContainText("250");
    await expect(page.getByText(setup.printer).first()).toBeVisible();
    await expect(page.getByText(setup.gluer).first()).toBeVisible();
    // Raised with its order, the spec is live: nothing waits on approval.
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Live");

    await page.goto(`/orders/${orderNo}`);
    await expect(
      page.getByRole("heading", { level: 1, name: new RegExp(String(orderNo)) }),
    ).toBeVisible();
    // It leads back to its quote (whose number its item also has), and the order line to its job.
    await expect(
      page.locator("dl").getByRole("link", { name: reference, exact: true }),
    ).toBeVisible();
    const jobLink = page.locator('td[data-col="worksOrderNo"]').getByRole("link");
    await expect(jobLink).toBeVisible();
    woNo = Number(((await jobLink.textContent()) ?? "").trim());
    expect(woNo).toBeGreaterThan(0);
  });

  // 4. Board to order: the buyer raises the board PO, sends it, and the board comes in.
  await test.step("board", async () => {
    // Wide enough for the grade, which a laptop may leave out to fit.
    const laptop = page.viewportSize();
    await page.setViewportSize({ width: 2200, height: 1000 });
    await page.goto("/board-to-order");
    const card = page.getByTestId(`proposal-${woNo}`);
    await expect(card).toBeVisible({ timeout: 30_000 });
    await expect(card).toContainText(setup.grade);
    if (laptop) await page.setViewportSize(laptop);
    await card.getByRole("checkbox", { name: `Order board for job ${woNo}` }).check();
    await page.getByRole("button", { name: "Raise board PO" }).click();
    const raised = page.getByRole("status").filter({ hasText: "Raised:" });
    await expect(raised).toBeVisible({ timeout: 30_000 });
    await raised.getByRole("link", { name: /^PO \d+$/ }).click();
    await expect(page).toHaveURL(/\/purchasing\/\d+$/);
    const poNo = Number(new URL(page.url()).pathname.split("/").pop());
    await page.getByRole("tab", { name: "Notes, 1" }).click({ timeout: 30_000 });
    await expect(page.getByText(`Board for job ${woNo}.`)).toBeVisible();
    await page.getByRole("tab", { name: "Details" }).click();

    await page.getByRole("link", { name: "Print", exact: true }).click();
    // The PO is a PDF: Print prints the PDF's frame, not the page (pdf-frame.tsx).
    const { text: poText } = await downloadPdf(page);
    // A board PO prints with its load-tag suffix: "Please quote PO 70048-Z1000T on …".
    expect(poText).toContain(`Please quote PO ${poNo}`);
    expect(poText).toContain(setup.mill.name);
    await expect(page.getByRole("button", { name: "Print", exact: true })).toBeEnabled();
    await page.getByRole("button", { name: "Mark as sent" }).click();
    const sent = page.getByRole("dialog", { name: `Mark PO ${poNo} as sent` });
    await sent.getByLabel("To").fill("orders@zz.example");
    await sent.getByRole("button", { name: "Mark as sent" }).click();
    await expect(sent).toBeHidden();

    await page.goto(`/purchasing/${poNo}`);
    await page.getByRole("button", { name: "Receive goods" }).click({ timeout: 30_000 });
    const receive = page.getByRole("dialog", { name: "Receive goods" });
    await receive.getByRole("button", { name: "Receive all" }).click();
    await receive.getByLabel("Supplier advice note").fill(`ZZ-ADV-${code}`);
    await receive.getByRole("button", { name: "Book receipt" }).click();
    await expect(receive).toBeHidden();
    await expect(page.getByText(/Goods received · GRN \d+/)).toBeVisible();
  });

  // 5. Production: planned as it was made, board issued, each step booked, the boxes booked
  // to stock.
  await test.step("production", async () => {
    await page.goto(`/production/${woNo}`);
    await expect(page.getByRole("heading", { name: `Job ${woNo}` })).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByText("Loading…", { exact: true })).toBeHidden({ timeout: 30_000 });
    // Each step of the route went on its suggested day when the job was made.
    await expect(
      page.getByRole("button", { name: /^Planned date for step \d+ \(\w+\): \d\d\/\d\d\/\d\d$/ }),
    ).toHaveCount(2);
    await expect(page.getByRole("button", { name: "Plan on suggested days" })).toHaveCount(0);

    // The board that came in for the job is offered first.
    await page.getByRole("button", { name: "Issue material" }).first().click();
    const issue = page.getByRole("dialog", { name: "Issue material" });
    await expect(issue.getByText("Held for this job").first()).toBeVisible();
    await issue.getByRole("button", { name: "Issue", exact: true }).click();
    await expect(issue).toBeHidden();

    // Each step of the route, printer then gluer, books the whole run.
    for (const machine of [setup.printer, setup.gluer]) {
      await page.getByRole("button", { name: "Book production" }).first().click();
      const book = page.getByRole("dialog", { name: "Book production" });
      await choose(page, book, "Operation", new RegExp(`· ${machine} `));
      await choose(page, book, "Operator", setup.operatorName);
      await book.getByRole("spinbutton", { name: "Good" }).fill("1000");
      if (machine === setup.gluer) {
        // The last booking finishes the job and asks for its stock in the same dialog; 0
        // leaves it for later.
        const toStock = book.getByRole("spinbutton", { name: "Quantity to stock" });
        await expect(toStock).toHaveValue("1000");
        await toStock.fill("0");
      }
      await book.getByRole("button", { name: "Book", exact: true }).click();
      await expect(book).toBeHidden();
    }
    const stock = page.getByRole("dialog", { name: "Book to stock" });

    // Not booked yet: the job waits on the list of jobs to book to stock.
    await page.goto(`/production?list=to-stock&q=${code}`);
    const row = page.getByRole("row").filter({ hasText: String(woNo) });
    await expect(row.locator('td[data-col="toBook"]')).toHaveText("1,000");
    await row.click();
    const waiting = page.getByRole("status").filter({ hasText: "made and not booked to stock" });
    await waiting.getByRole("button", { name: "Book to stock" }).click();
    await expect(stock.getByRole("spinbutton", { name: "Quantity" })).toHaveValue("1000");
    // Four pallets of 250, as one line of the pallet breakdown.
    await expect(stock.getByRole("spinbutton", { name: "No. pallets, line 1" })).toHaveValue("4");
    await expect(stock.getByRole("spinbutton", { name: "Qty per pallet, line 1" })).toHaveValue(
      "250",
    );
    // A new item's last booking asks for the last-off check; a reason stands in for it here.
    await stock.getByRole("textbox", { name: "Reason" }).fill("ZZ checked by the supervisor");
    await stock.getByRole("button", { name: "Book to stock" }).click();
    await expect(stock).toBeHidden();
    await expect(waiting).toBeHidden();
  });

  // 6. Despatch: the whole order ships from the ready-to-ship list, with its despatch note.
  let despatchNo = 0;
  await test.step("despatch", async () => {
    await page.goto("/despatch");
    await expect(page.getByPlaceholder("Search lines…")).toBeVisible({ timeout: 30_000 });
    await page.getByPlaceholder("Search lines…").fill(code);
    const box = page.getByRole("checkbox", { name: new RegExp(`Select line ${orderNo}`) });
    await expect(box).toBeVisible({ timeout: 30_000 });
    await box.check();
    await page.getByRole("button", { name: "Create shipment…" }).click();
    const dialog = page.getByRole("dialog", { name: "Create BOL" });
    await expect(dialog.getByRole("spinbutton", { name: /Quantity to ship/ })).toHaveValue("1000");
    await dialog.getByRole("textbox", { name: "Carrier", exact: true }).fill("ZZ Haulage");
    await dialog.getByRole("button", { name: "Ship and invoice" }).click();
    await expect(dialog).toBeHidden();
    const created = page.getByText(/^BOL \d+ created$/);
    await expect(created).toBeVisible();
    despatchNo = Number(/\d+/.exec((await created.textContent()) ?? "")?.[0]);

    await page.goto(`/despatches/${despatchNo}`);
    await page.getByRole("link", { name: "Print BOL" }).click();
    const note = (await downloadPdf(page)).text;
    expect(note).toContain("ZZ Chain Dock");
    expect(note).toContain(po);
    expect(note).toContain("1,000");

    await page.goto(`/orders/${orderNo}`);
    await expect(
      page.getByRole("heading", { level: 1, name: new RegExp(String(orderNo)) }),
    ).toContainText("Complete");
    await page.goto(`/production/${woNo}`);
    await expect(page.getByRole("heading", { level: 1, name: `Job ${woNo}` })).toContainText(
      "Complete",
      { timeout: 30_000 },
    );
  });

  // 7. Invoices: the despatch's invoice waits to be issued; its customer, PO, tax and totals.
  await test.step("invoice", async () => {
    await page.goto("/invoices");
    await expect(page.getByRole("table")).toBeVisible({ timeout: 30_000 });
    await page.getByLabel("Search").fill(code);
    const row = page.getByRole("row").filter({ hasText: code });
    await expect(row).toHaveCount(1);
    await expect(row).toContainText("To issue");
    await expect(row).toContainText("$2,625.00");
    await row.click();
    const sheet = page.getByRole("dialog");
    await expect(sheet).toContainText(customerName);
    await expect(sheet).toContainText(po);
    await expect(sheet).toContainText("1 ZZ Billing Way");
    await expect(sheet).toContainText("Zedton BC");
    await expect(sheet).toContainText(setup.tax.code);
    // 1,000 at $2.50, plus 5% tax.
    await expect(sheet).toContainText("$2,500.00");
    await expect(sheet).toContainText("$125.00");
    await expect(sheet).toContainText("$2,625.00");
    await page.keyboard.press("Escape");

    await row.getByRole("checkbox", { name: /^Select invoice \d+$/ }).check();
    const bar = page.getByRole("toolbar", { name: "Selected invoices" });
    await bar.getByRole("button", { name: /Issue/ }).click();
    const confirm = page.getByRole("dialog");
    await confirm.getByRole("button", { name: "Issue" }).click();
    await expect(confirm).toBeHidden({ timeout: 15_000 });
    await expect(row).toContainText("Issued");
  });
});
