import type { LinkProps } from "@tanstack/react-router";
import {
  rootRouteId,
  useLoaderData,
  useMatches,
  useRouter,
  useRouterState,
} from "@tanstack/react-router";
import { useEffect, useSyncExternalStore } from "react";
import { type DashboardVisit, useDashboardVisit } from "@/lib/from-dashboard";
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
  "/_staff/specs/print": "Print prices",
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

// What the current page calls itself once it has loaded (a part number rather than the
// part's internal id). Set from an effect, so it only ever exists in the browser.
let pageLabel: { readonly pathname: string; readonly label: string } | null = null;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const setPageLabel = (next: typeof pageLabel) => {
  pageLabel = next;
  for (const listener of listeners) listener();
};

/**
 * Names the current page in the breadcrumbs and tab title once it knows better than the
 * URL: `useCrumbLabel(part.partNo)` on /stock/42 shows the part number instead of 42.
 * It replaces the last crumb.
 */
export function useCrumbLabel(label: string | undefined) {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  useEffect(() => {
    if (!label) return;
    setPageLabel({ pathname, label });
    return () => {
      if (pageLabel?.pathname === pathname && pageLabel.label === label) setPageLabel(null);
    };
  }, [pathname, label]);
}

// The whole tab title, for a page whose title is a file name: browsers name a printed PDF
// after the tab ("Save as PDF"), so a document's print page sets it to the file's name.
let pageTitle: { readonly pathname: string; readonly title: string } | null = null;

/**
 * Makes the tab title exactly `title` on the current page, with no breadcrumbs and no app
 * name, so Print › Save as PDF suggests `<title>.pdf`.
 */
export function useTabTitle(title: string | undefined) {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  useEffect(() => {
    if (!title) return;
    pageTitle = { pathname, title };
    for (const listener of listeners) listener();
    return () => {
      if (pageTitle?.pathname === pathname && pageTitle.title === title) {
        pageTitle = null;
        for (const listener of listeners) listener();
      }
    };
  }, [pathname, title]);
}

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
 * page: "Sales › Sales orders › Order 12 › Acknowledgement". Every crumb but the last links, so
 * a sub-page leads back to its record, unless the record has no page of its own (a trip is
 * only a card on the trips board). Also gives the tab title, most specific part first
 * because tabs truncate: "Acknowledgement · Order 12 · Sales orders · RL One" (on staging it ends
 * "RL One (Staging)").
 */
export function useBreadcrumbs(): {
  readonly crumbs: ReadonlyArray<Crumb>;
  readonly title: string;
} {
  const router = useRouter();
  const appName = useLoaderData({ from: rootRouteId });
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const leaf = useMatches({ select: (matches) => matches[matches.length - 1] });
  const label = useSyncExternalStore(
    subscribe,
    () => pageLabel,
    () => null,
  );
  const tabTitle = useSyncExternalStore(
    subscribe,
    () => pageTitle,
    () => null,
  );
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

  const current = label?.pathname === pathname ? label.label : undefined;
  if (current) {
    if (crumbs.length > 1) crumbs[crumbs.length - 1] = { label: current };
    else crumbs.push({ label: current });
  }
  const lastCrumb = crumbs[crumbs.length - 1];
  if (lastCrumb) crumbs[crumbs.length - 1] = { label: lastCrumb.label };

  const named = sectionCrumb && crumbs.length > 1 ? crumbs.slice(1) : crumbs;
  const title =
    tabTitle?.pathname === pathname
      ? tabTitle.title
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
