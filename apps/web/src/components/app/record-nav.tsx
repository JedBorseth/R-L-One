import { Link, type LinkProps } from "@tanstack/react-router";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { type ReactNode, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { formatInteger } from "@/lib/format";
import type { PagedPayload } from "@/lib/paged-list";
import {
  type Neighbours,
  type RecordListTag,
  useRecordList,
  useRecordNeighbours,
} from "@/lib/record-list";

type RecordLink = (
  key: string,
) => Pick<LinkProps, "to" | "params" | "search" | "replace" | "resetScroll">;

const records: Readonly<
  Record<RecordListTag, { readonly what: string; readonly link: RecordLink }>
> = {
  pageQuotes: {
    what: "quote",
    link: (quoteNo) => ({ to: "/quotes/$quoteNo", params: { quoteNo } }),
  },
  pageSalesOrders: {
    what: "order",
    link: (orderNo) => ({ to: "/orders/$orderNo", params: { orderNo } }),
  },
  pageSpecs: { what: "item", link: (specNo) => ({ to: "/specs/$specNo", params: { specNo } }) },
  pageCustomers: {
    what: "customer",
    link: (code) => ({ to: "/customers/$code", params: { code } }),
  },
};

/**
 * "‹ 3 of 57 ›" on a record's page: the records before and after it in the list the user last
 * had open, as it was searched, filtered and sorted. Nothing for a record not in that list.
 */
export function RecordNav({
  list,
  current,
  link = records[list].link,
  onNeighbours,
}: {
  readonly list: RecordListTag;
  readonly current: string;
  /** Where a step goes, when not to the record's page (the Items list's quick look). */
  readonly link?: RecordLink;
  /** Told the records either side, for a page that steps on by itself. */
  readonly onNeighbours?: ((at: Neighbours | undefined) => void) | undefined;
}) {
  const payload = useRecordList(list);
  return payload === undefined ? null : (
    <Steps
      list={list}
      payload={payload}
      current={current}
      link={link}
      onNeighbours={onNeighbours}
    />
  );
}

function Steps({
  list,
  payload,
  current,
  link,
  onNeighbours,
}: {
  readonly list: RecordListTag;
  readonly payload: PagedPayload<RecordListTag>;
  readonly current: string;
  readonly link: RecordLink;
  readonly onNeighbours: ((at: Neighbours | undefined) => void) | undefined;
}) {
  const at = useRecordNeighbours(list, payload, current);
  useEffect(() => onNeighbours?.(at), [at, onNeighbours]);
  // Alone in the list, there is nowhere to step.
  if (!at || (at.loaded < 2 && !at.hasMore)) return null;
  const { what } = records[list];
  return (
    <nav
      aria-label={`Through the ${what}s list`}
      className="text-muted-foreground flex shrink-0 items-center text-xs tabular-nums print:hidden"
    >
      <Step link={link} to={at.previous} label={`Previous ${what}`}>
        <ChevronLeftIcon />
      </Step>
      <span className="px-1 whitespace-nowrap">
        {formatInteger(at.position)} of {formatInteger(at.loaded)}
        {at.hasMore && "+"}
      </span>
      <Step link={link} to={at.next} label={`Next ${what}`}>
        <ChevronRightIcon />
      </Step>
    </nav>
  );
}

function Step({
  link,
  to,
  label,
  children,
}: {
  readonly link: RecordLink;
  readonly to: string | undefined;
  readonly label: string;
  readonly children: ReactNode;
}) {
  if (to === undefined) {
    return (
      <Button type="button" variant="ghost" size="icon-sm" disabled aria-label={label}>
        {children}
      </Button>
    );
  }
  return (
    <Button asChild variant="ghost" size="icon-sm">
      <Link {...link(to)} aria-label={label} title={label}>
        {children}
      </Link>
    </Button>
  );
}
