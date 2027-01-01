import type { PurchaseOrderBookLine } from "@rl-one/domain";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterContextProvider,
} from "@tanstack/react-router";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { homeOutstanding, leftOutNote } from "@/components/purchasing/po-meta";
import { poColumns } from "@/components/report/order-report";
import { ReportTable } from "@/components/report/report";
import { purchaseOrderNotes } from "@/components/report/report-notes";

/**
 * PO lines of 1,000 worth 1,000 in the PO's currency, half received, as `purchaseOrderReport`
 * returns them: `localValue` is null on a Canadian PO and on a foreign one with no rate.
 */
const line = (poNo: number, over: Partial<PurchaseOrderBookLine>) =>
  ({
    id: poNo,
    poNo,
    currencyCode: "CAD",
    price: 1,
    quantity: 1000,
    outstandingQty: 500,
    value: 1000,
    localValue: null,
    receivedValue: 500,
    ...over,
  }) as PurchaseOrderBookLine;
const cad = line(1, {});
const usd = line(2, { currencyCode: "USD", localValue: 1360 });
const unrated = line(3, { currencyCode: "USD" });
const unpriced = line(4, { price: 0, value: 0, receivedValue: 0 });

describe("purchase orders in more than one currency", () => {
  it("total in Canadian dollars on the reports, each line in its own", () => {
    const table = createElement(ReportTable<PurchaseOrderBookLine>, {
      rows: [cad, usd, unrated],
      columns: [poColumns.unit, poColumns.value, poColumns.receivedValue],
      rowKey: (l) => String(l.id),
      label: "ZZ",
    });
    // The table asks the router which history entry it is on.
    const router = createRouter({
      routeTree: createRootRoute(),
      history: createMemoryHistory(),
    });
    const html = renderToStaticMarkup(
      createElement(RouterContextProvider, { router: router as never, children: table }),
    );
    const [body, foot] = html.split("<tfoot").map((part) => part.match(/\$[\d,.]+( USD)?/g));
    expect(body).toEqual([
      ...["$1,000.00", "$500.00"],
      ...["$1,000.00 USD", "$500.00 USD"],
      ...["$1,000.00 USD", "$500.00 USD"],
    ]);
    expect(foot).toEqual(["$2,360.00", "$1,180.00"]);
  });

  it("add up in Canadian dollars on the tiles, saying what has no rate", () => {
    expect(homeOutstanding([cad, usd, unrated])).toBe(500 + 680);
    expect(leftOutNote([cad, usd])).toBe("");
    expect(leftOutNote([cad, usd, unrated, unrated])).toContain("1 PO with no exchange rate");
  });

  it("say so when a line has no price, on the tiles and the reports", () => {
    expect(homeOutstanding([cad, unpriced])).toBe(500);
    expect(leftOutNote([cad, unpriced])).toContain("1 line with no price");
    expect(purchaseOrderNotes([cad]).length).toBe(0);
    expect(purchaseOrderNotes([cad, unpriced])[0]?.text).toContain("1 line has no price");
    // Staff who see no costs have a dash already, not a missing price.
    expect(purchaseOrderNotes([line(5, { price: null, value: null })])).toEqual([]);
  });
});
