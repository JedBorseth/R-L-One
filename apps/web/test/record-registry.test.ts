import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { ATTACHMENT_KINDS, COMMENT_KINDS, HISTORY_KINDS } from "@rl-one/domain";
import { describe, expect, it } from "vitest";

/**
 * A record with a page of its own has Files, Comments and History on it, as orders and jobs do.
 * A new record page fails here until it is given them (docs/ui.md, "Record pages"), or is listed
 * below with why it has none.
 */

const routes = join(import.meta.dirname, "../src/routes/_staff");

/** Pages that show one record, by the kind the registries know it as. */
const RECORD_PAGES: Readonly<Record<string, string>> = {
  "complaints/$complaintNo": "complaint",
  "customers/$code": "customer",
  "design-requests/$requestNo": "designRequest",
  "despatches/$despatchNo": "despatch",
  "goods-in/$grnNo": "goodsReceipt",
  "invoices/$invoiceNo": "invoice",
  "orders/$orderNo": "salesOrder",
  "production/$woNo": "job",
  "purchasing/$poNo": "purchaseOrder",
  "quote-requests/$requestNo": "quoteRequest",
  "quotes/$quoteNo": "quote",
  "returns/$returnNo": "customerReturn",
  "specs/$specNo": "spec",
  "supplier-invoices/$id": "supplierInvoice",
  "suppliers/$code": "supplier",
  "trips/collections/$tripNo": "trip",
};

/** Record pages whose tabs are in a component they show. */
const TABS_IN: Readonly<Record<string, string>> = {
  "quotes/$quoteNo": "../../components/quotes/editor.tsx",
};

/** Pages with a record in their address that keep no files, comments or history, and why. */
const WITHOUT: Readonly<Record<string, string>> = {
  "customer-requests/$id": "a request from the website, answered by the quote or order it becomes",
  "despatches/drafts/$draftNo": "a draft that becomes a BOL, which has them",
  "jobs/$woNo": "an old address that forwards to the job",
  "price-increases/$id": "history only: a worksheet, and what it changes is in each item's history",
  "purchase-orders/$poNo": "an old address that forwards to the purchase order",
  "purchasing/supplier-requests/$requestNo":
    "history only: a request for prices, kept as the quotes it brings",
  "setup/styles/$styleId": "a setting, not a record of business: the Styles screen has its history",
  "stock/$partId": "history only: its files are its item's",
  "stock/stocktakes/$stocktakeId": "a count sheet; what it changes is in the stock movements",
};

/** A page of something else about a record: a print-out, labels, a step of its own. */
const isSubPage = (page: string) => /\$\w+[_/.]/.test(page);

const recordPages = readdirSync(routes, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile() && entry.name.endsWith(".tsx"))
  // Forward slashes on every system: Windows' own separators matched no page below.
  .map((entry) =>
    relative(routes, join(entry.parentPath, entry.name))
      .replaceAll("\\", "/")
      .replace(/\.tsx$/, ""),
  )
  .filter((page) => /\$\w/.test(page) && !isSubPage(page))
  .sort();

describe("record pages", () => {
  it("each have files, comments and history, or a reason not to", () => {
    expect(recordPages).toEqual([...Object.keys(RECORD_PAGES), ...Object.keys(WITHOUT)].sort());
  });

  it.each(Object.entries(RECORD_PAGES))("%s is a registered kind with the tabs", (page, kind) => {
    expect(HISTORY_KINDS).toContain(kind);
    expect(COMMENT_KINDS).toContain(kind);
    // An invoice's paperwork is its BOL's and its order's.
    if (kind !== "invoice") expect(ATTACHMENT_KINDS).toContain(kind);
    const source = readFileSync(join(routes, TABS_IN[page] ?? `${page}.tsx`), "utf8");
    expect(source.includes("<RecordTabs"), "shows RecordTabs").toBe(true);
    expect(source.includes(`kind="${kind}"`), `as a ${kind}`).toBe(true);
  });
});
