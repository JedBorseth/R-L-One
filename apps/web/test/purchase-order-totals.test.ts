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
import { homeOutstanding, noRateNote } from "@/components/purchasing/po-meta";
import { poColumns } from "@/components/report/order-report";
import { ReportTable } from "@/components/report/report";

/**
 * PO lines of 1,000 worth 1,000 in the PO's currency, half received, as `purchaseOrderReport`
 * returns them: `localValue` is null on a Canadian PO and on a foreign one with no rate.
 */
const line = (poNo: number, over: Partial<PurchaseOrderBookLine>) =>
  ({
    id: poNo,
    poNo,
    currencyCode: "CAD",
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
    expect(noRateNote([cad, usd])).toBe("");
    expect(noRateNote([cad, usd, unrated, unrated])).toContain("1 PO with no exchange rate");
  });
});
