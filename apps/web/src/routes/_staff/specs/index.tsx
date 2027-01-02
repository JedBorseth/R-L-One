import { useAtomValue } from "@effect/atom-react";
import {
  canViewOriginalQuotes,
  type SpecStatus,
  type SpecSummary,
  specSorts,
  typedSize,
} from "@rl-one/domain";
import { itemNumber } from "@rl-one/domain/literals";
import { ClientOnly, createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ArrowUpRightIcon, RulerIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { AiUncheckedBadge } from "@/components/app/ai-conversion";
import { Code, EmptyMessage, Page, PageHeader, Panel } from "@/components/app/page";
import { RecordNav } from "@/components/app/record-nav";
import { titled } from "@/components/customers/record-table";
import {
  DataTable,
  DataTableSkeleton,
  DataTableToolbar,
  useDataTable,
} from "@/components/data-table/data-table";
import { ExportCsvButton } from "@/components/data-table/export-csv-button";
import { createDataTableColumns } from "@/components/data-table/features";

import { ListHead } from "@/components/data-table/frozen";
import { DataTableLoadMore, useServerListQuery } from "@/components/data-table/infinite";
import { type TableSearch, tableSearch } from "@/components/data-table/url-state";
import { CheckboxFilter } from "@/components/filters";
import { ItemFlags } from "@/components/item-flags";
import { fillColumn, OneLine } from "@/components/one-line";
import { NameAndCode } from "@/components/purchasing/cells";
import { ItemTabs } from "@/components/specs/item-tabs";
import { NewSpecButton } from "@/components/specs/new-spec-dialog";
import { SpecAiConversion } from "@/components/specs/spec-ai-conversion";
import {
  QtyBreaks,
  RouteSteps,
  SectionTitle,
  SpecFacts,
  SpecSize,
  VersionList,
} from "@/components/specs/spec-detail";
import { SpecEditButton } from "@/components/specs/spec-edit-button";
import {
  BoardCell,
  formatDimensions,
  SpecStatusBadge,
  specStatusOptions,
} from "@/components/specs/spec-format";
import {
  ArchiveOldSpecsButton,
  DeleteSpecsButton,
  RestoreSpecButton,
} from "@/components/specs/spec-housekeeping";
import { OutdatedNotice, useCanEditDesign } from "@/components/specs/spec-in-place";
import { specReadiness } from "@/components/specs/spec-readiness";
import { SpecOrderButton, SpecStatusActions } from "@/components/specs/spec-status-actions";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAccess } from "@/lib/access";
import { describeCause } from "@/lib/errors";
import { formatDate, formatMoneyWhole, formatNumber } from "@/lib/format";
import { type PagedPayload, useInfiniteList } from "@/lib/paged-list";
import { useRememberRecordList } from "@/lib/record-list";
import { itemNo, onlyParams } from "@/lib/search-params";
import { specCataloguePaging, specQuery } from "@/rpc/specs";

interface SpecsSearch extends TableSearch {
  readonly spec?: string;
  readonly archived?: true;
  /** `awaiting`: only specs waiting for approval (pending or unapproved), the dashboard's queue. */
  readonly status?: "awaiting";
  /** Only specs with finished stock on hand (OrderlineBOX "Specs With Stock"). */
  readonly stocked?: true;
  readonly ai?: true;
  /** Only items converted by AI without their original quote files: to attach by hand. */
  readonly noquote?: true;
}

type Tick = "archived" | "stocked" | "ai" | "noquote";

export const Route = createFileRoute("/_staff/specs/")({
  validateSearch: onlyParams((search: Record<string, unknown>): SpecsSearch => {
    const spec = itemNo(search.spec);
    const ticked = (key: Tick) =>
      search[key] === true || search[key] === "true" ? { [key]: true } : {};
    return {
      ...tableSearch(search),
      ...(spec ? { spec } : {}),
      ...ticked("archived"),
      ...(search.status === "awaiting" ? { status: "awaiting" as const } : {}),
      ...ticked("stocked"),
      ...ticked("ai"),
      ...ticked("noquote"),
    };
  }),
  component: SpecsPage,
});

function SpecsPage() {
  return (
    <Page>
      <ItemTabs current="list" />
      <PageHeader
        title="Items"
        description="Every box design on file: its size, board, route and price breaks."
        actions={
          <ClientOnly>
            <ArchiveOldSpecsButton />
            <DeleteSpecsButton />
            <NewSpecButton />
          </ClientOnly>
        }
      />
      <ClientOnly
        fallback={
          <Panel>
            <DataTableSkeleton columns={7} />
          </Panel>
        }
      >
        <SpecCatalogue />
      </ClientOnly>
    </Page>
  );
}

const columnHelper = createDataTableColumns<SpecSummary>();

const none = <span className="text-muted-foreground/50">—</span>;
const figure = (text: string) => <span className="tabular">{text}</span>;

const columns = columnHelper.columns([
  columnHelper.accessor("specNo", {
    cell: (info) => (
      <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
        <Code>{itemNumber(info.getValue(), info.row.original.versionNo)}</Code>
        <ItemFlags ids={info.row.original.flagIds} />
      </span>
    ),
    ...titled("Item"),
  }),
  columnHelper.accessor("customerName", {
    id: "customer",
    cell: (info) => <NameAndCode name={info.getValue()} code={info.row.original.customerCode} />,
    filterFn: "oneOf",
    ...titled("Customer", { facet: {} }),
  }),
  columnHelper.accessor("customerRef", {
    cell: (info) => <OneLine>{info.getValue()}</OneLine>,
    ...titled("Customer ref", { priority: 2 }),
  }),
  columnHelper.accessor("description", {
    cell: (info) => <OneLine fill>{info.getValue()}</OneLine>,
    ...titled("Description", { cellClassName: fillColumn }),
  }),
  columnHelper.accessor((row) => row.styleNo ?? "", {
    id: "style",
    cell: (info) => (info.getValue() ? <Code>{info.getValue()}</Code> : none),
    filterFn: "oneOf",
    ...titled("Style", { priority: 1, facet: {} }),
  }),
  columnHelper.accessor((row) => row.fluteCode ?? "", {
    id: "flute",
    cell: (info) => <BoardCell grade={info.row.original.grade} flute={info.getValue()} />,
    filterFn: "oneOf",
    ...titled("Board", { priority: 0, label: "Flute", facet: {} }),
  }),
  columnHelper.accessor((row) => row.length16ths * 1e6 + row.width16ths * 1e3 + row.depth16ths, {
    id: "size",
    cell: ({ row: { original: r } }) =>
      figure(formatDimensions(r.length16ths, r.width16ths, r.depth16ths)),
    enableGlobalFilter: false,
    ...titled("Size (L × W × D)", { label: "Size" }),
  }),
  columnHelper.accessor((row) => row.blankLength16ths * 1e3 + row.blankWidth16ths, {
    id: "blank",
    cell: ({ row: { original: r } }) =>
      r.blankLength16ths > 0 || r.blankWidth16ths > 0
        ? figure(formatDimensions(r.blankLength16ths, r.blankWidth16ths, 0))
        : none,
    enableGlobalFilter: false,
    ...titled("Blank (L × W)", { label: "Blank size" }),
  }),
  columnHelper.accessor("stock", {
    cell: (info) => (info.getValue() > 0 ? figure(formatNumber(info.getValue())) : none),
    enableGlobalFilter: false,
    ...titled("Stock", { align: "right" }),
  }),
  columnHelper.accessor("status", {
    cell: (info) => (
      <div className="flex items-center gap-1.5">
        <SpecStatusBadge status={info.getValue()} />
        {info.row.original.aiUnreviewed && <AiUncheckedBadge />}
      </div>
    ),
    filterFn: "oneOf",
    ...titled("Status", { facet: { options: specStatusOptions } }),
  }),
  columnHelper.accessor((row) => row.potentialValue ?? -1, {
    id: "potentialValue",
    cell: ({ row: { original: r } }) =>
      r.potentialValue === null ? none : figure(formatMoneyWhole(r.potentialValue)),
    enableGlobalFilter: false,
    ...titled("Potential / yr", { priority: 3, label: "Potential value", align: "right" }),
  }),
  columnHelper.accessor((row) => row.createdAt.getTime(), {
    id: "created",
    cell: (info) => (
      <span className="text-muted-foreground tabular">
        {formatDate(info.row.original.createdAt)}
      </span>
    ),
    enableGlobalFilter: false,
    ...titled("Created", { priority: 3, align: "right" }),
  }),
]);

const serverSorts: ReadonlyArray<string> = specSorts;

function SpecCatalogue() {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const tick = (key: Tick, on: boolean) =>
    navigate({
      search: ({ [key]: _, ...s }) => (on ? { ...s, [key]: true } : s),
      replace: true,
    });
  const archived = search.archived === true;
  const stocked = search.stocked === true;
  const aiOnly = search.ai === true;
  const access = useAccess();
  const seesOriginals = canViewOriginalQuotes(access.can);
  const noQuote = seesOriginals && search.noquote === true;
  // The blank size is for the approval queue (OrderlineBOX Approve Prices, PCKt015).
  const startFilters =
    search.status === "awaiting" ? [{ id: "status", value: ["pending", "unapproved"] }] : [];
  const query = useServerListQuery({ columnFilters: startFilters });
  const payload = useMemo((): PagedPayload<"pageSpecs"> => {
    const { status } = query.filters;
    return {
      archived,
      ...(stocked ? { stockedOnly: true } : {}),
      ...(aiOnly ? { aiUnreviewed: true } : {}),
      ...(noQuote ? { noOriginalQuote: true } : {}),
      ...(query.search ? { search: query.search } : {}),
      ...(status ? { statuses: status as ReadonlyArray<SpecStatus> } : {}),
      ...(query.sort && serverSorts.includes(query.sort.by)
        ? { sort: query.sort as { by: (typeof specSorts)[number]; desc: boolean } }
        : {}),
    };
  }, [archived, stocked, aiOnly, noQuote, query]);
  useRememberRecordList("pageSpecs", payload);
  const list = useInfiniteList("pageSpecs", payload, specCataloguePaging);
  const { result, rows } = list;
  // The potential value a year is a selling value: blank from the server without `prices.view`.
  const showPrices = access.can("prices.view");
  const table = useDataTable({
    urlState: true,
    server: { sorts: serverSorts, list },
    data: rows,
    columns,
    getRowId: (r) => r.specNo,
    initialState: {
      columnVisibility: { potentialValue: showPrices, blank: search.status === "awaiting" },
      columnFilters: startFilters,
    },
  });
  // A size typed in the search, for the search by size: a near one may be on file.
  const typed = query.search ? typedSize(query.search) : null;
  const sizeLink = typed && {
    l: String(typed.length / 16),
    w: String(typed.width / 16),
    ...(typed.depth === null ? {} : { d: String(typed.depth / 16) }),
  };
  const filtered =
    query.search !== undefined || Object.keys(query.filters).length > 0 || aiOnly || noQuote;
  const openSummary = rows?.find((r) => r.specNo === search.spec);

  return (
    <>
      <Panel contentClassName="space-y-4">
        <ListHead className="space-y-3">
          <div className="flex flex-wrap items-center gap-4">
            <Tabs
              value={archived ? "archived" : "current"}
              onValueChange={(v) => tick("archived", v === "archived")}
            >
              <TabsList className="h-8">
                <TabsTrigger value="current" className="px-3 text-[13px]">
                  Current
                </TabsTrigger>
                <TabsTrigger value="archived" className="px-3 text-[13px]">
                  Archived
                </TabsTrigger>
              </TabsList>
            </Tabs>
            <CheckboxFilter
              label="With stock only"
              checked={stocked}
              onChange={(checked) => tick("stocked", checked)}
            />
            <CheckboxFilter
              label="AI, not checked"
              checked={aiOnly}
              onChange={(checked) => tick("ai", checked)}
            />
            {seesOriginals && (
              <CheckboxFilter
                label="No original quote"
                checked={noQuote}
                onChange={(checked) => tick("noquote", checked)}
              />
            )}
          </div>
          <DataTableToolbar
            table={table}
            searchPlaceholder="Search items, customers, customer refs…"
          >
            <ExportCsvButton
              table={table}
              columns={async () =>
                (await import("@/components/exports/list-columns")).specCsvColumns
              }
              filename="items"
              fetchAll={list.fetchAll}
            />
          </DataTableToolbar>
        </ListHead>
        {AsyncResult.builder(result)
          .onInitial(() => <DataTableSkeleton columns={7} />)
          .onFailure((cause) => (
            <EmptyMessage
              icon={RulerIcon}
              title="Couldn't load items"
              description={describeCause(cause)}
            />
          ))
          .onSuccess(() => (
            <>
              <DataTable
                table={table}
                getRowLink={(row) => ({
                  to: "/specs",
                  search: { ...search, spec: row.specNo },
                })}
                emptyState={
                  <EmptyMessage
                    icon={RulerIcon}
                    title={
                      filtered ? "No items match" : archived ? "Nothing archived" : "No items yet"
                    }
                    description={
                      filtered
                        ? "Try another search or clear the filters."
                        : archived
                          ? "Archived items show here."
                          : "Items are created from a quote."
                    }
                    action={
                      // An old quote is found among the quotes until it is made into an item.
                      query.search && (
                        <div className="flex flex-wrap justify-center gap-2">
                          {sizeLink && (
                            <Button asChild size="sm">
                              <Link to="/specs/by-size" search={sizeLink}>
                                Look for sizes close to it
                              </Link>
                            </Button>
                          )}
                          {access.canCall("pageQuotes") && (
                            <Button asChild variant="outline" size="sm">
                              <Link to="/quotes" search={{ q: query.search }}>
                                Look for it in quotes
                              </Link>
                            </Button>
                          )}
                        </div>
                      )
                    }
                  />
                }
              />
              <DataTableLoadMore list={list} noun="items" />
            </>
          ))
          .render()}
      </Panel>
      <Sheet
        open={search.spec !== undefined}
        onOpenChange={(open) => {
          if (!open) navigate({ search: ({ spec: _, ...s }) => s });
        }}
      >
        <SheetContent className="w-full gap-0 overflow-y-auto sm:max-w-xl">
          {search.spec !== undefined && (
            <>
              {/* Outside the item, so the steps stay put while the next one loads. */}
              <div className="absolute top-3 right-11">
                <RecordNav
                  list="pageSpecs"
                  current={search.spec}
                  link={(spec) => ({
                    to: "/specs",
                    search: { ...search, spec },
                    replace: true,
                    resetScroll: false,
                  })}
                />
              </div>
              <SpecQuickLook key={search.spec} specNo={search.spec} summary={openSummary} />
            </>
          )}
        </SheetContent>
      </Sheet>
    </>
  );
}

function SpecQuickLook({
  specNo,
  summary: listed,
}: {
  readonly specNo: string;
  readonly summary: SpecSummary | undefined;
}) {
  // Approving an item takes it off a list filtered to those waiting: keep the row it had.
  const [summary, setSummary] = useState(listed);
  if (listed !== undefined && listed !== summary) setSummary(listed);
  const [version, setVersion] = useState<number | undefined>(undefined);
  const result = useAtomValue(specQuery(specNo, version));
  const showPrices = useAccess().can("prices.view");
  const canEditDesign = useCanEditDesign();
  const head = (state: string) => (
    <SheetHeader className="border-b p-5">
      <SheetTitle className="font-mono">{specNo}</SheetTitle>
      <SheetDescription>{state}</SheetDescription>
    </SheetHeader>
  );

  return AsyncResult.builder(result)
    .onInitial(() => (
      <>
        {head("Loading…")}
        <div className="space-y-4 p-5">
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-32 w-full" />
          <Skeleton className="h-40 w-full" />
        </div>
      </>
    ))
    .onFailure((cause) => (
      <>
        {head("Not available")}
        <EmptyMessage
          icon={RulerIcon}
          title={`Item ${specNo} couldn't be loaded`}
          description={describeCause(cause)}
        />
      </>
    ))
    .onSuccess((spec) => (
      <>
        <SheetHeader className="space-y-1 border-b p-5">
          <div className="flex flex-wrap items-center gap-2.5 pr-40">
            <SheetTitle className="font-mono text-lg tracking-tight">
              {itemNumber(spec.specNo, spec.versionNo)}
            </SheetTitle>
            {spec.versionNo !== spec.latestVersion && (
              <span className="text-muted-foreground font-mono text-xs">
                latest {itemNumber(spec.specNo, spec.latestVersion)}
              </span>
            )}
            <SpecStatusBadge status={spec.status} />
          </div>
          <SheetDescription className="text-foreground text-sm">
            {spec.description || "No description"}
          </SheetDescription>
          <div className="text-muted-foreground flex items-baseline gap-2 text-xs">
            <span>{spec.customerName}</span>
            <Code className="text-muted-foreground text-[11px]">{spec.customerCode}</Code>
          </div>
          <div className="flex flex-wrap gap-2 pt-2 empty:hidden">
            <SpecStatusActions
              spec={spec}
              checks={specReadiness(spec, { seesPrices: showPrices })}
            />
            {canEditDesign(spec) && <SpecEditButton spec={spec} />}
            <SpecOrderButton spec={spec} />
          </div>
        </SheetHeader>
        <div className="space-y-6 p-5">
          <OutdatedNotice spec={spec} part="costing" />
          <OutdatedNotice spec={spec} part="route" />
          <SpecAiConversion spec={spec} />
          <SpecSize spec={spec} />
          <SpecFacts spec={spec} summary={summary} />
          <Separator />
          <section>
            <SectionTitle>{showPrices ? "Price breaks" : "Quantity breaks"}</SectionTitle>
            <QtyBreaks spec={spec} />
          </section>
          <section>
            <SectionTitle>Route</SectionTitle>
            <RouteSteps route={spec.route} />
          </section>
          <section>
            <SectionTitle>Versions</SectionTitle>
            <VersionList
              specNo={spec.specNo}
              versions={spec.versions}
              current={spec.versionNo}
              onSelect={setVersion}
            />
          </section>
        </div>
        <SheetFooter className="bg-background/90 sticky bottom-0 mt-auto border-t p-4 backdrop-blur">
          {spec.archived && <RestoreSpecButton specNo={spec.specNo} />}
          <Button asChild>
            <Link to="/specs/$specNo" params={{ specNo: spec.specNo }}>
              Open full item
              <ArrowUpRightIcon />
            </Link>
          </Button>
        </SheetFooter>
      </>
    ))
    .render();
}
