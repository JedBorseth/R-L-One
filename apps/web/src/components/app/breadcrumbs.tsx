import type { LinkProps } from "@tanstack/react-router";
import {
  rootRouteId,
  useLoaderData,
  useMatches,
  useRouter,
  useRouterState,
} from "@tanstack/react-router";
import { useEffect } from "react";
import { type DashboardVisit, useDashboardVisit } from "@/lib/from-dashboard";
import { createStore } from "@/lib/store";
import type { FileRoutesById } from "@/routeTree.gen";
import { navItemFor, navSections } from "./nav";

export interface Crumb {
  readonly label: string;
  /** Where the crumb links to; the current page and a path that is no page have none. */
  readonly to?: NonNullable<LinkProps["to"]>;
  /** The first crumb on a screen opened from the dashboard: back to it as the user left it. */
  readonly dashboard?: DashboardVisit;
}

/**
 * What the page under a record is called, by route id. Kept here rather than in each
 * route's `staticData` so naming a page never means editing its route file.
 */
const subPageNames: Partial<Record<keyof FileRoutesById, string>> = {
  "/_staff/quotes/new": "New quote",
  "/_staff/quotes/print": "Print quotes",
  "/_staff/quotes/$quoteNo_/print": "Print",
  "/_staff/orders/new": "New order",
  "/_staff/orders/$orderNo_/acknowledgement": "Acknowledgement",
  "/_staff/bookings_/print": "Outstanding jobs",
  "/_staff/production/print": "Print job sheets",
  "/_staff/production/$woNo_/print": "Job sheet",
  "/_staff/production/$woNo_/labels": "Pallet labels",
  "/_staff/goods-in/$grnNo_/tags": "Load tags",
  "/_staff/invoices/print": "Print invoices",
  "/_staff/invoices/$invoiceNo_/print": "Print",
  "/_staff/despatches/print": "Print BOLs",
  "/_staff/despatches/$despatchNo_/print": "Print",
  "/_staff/price-increases/$id_/letters": "Letters",
  "/_staff/stock/stocktakes/$stocktakeId_/count": "Count",
  "/_staff/trips/print": "Print the day",
  "/_staff/trips/$tripNo/print": "Print",
  "/_staff/samples_/$id/packing-slip": "Packing slip",
};

/** What a record in the URL is called, by the route param holding it ("Order 12"). */
const recordNouns: Readonly<Record<string, string>> = {
  orderNo: "Order",
  quoteNo: "Quote",
  woNo: "Job",
  poNo: "PO",
  grnNo: "GRN",
  invoiceNo: "Invoice",
  despatchNo: "BOL",
  tripNo: "Trip",
  complaintNo: "Complaint",
  requestNo: "Request",
  specNo: "Item",
  stocktakeId: "Stocktake",
  partId: "Part",
  styleId: "Style",
};

/** The same for the routes whose param is only `id`, by where they are. */
const idNouns: ReadonlyArray<readonly [string, string]> = [
  ["/price-increases/", "Increase"],
  ["/customer-requests/", "Request"],
  ["/samples/", "Sample"],
  ["/supplier-invoices/", "Supplier invoice"],
];

/** What the page at `pathname` calls itself once it has loaded. */
const pageName = () =>
  createStore<{ readonly pathname: string; readonly name: string } | null>(null);
const crumbLabel = pageName();
const tabTitle = pageName();

const useNamePage = (store: typeof crumbLabel, name: string | undefined) => {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  useEffect(() => {
    if (!name) return;
    store.set({ pathname, name });
    return () => {
      const last = store.get();
      if (last?.pathname === pathname && last.name === name) store.set(null);
    };
  }, [store, pathname, name]);
};

/**
 * Names the current page in the breadcrumbs and tab title once it knows better than the
 * URL: `useCrumbLabel(part.partNo)` on /stock/42 shows the part number instead of 42.
 * It replaces the last crumb.
 */
export const useCrumbLabel = (label: string | undefined) => useNamePage(crumbLabel, label);

/**
 * Makes the tab title exactly `title` on the current page, with no breadcrumbs and no app
 * name: browsers name a printed PDF after the tab, so Save as PDF suggests `<title>.pdf`.
 */
export const useTabTitle = (title: string | undefined) => useNamePage(tabTitle, title);

/** `useCrumbLabel` for a page that finds its name inside a render prop. */
export function CrumbLabel({ label }: { readonly label: string }) {
  useCrumbLabel(label);
  return null;
}

/** The route behind every address that is no page (the not-found page). */
const notFoundRouteId: keyof FileRoutesById = "/_staff/$";

const titleCase = (segment: string) => {
  const words = segment.replace(/[-_]+/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/**
 * The trail for the current location, from the screen's section in `nav.ts` down to the
 * page: "Sales › Sales orders › Order 12 › Acknowledgement". Every crumb but the last links,
 * unless the record has no page of its own (a trip is only a card on the trips board). Also
 * gives the tab title, most specific part first because tabs truncate: "Acknowledgement ·
 * Order 12 · Sales orders · RL One".
 */
export function useBreadcrumbs(): {
  readonly crumbs: ReadonlyArray<Crumb>;
  readonly title: string;
} {
  const router = useRouter();
  const appName = useLoaderData({ from: rootRouteId });
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const leaf = useMatches({ select: (matches) => matches[matches.length - 1] });
  const label = crumbLabel.useValue();
  const wholeTitle = tabTitle.useValue();
  const fromDashboard = useDashboardVisit();

  const item = navItemFor(pathname);
  const section = navSections.find((s) => s.items.some((i) => i.to === item?.to));
  const params = (leaf?.params ?? {}) as Readonly<Record<string, string>>;

  const crumbs: Array<Crumb> = [];
  // The section only places the screen ("Sales"); it names nothing, so the title skips it.
  const sectionCrumb = section && section.label !== "Overview" && section.label !== item?.title;
  if (sectionCrumb) crumbs.push({ label: section.label });
  if (item) {
    crumbs.push({ label: item.title, to: item.to });
    const rest = item.to === "/" ? [] : pathname.slice(item.to.length).split("/").filter(Boolean);
    let path: string = item.to;
    rest.forEach((raw, index) => {
      const segment = decodeURIComponent(raw);
      path = `${path}/${raw}`;
      const param = Object.keys(params).find((key) => params[key] === segment);
      const last = index === rest.length - 1;
      const named = last && leaf ? subPageNames[leaf.routeId as keyof FileRoutesById] : undefined;
      const noun =
        param === "id"
          ? idNouns.find(([place]) => path.startsWith(place))?.[1]
          : param && recordNouns[param];
      const route = router.getMatchedRoutes(path)[2];
      const isPage = route !== undefined && route.id !== notFoundRouteId;
      crumbs.push({
        label: param ? (noun ? `${noun} ${segment}` : segment) : (named ?? titleCase(segment)),
        // Typed routes cannot name a path built at runtime; the router resolves it all the same.
        ...(isPage ? { to: path as NonNullable<LinkProps["to"]> } : {}),
      });
    });
  }

  if (label?.pathname === pathname) {
    if (crumbs.length > 1) crumbs.pop();
    crumbs.push({ label: label.name });
  }
  const lastCrumb = crumbs.pop();
  if (lastCrumb) crumbs.push({ label: lastCrumb.label });

  const named = sectionCrumb && crumbs.length > 1 ? crumbs.slice(1) : crumbs;
  const title =
    wholeTitle?.pathname === pathname
      ? wholeTitle.name
      : [...named.map((crumb) => crumb.label).reverse(), appName].join(" · ");
  // Opened from the dashboard: it leads the trail, but the tab title stays the screen's own.
  if (fromDashboard) crumbs.unshift({ label: "Dashboard", dashboard: fromDashboard });
  return { crumbs, title };
}

/** Keeps the tab's title on `title` while mounted. */
export function useDocumentTitle(title: string) {
  const appName = useLoaderData({ from: rootRouteId });
  useEffect(() => {
    document.title = title;
  }, [title]);
  useEffect(
    () => () => {
      document.title = appName;
    },
    [appName],
  );
}
