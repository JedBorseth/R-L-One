import { CustomerCode, isItemNo, type RpcName } from "@rl-one/domain";
import { useRouter } from "@tanstack/react-router";
import type * as AsyncResult from "effect/reactivity/AsyncResult";
import type * as Atom from "effect/reactivity/Atom";
import * as Schema from "effect/Schema";
import { useEffect } from "react";
import { figuresHidden } from "@/components/app/hidden-figures";
import { accessOf } from "@/lib/access";
import { prefetch } from "@/lib/atom-registry";
import { todayIso } from "@/lib/format";
import { wholeListFirstPage } from "@/lib/paged-list";
import { getCachedSessionUser } from "@/lib/session-cache";
import {
  contactsAtom,
  customerActivitiesAtom,
  customerAtom,
  customerInvoicesAtom,
  customerListFirstPage,
  customerListSummaryAtom,
  customerOrdersAtom,
  customerTasksAtom,
  deliveryAddressesAtom,
} from "@/rpc/customers";
import { invoiceAtom, invoiceRegisterAtom, invoiceSummaryAtom } from "@/rpc/invoices";
import { orderKitsQuery } from "@/rpc/kits";
import {
  orderBookFirstPage,
  orderBookSummaryQuery,
  orderDespatchesQuery,
  orderInvoicesQuery,
  salesOrderQuery,
} from "@/rpc/orders";
import { jobSheetQuery, planSuggestionsQuery, worksOrderQuery } from "@/rpc/production";
import {
  goodsReceiptsAtom,
  outstandingLinesAtom,
  outstandingPurchaseOrdersAtom,
  purchaseOrderAtom,
  purchaseOrderBookLinesAtom,
  supplierOnTimeQuery,
  supplierPurchaseOrdersAtom,
} from "@/rpc/purchasing";
import { quoteListFirstPage, quoteQuery, quoteSummaryQuery } from "@/rpc/quotes";
import { specQuery } from "@/rpc/specs";
import {
  minimumStockAtom,
  openPalletCountsAtom,
  partDetailAtom,
  partMovementsAtom,
  stockPartsAtom,
} from "@/rpc/stock";
import {
  supplierAddressesAtom,
  supplierAtom,
  supplierContactsAtom,
  suppliersAtom,
} from "@/rpc/suppliers";
import { queryRpc } from "@/rpc-client";

type Query = Atom.Atom<AsyncResult.AsyncResult<unknown, unknown>>;

/** What the address of a record page names: `$orderNo`, `$code`, … and an item's version, `v`. */
type Params = Readonly<Record<string, string | undefined>>;

const positive = (value: string | undefined): number | undefined => {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : undefined;
};
const isCustomerCode = Schema.is(CustomerCode);

/**
 * What each page reads first, by its route: hovering a link to it, or going there, starts these
 * queries (see `prefetch`). Each must build the same query, with the same arguments, as the page
 * itself, or the page asks again. Pages left out simply load when opened.
 */
const pageQueries: Readonly<Record<string, (params: Params) => ReadonlyArray<Query>>> = {
  "/customers": () => [customerListFirstPage],
  "/customers/$code": ({ code = "" }) => {
    const c = code.toUpperCase();
    if (!isCustomerCode(c)) return [];
    return [
      customerAtom(c),
      customerOrdersAtom(c),
      customerInvoicesAtom(c),
      contactsAtom(c),
      deliveryAddressesAtom(c),
      customerTasksAtom(c),
      customerActivitiesAtom(c),
    ];
  },
  "/suppliers": () => [suppliersAtom, outstandingPurchaseOrdersAtom, outstandingLinesAtom],
  "/suppliers/$code": ({ code = "" }) => {
    const c = code.toUpperCase();
    return [
      supplierAtom(c),
      supplierPurchaseOrdersAtom(c),
      outstandingLinesAtom,
      supplierOnTimeQuery(todayIso(), c),
      supplierContactsAtom(c),
      supplierAddressesAtom(c),
    ];
  },
  "/orders": () => [orderBookFirstPage({ status: "open" })],
  "/orders/$orderNo": ({ orderNo }) => {
    const n = positive(orderNo);
    if (n === undefined) return [];
    return [salesOrderQuery(n), orderKitsQuery(n), orderDespatchesQuery(n), orderInvoicesQuery(n)];
  },
  "/specs/$specNo": ({ specNo = "", v }) => {
    const itemNo = specNo.toUpperCase();
    return isItemNo(itemNo) ? [specQuery(itemNo, positive(v))] : [];
  },
  "/production/$woNo": ({ woNo }) => {
    const n = positive(woNo);
    return n === undefined ? [] : [worksOrderQuery(n), jobSheetQuery(n), planSuggestionsQuery(n)];
  },
  "/purchasing/$poNo": ({ poNo }) => {
    const n = positive(poNo);
    if (n === undefined) return [];
    return [purchaseOrderAtom(n), purchaseOrderBookLinesAtom(n), goodsReceiptsAtom(n)];
  },
  "/quotes": () => [quoteListFirstPage, quoteSummaryQuery({})],
  "/quotes/$quoteNo": ({ quoteNo }) => {
    const n = positive(quoteNo);
    return n === undefined ? [] : [quoteQuery(n)];
  },
  "/invoices": () => [invoiceRegisterAtom(todayIso())],
  "/invoices/$invoiceNo": ({ invoiceNo }) => {
    const n = positive(invoiceNo);
    return n === undefined ? [] : [invoiceAtom(n)];
  },
  "/stock": () => [stockPartsAtom],
  "/stock/$partId": ({ partId }) => {
    const n = positive(partId);
    return n === undefined ? [] : [partDetailAtom(n), partMovementsAtom(n, 50)];
  },
};

/** What only the figures at the top of a list page read: skipped while the user hides them. */
const figureQueries: Readonly<Record<string, () => ReadonlyArray<Query>>> = {
  "/customers": () => [customerListSummaryAtom],
  "/orders": () => [orderBookSummaryQuery(todayIso(), 12)],
  "/invoices": () => [invoiceSummaryAtom(todayIso())],
  "/stock": () => [minimumStockAtom, openPalletCountsAtom],
};

/**
 * Starts the queries of the page at `to` (a route path such as `/orders/$orderNo`), each
 * only when the signed-in user may call its RPC, so hovering never asks for what the user
 * can't see. Does nothing for pages not in {@link pageQueries}.
 */
function prefetchRoute(to: string, params: Params = {}, going = false): void {
  const queries = pageQueries[to];
  const user = getCachedSessionUser();
  if (queries === undefined || user === undefined || user.status !== "active") return;
  const { canCall } = accessOf(user);
  const figures = figuresHidden(user.id, to) ? [] : (figureQueries[to]?.() ?? []);
  for (const read of [...queries(params), ...figures]) {
    // A list loaded page by page starts with its first page.
    const query = wholeListFirstPage(read) ?? read;
    const rpc = queryRpc(query);
    if (rpc !== undefined && canCall(rpc as RpcName)) prefetch(query, going);
  }
}

/**
 * Mounted once, in the staff layout: starts a page's queries as somebody goes to it, however
 * they do (a tap, a key, the search menu, Back), and not only once its code is here and drawn.
 */
export function usePrefetchOnTheWay() {
  const router = useRouter();
  useEffect(
    () =>
      router.subscribe("onBeforeNavigate", ({ pathChanged, toLocation }) => {
        if (!pathChanged) return;
        const [, params, route] = router.getMatchedRoutes(toLocation.pathname);
        const { v } = toLocation.search as { readonly v?: unknown };
        if (route) prefetchRoute(route.to, { ...params, v: v?.toString() }, true);
      }),
    [router],
  );
}

/** Matches the router's `defaultPreloadDelay`: a pointer passing over a link fetches nothing. */
const HOVER_DELAY_MS = 50;
let pending: ReturnType<typeof setTimeout> | undefined;

/**
 * Hover and focus handlers for a link to `to` that prefetch its page's data, as the router
 * already preloads its code. Spread them onto the `Link`.
 */
export function prefetchOn(to: string, params?: Params) {
  const start = () => {
    clearTimeout(pending);
    const hoveredOn = window.location.pathname;
    pending = setTimeout(() => {
      // Clicked within the delay: the page is open and loads its own data. Prefetching now
      // would mark its calls as background ones, so a signed-out user would not be redirected.
      if (window.location.pathname === hoveredOn) prefetchRoute(to, params);
    }, HOVER_DELAY_MS);
  };
  return {
    onMouseEnter: start,
    onFocus: start,
    onMouseLeave: () => clearTimeout(pending),
  };
}
