import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { type APIRequestContext, expect, type Page } from "@playwright/test";
import { businessToday } from "./dates.ts";

/** Helpers for the quoting browser tests (quotes*.spec.ts). Made-up ZZ data only. */

/** A made-up code (tests only use codes starting with ZZ), `ZZ` + `length - 2` characters. */
export const testCode = (length = 8) =>
  `ZZ${(Date.now().toString(36) + Math.random().toString(36).slice(2, 6)).toUpperCase().slice(-(length - 2))}`;

/** Calls a staff RPC with the context's cookies and returns its success value. */
export async function rpc<A = unknown>(
  request: APIRequestContext,
  tag: string,
  payload: unknown,
): Promise<A> {
  const response = await request.post("/rpc", {
    headers: { "content-type": "application/json" },
    data: { _tag: "Request", id: "1", tag, payload, headers: [] },
  });
  const body = await response.text();
  const messages = JSON.parse(body) as Array<{
    _tag: string;
    exit?: { _tag: string; value?: unknown };
  }>;
  const exit = messages.find((m) => m._tag === "Exit")?.exit;
  if (exit?._tag !== "Success") throw new Error(`${tag} failed: ${body}`);
  return exit.value as A;
}

/** A made-up customer; returns its code and name. */
/**
 * A made-up tax code at `ratePct` (Setup > Codes), for accounts that must have one: new
 * customers and converted prospects. Returns its code and the label the selects show.
 */
export async function newTaxCode(request: APIRequestContext, ratePct = 5) {
  const code = `ZZTX${testCode(8).slice(-6)}`;
  const description = `ZZ tax ${ratePct}%`;
  await rpc(request, "upsertReferenceCode", {
    kind: "tax_code",
    code,
    description,
    attributes: { ratePct },
  });
  return { code, label: `${code} · ${description}` };
}

export async function newCustomer(request: APIRequestContext) {
  const code = testCode();
  const name = `ZZ Quotes ${code}`;
  await rpc(request, "createCustomer", { code, name });
  return { code, name };
}

/**
 * A made-up supplier price book for single-wall C and B flute 32 ECT kraft: $200/MSF under
 * 10 MSF, $150/MSF from 10 MSF. Returns the option label the board picker shows for it.
 */
export async function newPriceBook(request: APIRequestContext) {
  const code = testCode(10);
  const name = `ZZ Quotes ${code}`;
  await rpc(request, "upsertPriceBook", {
    code,
    name,
    currency: "CAD",
    effectiveDate: businessToday(),
    active: true,
    body: {
      tiers: [
        { key: "t1", label: "0-10 MSF", minMsf: 0 },
        { key: "t2", label: "10+ MSF", minMsf: 10 },
      ],
      grades: [
        {
          id: "g1",
          key: "ECT32",
          label: "ZZ 32",
          wall: "SW",
          flutes: ["C", "B"],
          liner: "kraft",
          mediums: 1,
          prices: [200, 150],
        },
      ],
      adders: [],
      surcharges: [],
      sizeAdders: [],
      setup: [],
    },
  });
  return { code, option: `${name} (CAD)` };
}

/**
 * A board grade only this test quotes ("ECT" + six random digits, C flute), a mill that sells
 * it, and a price book for it from that mill, or from the supplier `pricedBy`. The mill's name ends
 * in `nameEnd`. Returns the grade key and the book's code.
 */
export async function boardOnFile(request: APIRequestContext, pricedBy?: string, nameEnd = "") {
  const grade = `ECT${100000 + Math.floor(Math.random() * 899999)}`;
  const mill = testCode(10);
  await rpc(request, "createSupplier", { code: mill, name: `ZZ Mill ${mill}${nameEnd}` });
  const material = await rpc<{ id: number }>(request, "createMaterial", {
    grade: `${grade} C`,
    description: "ZZ e2e board",
  });
  const price = await rpc<{ id: number }>(request, "upsertSupplierMaterial", {
    materialId: material.id,
    supplierCode: mill,
    bands: [{ fromFt2: 0, toFt2: 99999, pricePerMsf: 120 }],
  });
  const book = testCode(10);
  await rpc(request, "upsertPriceBook", {
    code: book,
    name: `ZZ Convert ${book}`,
    supplierCode: pricedBy ?? mill,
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
  return { grade, book, mill, materialId: material.id, supplierMaterialId: price.id };
}

export interface QuoteRef {
  readonly quoteNo: number;
  /** The quote number as shown: the customer's letters + the sequence (CPP0001). */
  readonly reference: string;
}

/** A quote made through the RPC (a partition prices without a board price book). */
export async function newQuote(
  request: APIRequestContext,
  input: { quoteType: string; customerCode?: string; title?: string },
) {
  return rpc<QuoteRef & { title: string }>(request, "createQuote", input);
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
export async function retirePriceBook(request: APIRequestContext, code: string) {
  const books = await rpc<Array<Record<string, unknown>>>(request, "listPriceBooks", {
    includeInactive: true,
  });
  const book = books.find((b) => b.code === code);
  if (!book || book.active === false) return;
  await rpc(request, "upsertPriceBook", {
    code,
    name: book.name,
    currency: book.currency,
    effectiveDate: book.effectiveDate,
    body: book.body,
    active: false,
    reason: "ZZ test done",
  });
}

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
