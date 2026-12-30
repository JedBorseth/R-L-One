import { useAtomValue } from "@effect/atom-react";
import type { QuoteSizeMatch, SpecSizeMatch } from "@rl-one/domain";
import { SPEC_SIZE_TOLERANCE_16THS } from "@rl-one/domain/literals";
import { createFileRoute } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { type ReactNode, useId, useMemo } from "react";
import { CustomerCodeQuery, typedCustomerCode } from "@/components/customer-code-query";
import { type Column, DataTable } from "@/components/data-table";
import { CheckboxFilter, FilterBar, SearchFilter, SelectFilter } from "@/components/filters";
import { CustomerLink, QuoteLink, SpecLink } from "@/components/links";
import { fillColumn, OneLine } from "@/components/one-line";
import { Page, Section } from "@/components/page";
import { PagedView } from "@/components/paged-view";
import { quoteTypeTitle } from "@/components/quotes/editor/badges";
import { ItemTabs } from "@/components/specs/item-tabs";
import { BoardCell } from "@/components/specs/spec-format";
import { StatusBadge } from "@/components/status-badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAccess } from "@/lib/access";
import { date, formatDate, inches, qty, size, text } from "@/lib/format";
import { pagedQuery } from "@/lib/paged-list";
import { boolean, searchParams, string } from "@/lib/search-params";
import { stylesAtom } from "@/rpc/estimating";

/** In inches, as the screen writes it. */
const DEFAULT_TOLERANCE = String(SPEC_SIZE_TOLERANCE_16THS / 16);

/** A size as typed. A URL typed by hand (`?w=12.5`) carries a bare number, read as its text. */
const sizeText = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) ? String(value) : string(value);

const bySizeSearch = searchParams({
  l: sizeText,
  w: sizeText,
  d: sizeText,
  tol: sizeText,
  customer: string,
  style: sizeText,
  archived: boolean,
});

export const Route = createFileRoute("/_staff/specs/by-size")({
  validateSearch: bySizeSearch,
  component: BySizePage,
});

/**
 * Inches as typed by staff, to sixteenths: "18", "18.3125", "18 5/16", "18-5/16", "5/16".
 * Null when it doesn't read as a non-negative size.
 */
function parseInches(input: string | number | undefined): number | null {
  const value = input === undefined ? undefined : String(input).trim();
  if (!value) return null;
  const mixed = value.match(/^(\d+)(?:[\s-]+(\d+)\/(\d+))?"?$/);
  const fraction = value.match(/^(\d+)\/(\d+)"?$/);
  const decimal = value.match(/^(\d*\.\d+|\d+\.?)"?$/);
  let result: number | null = null;
  if (fraction) {
    const den = Number(fraction[2]);
    result = den > 0 ? Number(fraction[1]) / den : null;
  } else if (mixed) {
    const den = mixed[3] ? Number(mixed[3]) : 1;
    result = den > 0 ? Number(mixed[1]) + (mixed[2] ? Number(mixed[2]) / den : 0) : null;
  } else if (decimal) {
    result = Number(decimal[1]);
  }
  return result === null || !Number.isFinite(result) ? null : Math.round(result * 16);
}

const columns: ReadonlyArray<Column<SpecSizeMatch>> = [
  {
    header: "Difference",
    cell: (m) => inches(m.difference16ths),
    numeric: true,
    sort: (m) => m.difference16ths,
  },
  {
    header: "Item",
    cell: (m) => <SpecLink specNo={m.spec.specNo} />,
    sort: (m) => m.spec.specNo,
  },
  {
    header: "Customer",
    cell: (m) => <CustomerLink code={m.spec.customerCode} />,
    sort: (m) => m.spec.customerCode,
  },
  {
    header: "Customer ref",
    priority: 1,
    cell: (m) => <OneLine>{m.spec.customerRef}</OneLine>,
    sort: (m) => m.spec.customerRef,
  },
  {
    header: "Description",
    cell: (m) => <OneLine fill>{m.spec.description}</OneLine>,
    className: fillColumn,
    sort: (m) => m.spec.description,
  },
  { header: "Style", cell: (m) => text(m.spec.styleNo), sort: (m) => m.spec.styleNo },
  {
    header: "Board",
    cell: (m) => (
      <span data-whole="">
        <BoardCell grade={m.spec.grade} flute={m.spec.fluteCode} />
      </span>
    ),
    sort: (m) => `${m.spec.fluteCode ?? ""} ${m.spec.grade ?? ""}`.trim(),
  },
  {
    header: "Size (L × W × D)",
    cell: (m) => (
      <span data-whole="">{size(m.spec.length16ths, m.spec.width16ths, m.spec.depth16ths)}</span>
    ),
  },
  {
    header: "Status",
    cell: (m) => <StatusBadge kind="spec" status={m.spec.status} />,
    sort: (m) => m.spec.status,
  },
  {
    header: "Alt ref",
    cell: (m) => <OneLine>{m.spec.altRef}</OneLine>,
    priority: 2,
    sort: (m) => m.spec.altRef,
  },
  {
    header: "Stock",
    cell: (m) => (m.spec.stock > 0 ? qty(m.spec.stock) : text(null)),
    numeric: true,
    priority: 2,
    sort: (m) => m.spec.stock,
  },
  {
    header: "Created",
    cell: (m) => formatDate(m.spec.createdAt),
    priority: 3,
    sort: (m) => m.spec.createdAt.getTime(),
  },
];

const quoteColumns: ReadonlyArray<Column<QuoteSizeMatch>> = [
  {
    header: "Difference",
    cell: (m) => inches(m.difference16ths),
    numeric: true,
    sort: (m) => m.difference16ths,
  },
  {
    header: "Quote",
    cell: (m) => <QuoteLink quoteNo={m.quoteNo}>{m.reference}</QuoteLink>,
    sort: (m) => m.reference,
  },
  {
    header: "Customer",
    cell: (m) => (m.customerCode ? <CustomerLink code={m.customerCode} /> : text(null)),
    sort: (m) => m.customerCode,
  },
  {
    header: "Your ref",
    cell: (m) => <OneLine>{m.yourRef}</OneLine>,
    priority: 2,
    sort: (m) => m.yourRef,
  },
  // The title staff gave it, then what the quote worked out: the style and the board.
  {
    header: "Title",
    cell: (m) => <OneLine fill>{m.title}</OneLine>,
    className: fillColumn,
    sort: (m) => m.title,
  },
  {
    header: "Description",
    cell: (m) => <OneLine className="max-w-56">{m.description}</OneLine>,
    priority: 1,
    sort: (m) => m.description,
  },
  {
    header: "Type",
    cell: (m) => quoteTypeTitle(m.quoteType),
    priority: 3,
    sort: (m) => quoteTypeTitle(m.quoteType),
  },
  {
    header: "Size (L × W × D)",
    cell: (m) => <span data-whole="">{size(m.length16ths, m.width16ths, m.depth16ths)}</span>,
  },
  {
    header: "Status",
    cell: (m) => <StatusBadge kind="quote" status={m.status} />,
    sort: (m) => m.status,
  },
  { header: "Quote date", cell: (m) => date(m.quoteDate), priority: 3, sort: (m) => m.quoteDate },
];

/** One of the two lists of matches, named so each can be found on its own. */
function MatchList({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="space-y-2">
      <h3 id={id} className="font-medium text-sm">
        {title}
      </h3>
      {children}
    </section>
  );
}

function SizeInput({
  label,
  placeholder = "18.3125",
  value,
  onChange,
}: {
  label: string;
  placeholder?: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const id = useId();
  const invalid = value.trim() !== "" && parseInches(value) === null;
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        className="w-32"
        placeholder={placeholder}
        value={value}
        aria-invalid={invalid}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}

/** Each style once (a style is set up per flute), with the one in the link even if it is gone. */
function useStyleOptions(chosen: string | undefined): ReadonlyArray<readonly [string, string]> {
  const result = useAtomValue(stylesAtom({ includeRetired: true }));
  const styles = AsyncResult.isSuccess(result) ? result.value : undefined;
  return useMemo(() => {
    const byNo = new Map<string, string>();
    for (const s of styles ?? []) {
      if (!byNo.has(s.styleNo)) {
        byNo.set(s.styleNo, s.description ? `${s.styleNo} · ${s.description}` : s.styleNo);
      }
    }
    if (chosen !== undefined && !byNo.has(chosen)) byNo.set(chosen, chosen);
    return [...byNo].sort(([a], [b]) => a.localeCompare(b, "en", { numeric: true }));
  }, [styles, chosen]);
}

function BySizePage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });

  const l = parseInches(search.l);
  const w = parseInches(search.w);
  const d = parseInches(search.d);
  const tolerance = parseInches(search.tol);
  const styles = useStyleOptions(search.style);

  return (
    <Page
      tabs={<ItemTabs current="size" />}
      title="Search items by size"
      description="Items and quotes of any customer close to a size. Type inches as decimals, like 18.3125. Fractions, like 18 5/16, work too."
    >
      <Section
        title="Size"
        description={
          `Finds items, and quotes not yet made into items, whose length, width and depth are ` +
          `each within the tolerance of the size you type, closest first. Left blank, the ` +
          `tolerance is ${DEFAULT_TOLERANCE} inch: 8 × 6 × 3 finds 8 × 6.75 × 3, but not ` +
          `8 × 8 × 3. Type 0 for an exact match.`
        }
      >
        <div className="space-y-4">
          <FilterBar>
            <SizeInput
              label="Length"
              value={search.l ?? ""}
              onChange={(v) => setSearch({ l: v || undefined })}
            />
            <SizeInput
              label="Width"
              value={search.w ?? ""}
              onChange={(v) => setSearch({ w: v || undefined })}
            />
            <SizeInput
              label="Depth"
              value={search.d ?? ""}
              onChange={(v) => setSearch({ d: v || undefined })}
            />
            <SizeInput
              label={`Tolerance (default ${DEFAULT_TOLERANCE})`}
              placeholder={DEFAULT_TOLERANCE}
              value={search.tol ?? ""}
              onChange={(v) => setSearch({ tol: v || undefined })}
            />
            <SearchFilter
              label="Customer code"
              className="grid w-full gap-1.5 sm:w-40"
              value={search.customer ?? ""}
              onChange={(customer) => setSearch({ customer: customer || undefined })}
            />
            <SelectFilter
              label="Style"
              allLabel="Any style"
              value={search.style}
              options={styles}
              onChange={(style) => setSearch({ style })}
            />
            <CheckboxFilter
              label="Include archived"
              checked={search.archived ?? false}
              onChange={(archived) => setSearch({ archived: archived || undefined })}
            />
          </FilterBar>
          {l === null || w === null || d === null ? (
            <p className="text-muted-foreground text-sm">
              Enter a length, width and depth to search.
            </p>
          ) : (
            <Matches
              l={l}
              w={w}
              d={d}
              tolerance={tolerance}
              customer={search.customer}
              style={search.style}
              archived={search.archived ?? false}
            />
          )}
        </div>
      </Section>
    </Page>
  );
}

function Matches({
  l,
  w,
  d,
  tolerance,
  customer,
  style,
  archived,
}: {
  l: number;
  w: number;
  d: number;
  tolerance: number | null;
  customer: string | undefined;
  style: string | undefined;
  archived: boolean;
}) {
  const items = pagedQuery(
    "pageSpecsBySize",
    {
      length16ths: l,
      width16ths: w,
      depth16ths: d,
      ...(tolerance !== null ? { tolerance16ths: tolerance } : {}),
      ...(customer ? { customerCode: typedCustomerCode(customer) } : {}),
      ...(style ? { styleNo: style } : {}),
      ...(archived ? { includeArchived: true } : {}),
    },
    { rowKey: (m) => m.spec.specNo },
  );
  // Quotes are the office's: the shop floor, the warehouse and outside designers see items only.
  const seesQuotes = useAccess().canCall("pageQuotesBySize");
  return (
    <CustomerCodeQuery customer={customer}>
      <div className="space-y-6">
        <MatchList title="Items">
          <PagedView query={items} noun="items" auto={false}>
            {(rows) => (
              <DataTable
                rows={rows}
                columns={columns}
                rowKey={(m) => m.spec.specNo}
                empty="No items within the tolerance."
              />
            )}
          </PagedView>
        </MatchList>
        {seesQuotes && (
          <MatchList title="Quotes not yet made into items">
            {style ? (
              <p className="text-muted-foreground text-sm">
                A quote has no item style until it is made into an item. Choose “Any style” to see
                quotes too.
              </p>
            ) : (
              <QuoteMatches l={l} w={w} d={d} tolerance={tolerance} customer={customer} />
            )}
          </MatchList>
        )}
      </div>
    </CustomerCodeQuery>
  );
}

function QuoteMatches({
  l,
  w,
  d,
  tolerance,
  customer,
}: {
  l: number;
  w: number;
  d: number;
  tolerance: number | null;
  customer: string | undefined;
}) {
  const quotes = pagedQuery(
    "pageQuotesBySize",
    {
      length16ths: l,
      width16ths: w,
      depth16ths: d,
      ...(tolerance !== null ? { tolerance16ths: tolerance } : {}),
      ...(customer ? { customerCode: typedCustomerCode(customer) } : {}),
    },
    { rowKey: (m) => String(m.quoteNo) },
  );
  return (
    <PagedView query={quotes} noun="quotes">
      {(rows) => (
        <DataTable
          rows={rows}
          columns={quoteColumns}
          rowKey={(m) => String(m.quoteNo)}
          empty="No quotes within the tolerance."
        />
      )}
    </PagedView>
  );
}
