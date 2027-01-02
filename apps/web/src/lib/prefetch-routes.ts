import { type CommentKind, CustomerCode, isItemNo, type RpcName } from "@rl-one/domain";
import { useRouter } from "@tanstack/react-router";
import type * as AsyncResult from "effect/reactivity/AsyncResult";
import type * as Atom from "effect/reactivity/Atom";
import * as Schema from "effect/Schema";
import { useEffect } from "react";
import { figuresHidden } from "@/components/app/hidden-figures";
import { type Access, accessOf } from "@/lib/access";
import { prefetch } from "@/lib/atom-registry";
import { todayIso } from "@/lib/format";
import { firstPageAtom, wholeListFirstPage } from "@/lib/paged-list";
import { getCachedSessionUser } from "@/lib/session-cache";
import { staffDirectoryAtom } from "@/rpc/access";
import { jobBoardDecisionsAtom } from "@/rpc/board-decisions";
import { callOffsQuery } from "@/rpc/call-offs";
import { jobCloseOutsQuery } from "@/rpc/close-out";
import { type ComplaintFilter, complaintsList } from "@/rpc/complaints";
import { customerReturnsAtom } from "@/rpc/customer-returns";
import {
  allDeliveryAddressesAtom,
  contactsAtom,
  customerActivitiesAtom,
  customerAtom,
  customerInvoicesAtom,
  customerListFirstPage,
  customerListSummaryAtom,
  customerOrdersAtom,
  customerTasksAtom,
} from "@/rpc/customers";
import { despatchAtom } from "@/rpc/despatch";
import { documentEmailingAtom } from "@/rpc/document-emails";
import { accountingCalendarAtom, invoiceAmendmentsAtom } from "@/rpc/finance";
import { runningTimersAtom } from "@/rpc/floor";
import { jobFloorProblemsQuery } from "@/rpc/floor-problems";
import { jobInksAtom } from "@/rpc/ink";
import {
  billedNotShippedAtom,
  invoiceAtom,
  invoiceRegisterAtom,
  invoiceSummaryAtom,
  orderDepositsAtom,
} from "@/rpc/invoices";
import { itemFlagsAtom, specFlagsAtom } from "@/rpc/item-flags";
import { itemRebuildQuery } from "@/rpc/item-rebuild";
import { outdatedOrderLinesQuery } from "@/rpc/item-versions";
import { kitProgressQuery, orderKitsQuery } from "@/rpc/kits";
import {
  orderBookFirstPage,
  orderBookSummaryQuery,
  orderDespatchesQuery,
  orderInvoicesQuery,
  salesOrderQuery,
} from "@/rpc/orders";
import { outsideProcessesAtom, outworkQuery } from "@/rpc/outwork";
import { priceBooksAtom } from "@/rpc/price-books";
import {
  jobSheetQuery,
  machinesAtom,
  orderLineJobsQuery,
  planSuggestionsQuery,
  worksOrderQuery,
} from "@/rpc/production";
import {
  boardLinesForOrderAtom,
  goodsReceiptsAtom,
  orderPurchaseLinesAtom,
  outstandingLinesAtom,
  outstandingPurchaseOrdersAtom,
  purchaseOrderAtom,
  purchaseOrderBookLinesAtom,
  supplierOnTimeQuery,
  supplierPurchaseOrdersAtom,
} from "@/rpc/purchasing";
import { jobBoardStatusQuery } from "@/rpc/queues";
import { customerQuotesQuery, specSourceQuoteQuery } from "@/rpc/quote-workflow";
import { quoteListFirstPage, quoteQuery, quoteSummaryQuery } from "@/rpc/quotes";
import { exchangeRatesAtom } from "@/rpc/quoting-setup";
import { recordTabCountsQuery } from "@/rpc/record-tabs";
import { jobRollsAtom } from "@/rpc/roll-stock";
import { specQuery, specSummaryQuery } from "@/rpc/specs";
import {
  minimumStockAtom,
  openPalletCountsAtom,
  partDetailAtom,
  partMovementsAtom,
  stockPartsAtom,
} from "@/rpc/stock";
import { partStocktakesAtom } from "@/rpc/stocktakes";
import { landedCostsAtom } from "@/rpc/supplier-invoices";
import {
  supplierAddressesAtom,
  supplierAtom,
  supplierContactsAtom,
  suppliersAtom,
} from "@/rpc/suppliers";
import { toolingRepairsAtom } from "@/rpc/tooling";
import { recordWatchQuery } from "@/rpc/watching";
import { queryRpc } from "@/rpc-client";

type Query = Atom.Atom<AsyncResult.AsyncResult<unknown, unknown>>;

/** What the address of a record page names: `$orderNo`, `$code`, … and an item's version, `v`. */
type Params = Readonly<Record<string, string | undefined>>;

const positive = (value: string | undefined): number | undefined => {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : undefined;
};
const isCustomerCode = Schema.is(CustomerCode);

type Queries = Readonly<
  Record<string, (params: Params, access: Access) => ReadonlyArray<Query | false>>
>;

/** The queries of a page whose address names a number. */
const byNumber =
  (name: string, queries: (n: number, access: Access) => ReadonlyArray<Query | false>) =>
  (params: Params, access: Access) => {
    const n = positive(params[name]);
    return n === undefined ? [] : queries(n, access);
  };

/**
 * What each page reads first, by its route: hovering a link to it, or going there, starts these
 * queries (see `prefetch`). Each must build the same query, with the same arguments, as the page
 * itself, or the page asks again. Pages left out simply load when opened.
 */
const pageQueries: Queries = {
  "/customers": () => [customerListFirstPage],
  "/customers/$code": ({ code = "" }) => {
    const c = code.toUpperCase();
    if (!isCustomerCode(c)) return [];
    return [
      customerAtom(c),
      customerOrdersAtom(c),
      customerInvoicesAtom(c),
      contactsAtom(c),
      allDeliveryAddressesAtom(c),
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
  "/orders/$orderNo": byNumber("orderNo", (n) => [
    salesOrderQuery(n),
    orderKitsQuery(n),
    orderDespatchesQuery(n),
    orderInvoicesQuery(n),
  ]),
  "/specs/$specNo": ({ specNo = "", v }) => {
    const itemNo = specNo.toUpperCase();
    return isItemNo(itemNo) ? [specQuery(itemNo, positive(v))] : [];
  },
  "/production/$woNo": byNumber("woNo", (n) => [
    worksOrderQuery(n),
    jobSheetQuery(n),
    planSuggestionsQuery(n),
  ]),
  "/purchasing/$poNo": byNumber("poNo", (n) => [
    purchaseOrderAtom(n),
    purchaseOrderBookLinesAtom(n),
    goodsReceiptsAtom(n),
  ]),
  "/quotes": () => [quoteListFirstPage, quoteSummaryQuery({})],
  "/quotes/$quoteNo": byNumber("quoteNo", (n) => [quoteQuery(n)]),
  "/invoices": () => [invoiceRegisterAtom(todayIso())],
  "/invoices/$invoiceNo": byNumber("invoiceNo", (n) => [invoiceAtom(n)]),
  "/despatches/$despatchNo": byNumber("despatchNo", (n) => [
    despatchAtom(n),
    customerReturnsAtom({ despatchNo: n }),
  ]),
  "/stock": () => [stockPartsAtom],
  "/stock/$partId": byNumber("partId", (n) => [partDetailAtom(n), partMovementsAtom(n, 50)]),
};

/** Beside a record's tabs, whichever is open: what each holds, and who watches it. */
const tabQueries = (kind: CommentKind, key: string | number): ReadonlyArray<Query> => [
  recordTabCountsQuery(kind, String(key)),
  recordWatchQuery(kind, String(key)),
];
const complaints = (filter: ComplaintFilter) => {
  const { tag, payload, options } = complaintsList(filter);
  return firstPageAtom(tag, payload, options);
};

/**
 * What the panels of a record page read once the record is here, for those that need only its
 * number: read with the record, so the page comes in one trip to the server and not two. Only on
 * the way to the page, as hovering reads no more than the record. Left out: a panel that only some
 * records have, and what fills a dialog still closed.
 */
const panelQueries: Queries = {
  "/customers/$code": ({ code = "" }) => {
    const c = code.toUpperCase();
    return isCustomerCode(c) ? [customerQuotesQuery(c), ...tabQueries("customer", c)] : [];
  },
  "/suppliers/$code": ({ code = "" }) => [
    exchangeRatesAtom,
    ...tabQueries("supplier", code.toUpperCase()),
  ],
  "/orders/$orderNo": byNumber("orderNo", (n, { can }) => [
    orderLineJobsQuery(n, todayIso()),
    itemFlagsAtom,
    callOffsQuery(n),
    outworkQuery({ orderNo: n }),
    orderPurchaseLinesAtom(n),
    can("costs.view") && boardLinesForOrderAtom(n),
    orderDepositsAtom(n),
    billedNotShippedAtom,
    customerReturnsAtom({ orderNo: n }),
    complaints({ orderNo: n }),
    ...tabQueries("salesOrder", n),
  ]),
  "/production/$woNo": byNumber("woNo", (n) => [
    kitProgressQuery(n),
    machinesAtom,
    runningTimersAtom,
    itemFlagsAtom,
    jobBoardStatusQuery(todayIso(), n),
    jobBoardDecisionsAtom(n),
    jobRollsAtom(n),
    jobInksAtom(n, todayIso()),
    outworkQuery({ woNo: n }),
    toolingRepairsAtom({ woNo: n }),
    jobFloorProblemsQuery(n),
    jobCloseOutsQuery(n),
    ...tabQueries("job", n),
  ]),
  "/purchasing/$poNo": byNumber("poNo", (n, { can }) => [
    exchangeRatesAtom,
    priceBooksAtom,
    can("costs.view") && landedCostsAtom({ poNo: n }),
    documentEmailingAtom("purchase_order", [n]),
    ...tabQueries("purchaseOrder", n),
  ]),
  "/quotes/$quoteNo": byNumber("quoteNo", (n) => [
    exchangeRatesAtom,
    outsideProcessesAtom,
    staffDirectoryAtom,
    ...tabQueries("quote", n),
  ]),
  "/invoices/$invoiceNo": byNumber("invoiceNo", (n) => [
    accountingCalendarAtom,
    invoiceAmendmentsAtom(n),
    documentEmailingAtom("invoice", [n]),
    ...tabQueries("invoice", n),
  ]),
  "/despatches/$despatchNo": byNumber("despatchNo", (n) => [
    itemFlagsAtom,
    complaints({ despatchNo: n }),
    ...tabQueries("despatch", n),
  ]),
  "/specs/$specNo": ({ specNo = "", v }, { canCall }) => {
    const itemNo = specNo.toUpperCase();
    if (!isItemNo(itemNo)) return [];
    return [
      specSummaryQuery(itemNo, false),
      specSourceQuoteQuery(itemNo),
      canCall("startItemRebuild") && itemRebuildQuery(itemNo, positive(v)),
      specFlagsAtom(itemNo),
      itemFlagsAtom,
      outdatedOrderLinesQuery({ specNo: itemNo }),
      exchangeRatesAtom,
      ...tabQueries("spec", itemNo),
    ];
  },
  "/stock/$partId": byNumber("partId", (n) => [partStocktakesAtom(n, 50)]),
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
function prefetchRoute(to: string, params: Params = {}, going = false, panels = false): void {
  const queries = pageQueries[to];
  const user = getCachedSessionUser();
  if (queries === undefined || user === undefined || user.status !== "active") return;
  const access = accessOf(user);
  const { canCall } = access;
  const figures = figuresHidden(user.id, to) ? [] : (figureQueries[to]?.() ?? []);
  const beside = panels ? (panelQueries[to]?.(params, access) ?? []) : [];
  for (const read of [...queries(params, access), ...figures, ...beside]) {
    if (!read) continue;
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
        const { v, tab } = toLocation.search as { readonly v?: unknown; readonly tab?: unknown };
        // Another tab, or a comment on one, shows other panels.
        const main = tab === undefined && !toLocation.hash.startsWith("comment-");
        if (route) prefetchRoute(route.to, { ...params, v: v?.toString() }, true, main);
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
