import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { expect, type Locator, type Page } from "@playwright/test";
import { businessToday } from "./dates.ts";
import { test as base, type Rpc } from "./fixtures.ts";
import { downloadPdf } from "./pdf-text.ts";
import { closeWith, customerNamed } from "./records.ts";
import { openDialog, press } from "./screen.ts";
import { testCode as newCode } from "./test-codes.ts";

/** Helpers for the quoting browser tests (quotes*.spec.ts). Made-up ZZ data only. */

/** A made-up code (tests only use codes starting with ZZ), `ZZ` + `length - 2` characters. */
export const testCode = (length = 8) => newCode("", length);

export type Customer = { readonly code: string; readonly name: string };

/** A made-up customer called `label` and its code; returns its code and name. */
export async function newCustomer(
  rpc: Rpc,
  label = "ZZ Quotes",
  more: Parameters<typeof customerNamed>[2] = {},
) {
  const code = await customerNamed(rpc, label, more);
  return { code, name: `${label} ${code}` };
}

type Inputs = Readonly<Record<string, unknown>>;
type Book = Parameters<Rpc["upsertPriceBook"]>[0];
type Grade = { readonly key: string; readonly prices: ReadonlyArray<number> } & Inputs;

/** A grade no real board has: "ECT" and six random digits. */
export const randomGrade = () => `ECT${100000 + Math.floor(Math.random() * 899999)}`;

/** The board of a quote's costing: single-wall kraft of `grade` in C flute, from `supplier`'s price book. */
export const boardOf = (grade: string, supplier = "auto") => ({
  wall: "SW",
  flute: "C",
  grade,
  liner: "kraft",
  upgrades: {},
  supplier,
});

/** The quantities a quote prices. */
export const quantities = (...values: ReadonlyArray<number>) => ({ mode: "qty", values });

/**
 * A made-up supplier's price book, called `name` and its code. Each grade is single-wall kraft in C
 * flute and each order pays the same price, unless it says otherwise; `body` is the rest of the book
 * (adders, set-up charges). Returns its code, its name and the option the board picker shows for it.
 */
export async function priceBook(
  rpc: Rpc,
  {
    name: label = "ZZ Quotes",
    supplierCode,
    currency = "CAD",
    effectiveDate = businessToday(),
    tiers = [{ key: "t1", label: "Any", minMsf: 0 }],
    grades,
    ...body
  }: {
    name?: string;
    supplierCode?: string;
    currency?: string;
    effectiveDate?: string;
    tiers?: NonNullable<NonNullable<Book["body"]>["tiers"]>;
    grades: ReadonlyArray<Grade>;
  } & Inputs,
) {
  const code = testCode(10);
  // As short as a real list's: a long one takes a second line beside the board.
  const name = `${label} ${code.slice(-4)}`;
  await rpc.upsertPriceBook({
    code,
    name,
    supplierCode,
    currency,
    effectiveDate,
    active: true,
    body: {
      tiers,
      grades: grades.map((grade, i) => ({
        id: `g${i + 1}`,
        label: `ZZ ${grade.key}`,
        wall: "SW",
        flutes: ["C"],
        liner: "kraft",
        mediums: 1,
        ...grade,
      })),
      adders: [],
      surcharges: [],
      sizeAdders: [],
      setup: [],
      ...body,
    },
  });
  return { code, name, option: `${name} (${currency})` };
}

/** A price book for single-wall C and B flute 32 ECT kraft: $200/MSF under 10 MSF, $150/MSF from 10 MSF. */
export const newPriceBook = (rpc: Rpc) =>
  priceBook(rpc, {
    tiers: [
      { key: "t1", label: "0-10 MSF", minMsf: 0 },
      { key: "t2", label: "10+ MSF", minMsf: 10 },
    ],
    grades: [{ key: "ECT32", label: "ZZ 32", flutes: ["C", "B"], prices: [200, 150] }],
  });

/** What a mill sells a board grade for: `pricePerMsf`, whatever the size of the sheet. */
export const sellsAt = (rpc: Rpc, supplierCode: string, materialId: number, pricePerMsf = 120) =>
  rpc.upsertSupplierMaterial({
    materialId,
    supplierCode,
    bands: [{ fromFt2: 0, toFt2: 99999, pricePerMsf }],
  });

/**
 * A board grade only this test quotes (C flute), a mill that sells it, and a price book for it from
 * that mill, or from the supplier `pricedBy`. The mill's name ends in `nameEnd`. Returns the grade,
 * the mill's and the book's code, the `option` the board picker shows for the book, and `board`: a
 * quote's board, of that grade from that book.
 */
export async function boardOnFile(rpc: Rpc, pricedBy?: string, nameEnd = "") {
  const grade = randomGrade();
  const mill = testCode(10);
  await rpc.createSupplier({ code: mill, name: `ZZ Mill ${mill}${nameEnd}` });
  const material = await rpc.createMaterial({ grade: `${grade} C`, description: "ZZ e2e board" });
  const price = await sellsAt(rpc, mill, material.id);
  const { code: book, option } = await priceBook(rpc, {
    name: "ZZ Convert",
    supplierCode: pricedBy ?? mill,
    grades: [{ key: grade, flutes: ["C", "B"], prices: [150] }],
  });
  return {
    grade,
    book,
    option,
    mill,
    board: boardOf(grade, book),
    materialId: material.id,
    supplierMaterialId: price.id,
  };
}

export type BoardOnFile = Awaited<ReturnType<typeof boardOnFile>>;

export interface QuoteRef {
  readonly quoteNo: number;
  /** The quote number as shown: the customer's letters + the sequence (CPP0001). */
  readonly reference: string;
}

/** A quote made through the RPC, with these `inputs` on top of what a new quote of its type starts with. */
export async function newQuote(
  rpc: Rpc,
  {
    inputs,
    ...quote
  }: {
    quoteType: string;
    customerCode?: string;
    title?: string;
    yourRef?: string;
    inputs?: Inputs | undefined;
  },
) {
  const made = await rpc.createQuote(quote);
  if (inputs) await saveInputs(rpc, made, inputs);
  return made;
}

/** Changes these of a quote's costing inputs and leaves the rest; returns the quote, priced again. */
export async function saveInputs(rpc: Rpc, { quoteNo }: { quoteNo: number }, inputs: Inputs) {
  const stored = await rpc.getQuote({ quoteNo });
  return rpc.saveQuote({ quoteNo, inputs: { ...stored.inputs, ...inputs } });
}

/** A quote for a customer of its own. */
export async function customerQuote(
  rpc: Rpc,
  quoteType: string,
  {
    customer: given,
    ...more
  }: { customer?: Customer | undefined; title?: string; yourRef?: string; inputs?: Inputs } = {},
) {
  const customer = given ?? (await newCustomer(rpc));
  const quote = await newQuote(rpc, { quoteType, customerCode: customer.code, ...more });
  return { customer, quote };
}

/** Opens a quote's editor and waits for it to load. */
export async function openQuote(page: Page, quote: QuoteRef) {
  await page.goto(`/quotes/${quote.quoteNo}`);
  await expect(
    page.getByRole("heading", { level: 1, name: `Quote ${quote.reference}` }),
  ).toBeVisible();
}

/** The number of the quote the editor shows (its key in the URL). */
export const quoteNoOf = (page: Page) => Number(new URL(page.url()).pathname.split("/").pop());

/** The quote number the editor's heading shows, once it shows one (CPP0001, XXX0002). */
export async function referenceOf(page: Page) {
  const heading = page.getByRole("heading", { level: 1, name: /^Quote [A-Z]{2,5}\d{4,}(\.\d+)?$/ });
  await expect(heading).toBeVisible();
  return ((await heading.textContent()) ?? "").replace(/^Quote/, "").trim();
}

/** Deactivates a test price book so it leaves the quote editor's board picker. */
export async function retirePriceBook(rpc: Rpc, code: string) {
  const books = await rpc.listPriceBooks({ includeInactive: true });
  const book = books.find((b) => b.code === code);
  if (!book || book.active === false) return;
  await rpc.upsertPriceBook({
    code,
    name: book.name,
    currency: book.currency,
    effectiveDate: book.effectiveDate,
    body: book.body,
    active: false,
    reason: "ZZ test done",
  });
}

type QuotingSetup = Awaited<ReturnType<Rpc["getQuotingSetup"]>>;

/** What of `before` is not so `now`, each with what it was. */
const changed = (before: object, now: object) => {
  const was = new Map(Object.entries(before));
  return Object.entries(now)
    .filter(([key, value]) => !isDeepStrictEqual(value, was.get(key)))
    .map(([key]) => [key, was.get(key)] as const);
};

type Increase = Partial<Parameters<Rpc["savePriceIncrease"]>[0]>;

/** The tests' own `test`, which can also ask for what has to be put back when the test ends. */
export const test = base.extend<{
  /** A price book of the test's own (see `priceBook`), out of the board picker again when it ends. */
  newBook: (book: Parameters<typeof priceBook>[1]) => ReturnType<typeof priceBook>;
  /** Takes a price book made on screen, or by another helper, out of the picker when the test ends. */
  retireLater: (code: string) => void;
  /** Takes a part out of use when the test ends. */
  retirePartLater: (partId: number) => void;
  /** Raises a customer's prices by `pct` from today, until the test ends. */
  raisePrices: (
    customerCode: string,
    pct: number,
    more?: Increase,
  ) => ReturnType<Rpc["savePriceIncrease"]>;
  /** Undoes a price increase made on screen when the test ends. */
  undoLater: (increaseId: number) => void;
  /**
   * The quoting settings and rate tables as they are when the test starts. No other test that asks
   * for them runs meanwhile, and what this one changes is put back when it ends.
   */
  quotingSetup: QuotingSetup;
}>({
  retireLater: async ({ rpc }, use) => {
    const codes: Array<string> = [];
    await use((code) => codes.push(code));
    for (const code of codes) await retirePriceBook(rpc, code);
  },
  newBook: async ({ rpc, retireLater }, use) =>
    use(async (book) => {
      const made = await priceBook(rpc, book);
      retireLater(made.code);
      return made;
    }),
  retirePartLater: async ({ rpc }, use) => {
    const ids: Array<number> = [];
    await use((id) => ids.push(id));
    for (const id of ids) await rpc.updatePart({ id, active: false });
  },
  undoLater: async ({ rpc }, use) => {
    const ids: Array<number> = [];
    await use((id) => ids.push(id));
    for (const id of ids) await rpc.undoPriceIncrease({ id }).catch(() => undefined);
  },
  raisePrices: async ({ rpc, undoLater }, use) =>
    use(async (customerCode, pct, more = {}) => {
      const increase = await rpc.savePriceIncrease({
        kind: "customer",
        name: `ZZ increase ${customerCode}`,
        effectiveDate: businessToday(),
        defaultPct: pct,
        customers: [{ customerCode, pct, reason: "" }],
        ...more,
      });
      undoLater(increase.id);
      await rpc.applyPriceIncrease({ id: increase.id });
      return increase;
    }),
  quotingSetup: [
    async ({ rpc, baseURL }, use) => {
      const release = await acquireQuotingSettingsLock(baseURL);
      try {
        const before = await rpc.getQuotingSetup();
        await use(before);
        const now = await rpc.getQuotingSetup();
        const settings = changed(before.settings, now.settings);
        if (settings.length) {
          await rpc.updateQuotingSettings({ settings: Object.fromEntries(settings) });
        }
        for (const [ratesKey, value] of changed(before.rates, now.rates)) {
          await rpc.setQuotingRates({ ratesKey, value: value ?? {} });
        }
      } finally {
        release();
      }
    },
    { timeout: 120_000 },
  ],
});

const isProcessAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code !== "ESRCH";
  }
};

/**
 * Serializes tests that mutate shared quoting settings or rate tables across parallel
 * Playwright worker processes hitting the same BASE_URL. Cleans up stale locks from crashed
 * workers and always releases on process exit.
 */
export async function acquireQuotingSettingsLock(
  scope = process.env.BASE_URL ?? "default",
  timeoutMs = 90_000,
): Promise<() => void> {
  const hash = createHash("sha256").update(scope).digest("hex").slice(0, 12);
  const lockDir = path.join(os.tmpdir(), `rl-one-e2e-quoting-settings-${hash}.lock`);
  const ownerFile = path.join(lockDir, "owner.json");
  const deadline = Date.now() + timeoutMs;

  while (true) {
    try {
      fs.mkdirSync(lockDir);
      fs.writeFileSync(ownerFile, JSON.stringify({ pid: process.pid, at: Date.now() }));
      break;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
      let stale = false;
      try {
        const raw = JSON.parse(fs.readFileSync(ownerFile, "utf8")) as {
          pid?: number;
          at?: number;
        };
        if (
          (typeof raw.pid === "number" && !isProcessAlive(raw.pid)) ||
          (typeof raw.at === "number" && Date.now() - raw.at > 120_000)
        ) {
          stale = true;
        }
      } catch {
        // Owner file may not be written yet; only treat as stale if the lock dir itself is old.
        try {
          if (Date.now() - fs.statSync(lockDir).mtimeMs > 10_000) stale = true;
        } catch {
          // Lock was just released.
        }
      }
      if (stale) {
        fs.rmSync(lockDir, { recursive: true, force: true });
        continue;
      }
      if (Date.now() >= deadline) {
        throw new Error(`Timed out waiting for quoting settings lock (${lockDir})`);
      }
      await new Promise((r) => setTimeout(r, 100));
    }
  }

  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    process.off("exit", release);
    fs.rmSync(lockDir, { recursive: true, force: true });
  };
  process.on("exit", release);
  return release;
}

/** "Quantities and prices" on the quote's first tab. */
export const pricePanel = (page: Page) =>
  page.getByRole("region", { name: "Quantities and prices", exact: true });

/** The quantities on the quote, as shown ("1,000"). */
export const breakQuantities = (page: Page) =>
  pricePanel(page)
    .getByRole("textbox", { name: /^(Quantity|Sq ft bracket) \d+$/ })
    .evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value));

/** The price, margin or Send tick of the row for `quantity` ("1,000"). */
export const priceOf = (page: Page, quantity: string) =>
  pricePanel(page).getByRole("textbox", { name: `Price each, ${quantity}`, exact: true });
export const marginOf = (page: Page, quantity: string) =>
  pricePanel(page).getByRole("textbox", { name: `Margin, ${quantity}`, exact: true });
export const sendTick = (page: Page, quantity: string) =>
  pricePanel(page).getByRole("checkbox", { name: `Send ${quantity}`, exact: true });

/** The whole row for `quantity`. */
export const priceRow = (page: Page, quantity: string) =>
  pricePanel(page)
    .getByRole("row")
    .filter({ has: page.getByRole("textbox", { name: `Price each, ${quantity}`, exact: true }) });

/** Opens one of the quote's tabs; returns its panel. A tab's name may end in its count. */
export async function openQuoteTab(
  page: Page,
  name:
    | "Quote"
    | "Board and costing"
    | "Parts"
    | "Documents"
    | "Samples"
    | "Customer requirements"
    | "Comments"
    | "History",
) {
  const named = new RegExp(`^${name}(, \\d+)?$`);
  await page.getByRole("tab", { name: named }).click();
  await expect(page.getByRole("tab", { name: named })).toHaveAttribute("aria-selected", "true");
  return page.getByRole("tabpanel", { name: named });
}

/** Opens a part of the Quote tab's More row (closed at first); returns it. */
export async function openMore(
  page: Page,
  title: "Pallets and freight" | "Tooling" | "Customer's copy" | "Notes",
) {
  const button = page.getByRole("button", { name: new RegExp(`^${title}`) });
  if ((await button.getAttribute("aria-expanded")) !== "true") await button.click();
  return page.getByRole("region", { name: title, exact: true });
}

/** Opens a quote's status, on its page or its row in the list, and picks a change from it. */
export async function pickStatus(page: Page, reference: string, change: string) {
  await page.getByRole("button", { name: `Status of quote ${reference}:` }).click();
  await page.getByRole("menuitem", { name: new RegExp(`^${change}`) }).click();
}

/** The header's button that records a send ("Send 4 prices"). */
export const sendButton = (page: Page) => page.getByRole("button", { name: /^Send \d+ prices?$/ });

/** Starts a new quote on /quotes/new by pressing its type. */
export async function startQuote(page: Page, type: string | RegExp) {
  await page.goto("/quotes/new");
  await press(page, type);
  await expect(page).toHaveURL(/\/quotes\/\d+$/);
}

/** Presses "Convert to order" on an open quote; returns the dialog. */
export const openConvert = (page: Page, quote: { readonly reference: string }) =>
  openDialog(page, "Convert to order", `Convert quote ${quote.reference} to an order`);

/** Presses the button that records a send on an open quote; returns the dialog. */
export const openSend = (page: Page, quote: { readonly reference: string }) =>
  openDialog(page, /^Send \d+ prices?$/, `Send quote ${quote.reference}`);

/** Records on screen that an open quote was sent to `to`. */
export async function markSent(page: Page, quote: { readonly reference: string }, to: string) {
  const send = await openSend(page, quote);
  await send.getByRole("textbox", { name: "Sent to" }).fill(to);
  await closeWith(send, "Mark sent");
}

/** The top of a quote's page: its number, its customer and its status. */
export const quoteHeader = (page: Page, quote: { readonly reference: string }) =>
  page
    .getByRole("heading", { level: 1, name: `Quote ${quote.reference}` })
    .locator("..")
    .locator("..");

/** What the quote's page says once it is converted to an order: that line, the item and the order. */
export async function converted(page: Page) {
  const banner = page.getByText(/^Converted to item [A-Z]{2,5}\d+ with order \d+\.$/);
  await expect(banner).toBeVisible();
  const [, specNo = "", orderNo] =
    /item ([A-Z]{2,5}\d+) with order (\d+)/.exec((await banner.textContent()) ?? "") ?? [];
  expect(specNo).not.toBe("");
  return { banner, specNo, orderNo: Number(orderNo) };
}

/** The value next to a label in a page's list of facts. */
export const fact = (page: Page, label: string) =>
  page.locator("dt", { hasText: new RegExp(`^${label}$`) }).locator("xpath=..");

/** The customer's copy of a quote, as it prints: the PDF's text. */
export async function quoteCopy(page: Page, { quoteNo }: { quoteNo: number }) {
  await page.goto(`/quotes/${quoteNo}/print`);
  return (await downloadPdf(page)).text;
}

/** Saves the quote on screen, and waits until nothing is left to save. */
export async function saveQuote(page: Page) {
  await press(page, /^Save\b/);
  await expect(page.getByRole("button", { name: "Saved", exact: true })).toBeDisabled();
}

/** Types into the text boxes with these names, in this order. */
export async function typeIn(
  scope: Page | Locator,
  boxes: Readonly<Record<string, string>>,
  { exact = false } = {},
) {
  for (const [name, value] of Object.entries(boxes)) {
    await scope.getByRole("textbox", { name, exact }).fill(value);
  }
}

/** What the text boxes with these names hold. */
export async function holds(
  scope: Page | Locator,
  boxes: Readonly<Record<string, string | RegExp>>,
  { exact = false } = {},
) {
  for (const [name, value] of Object.entries(boxes)) {
    await expect(scope.getByRole("textbox", { name, exact })).toHaveValue(value);
  }
}

type Role = Parameters<Page["getByRole"]>[0];

/** What `scope` has of a kind (`role`): each of these can be seen. */
export async function sees(
  scope: Page | Locator,
  role: Role,
  ...names: ReadonlyArray<string | RegExp>
) {
  for (const name of names) await expect(scope.getByRole(role, { name })).toBeVisible();
}

/** What `scope` has none of: no `role` with any of these names. */
export async function hasNo(
  scope: Page | Locator,
  role: Role,
  ...names: ReadonlyArray<string | RegExp>
) {
  for (const name of names) await expect(scope.getByRole(role, { name })).toHaveCount(0);
}

/** The choice that is picked in a row of buttons. */
export const isPressed = (scope: Page | Locator, button: string | RegExp, { exact = false } = {}) =>
  expect(scope.getByRole("button", { name: button, exact })).toHaveAttribute(
    "aria-pressed",
    "true",
  );

/** Fills in "Add a board", for a board nobody lists: double-wall BC of `ect`, `price` per MSF from `mill`. */
export async function typeBoard(
  page: Page,
  { ect, mill, price }: { ect: number; mill: string; price: string },
) {
  const dialog = page.getByRole("dialog", { name: "Add a board", exact: true });
  await dialog.getByRole("textbox", { name: "ECT" }).fill(String(ect));
  await dialog
    .getByRole("combobox", { name: "Wall", exact: true })
    .selectOption({ label: "Double" });
  await dialog.getByRole("combobox", { name: "Flute", exact: true }).selectOption("BC");
  // Only who has a price list is offered at first, and a made-up mill has none yet.
  const everyone = dialog.getByRole("button", { name: "Not there? Show every supplier on file" });
  const offered = dialog.locator(`option[value="${mill}"]`);
  await expect(everyone.or(offered).first()).toBeAttached();
  if (await everyone.isVisible()) await everyone.click();
  await dialog.getByRole("combobox", { name: "Supplier" }).selectOption(mill);
  await dialog.getByRole("textbox", { name: "Price per MSF" }).fill(price);
  return dialog;
}

/** An edge crush test no real board has, so only the test's own board is it. */
export const oddEct = () => 120 + Math.floor(Math.random() * 80);

/**
 * Gives a customer letters for its item numbers that no other has: `start` and three more. Other
 * tests' customers take letters suggested from "ZZ Quotes ...", so these leave out Z (and X).
 */
export async function claimLetters(rpc: Rpc, customerCode: string, start = "") {
  const letter = () => "ABCDEFGHIJKLMNOPQRSTUVWY"[Math.floor(Math.random() * 24)];
  for (let i = 0; i < 50; i++) {
    const letters = `${start}${letter()}${letter()}${letter()}`;
    try {
      await rpc.updateCustomer({ code: customerCode, itemPrefix: letters });
      return letters;
    } catch {}
  }
  throw new Error("No free item letters found");
}
