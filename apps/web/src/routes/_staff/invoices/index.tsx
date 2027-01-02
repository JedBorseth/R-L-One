import { useAtomValue } from "@effect/atom-react";
import type { InvoiceRegisterSummary, InvoiceSummary, IsoDate } from "@rl-one/domain";
import { ClientOnly, createFileRoute, Link } from "@tanstack/react-router";
import type * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type * as Atom from "effect/reactivity/Atom";
import {
  BookCheckIcon,
  CircleAlertIcon,
  FileMinusIcon,
  FilePlusIcon,
  type LucideIcon,
  PrinterIcon,
  ReceiptTextIcon,
  SendIcon,
  TrendingUpIcon,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { EmptyMessage, Page, PageHeader, Panel, StatCard } from "@/components/app/page";
import { PageFigures } from "@/components/app/page-figures";
import { StackedColumnChart } from "@/components/charts/charts";
import { Sparkline } from "@/components/charts/sparkline";
import {
  DataTable,
  DataTableSkeleton,
  DataTableToolbar,
  useRowsAtATime,
} from "@/components/data-table/data-table";
import { ExportCsvButton } from "@/components/data-table/export-csv-button";
import { ListHead } from "@/components/data-table/frozen";
import { DataTableScrollRows } from "@/components/data-table/infinite";
import { DateInput } from "@/components/date-input";
import { useMayEmail } from "@/components/email/email-access";
import { SetupGaps } from "@/components/finance/setup-gaps";
import { BilledNotShippedPanel } from "@/components/invoices/billed-not-shipped";
import { InvoiceBatchBar } from "@/components/invoices/invoice-batch";
import { computeInvoiceStats, type InvoiceStats } from "@/components/invoices/invoice-stats";
import { asDataTable, useInvoiceTable } from "@/components/invoices/invoice-table";
import { positive } from "@/components/invoices/print-search";
import { OrderLink, PartLink } from "@/components/links";
import { PeriodFilter } from "@/components/period-filter";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useAccess } from "@/lib/access";
import { useCompactView } from "@/lib/compact-view";
import { describeCause } from "@/lib/errors";
import {
  formatDate,
  formatInteger,
  formatMoney,
  formatMoneyCompact,
  formatMonthYear,
  formatPercent,
  IN_CAD_NOTE,
  monthKey,
} from "@/lib/format";
import { openedLater } from "@/lib/preloadable";
import { day, literal, onlyParams } from "@/lib/search-params";
import { useToday } from "@/lib/today";
import { cn } from "@/lib/utils";
import { queryIf } from "@/rpc/allowed";
import {
  datedInvoicesQuery,
  invoiceRegisterAtom,
  invoiceSummaryAtom,
  partInvoicesQuery,
} from "@/rpc/invoices";
import { orderInvoicesQuery } from "@/rpc/orders";
import { partDetailAtom } from "@/rpc/stock";

const CreditOnAccountDialog = openedLater(() =>
  import("@/components/invoices/credit-on-account-dialog").then((m) => m.CreditOnAccountDialog),
);
const InvoiceSheet = openedLater(() =>
  import("@/components/invoices/invoice-sheet").then((m) => m.InvoiceSheet),
);
const ManualInvoiceDialog = openedLater(() =>
  import("@/components/invoices/manual-invoice-dialog").then((m) => m.ManualInvoiceDialog),
);

const viewNames = ["all", "issue", "unsent", "post", "posted", "corrected"] as const;
type View = (typeof viewNames)[number];

/** The register's tabs; each one's `empty` is the title and text it shows with nothing in it. */
const views: Record<
  View,
  {
    readonly label: string;
    readonly has: (invoice: InvoiceSummary) => boolean;
    readonly empty: readonly [title: string, description: string];
  }
> = {
  all: {
    label: "All",
    has: () => true,
    empty: ["No invoices match", "Nothing in this view yet."],
  },
  issue: {
    label: "To issue",
    has: (r) => r.status === "pending",
    empty: ["Nothing waiting to issue", "Accounting is all caught up."],
  },
  /** Issued, and nobody has marked it sent to the customer. */
  unsent: {
    label: "Not sent",
    has: (r) => r.notSent,
    empty: [
      "Everything issued is marked sent",
      "An issued invoice or credit note shows here until it is emailed from RL One or marked sent.",
    ],
  },
  post: {
    label: "Awaiting posting",
    has: (r) => r.status === "issued",
    empty: ["Nothing waiting for QuickBooks", "Accounting is all caught up."],
  },
  posted: {
    label: "Posted",
    has: (r) => r.status === "posted",
    empty: ["No invoices match", "Nothing in this view yet."],
  },
  /** Accounting was given these before they were amended or voided. */
  corrected: {
    label: "Corrected since export",
    has: (r) => r.changedSinceExport,
    empty: [
      "Nothing to correct in QuickBooks",
      "An invoice or credit note shows here when it is amended or voided after accounting was given it.",
    ],
  },
};

interface InvoicesSearch {
  readonly view?: View;
  readonly invoice?: number;
  /** Only this sales order's invoices and credit notes, whenever they were raised. */
  readonly order?: number;
  /** Only invoices and credit notes with a line for this part (its id), whenever raised. */
  readonly part?: number;
  /** Every invoice dated from/to these days, however long ago, in place of the last 12 months. */
  readonly from?: string;
  readonly to?: string;
}

export const Route = createFileRoute("/_staff/invoices/")({
  validateSearch: onlyParams((search: Record<string, unknown>): InvoicesSearch => {
    const invoice = positive(search.invoice);
    const order = positive(search.order);
    const part = positive(search.part);
    const view = literal(viewNames)(search.view);
    const from = day(search.from);
    const to = day(search.to);
    return {
      // One or the other: an order's invoices win.
      ...(order ? { order } : part ? { part } : {}),
      ...(view && view !== "all" ? { view } : {}),
      ...(from ? { from } : {}),
      ...(to ? { to } : {}),
      ...(invoice ? { invoice } : {}),
    };
  }),
  component: InvoicesPage,
});

function InvoicesPage() {
  const { invoice } = Route.useSearch();
  const navigate = Route.useNavigate();
  const openInvoice = (invoiceNo: number | undefined) =>
    navigate({
      search: ({ invoice: _open, ...rest }) =>
        invoiceNo === undefined ? rest : { ...rest, invoice: invoiceNo },
      // Opening one from the list is a step Back undoes; another one, or closing it, is not.
      replace: invoice !== undefined,
    });
  const [creating, setCreating] = useState<"invoice" | "credit" | null>(null);
  const creates = (kind: "invoice" | "credit") => ({
    open: creating === kind,
    onOpenChange: (open: boolean) => setCreating(open ? kind : null),
    onCreated: (no: number) => {
      setCreating(null);
      openInvoice(no);
    },
  });
  const { can, canCall } = useAccess();
  const canCreate = canCall("createManualInvoice");
  const canCredit = canCall("createCreditOnAccount");

  return (
    <Page>
      <PageHeader
        title="Invoices"
        description="Invoices and credit notes, and what accounting still has to issue or post to QuickBooks."
        actions={
          <div className="flex flex-wrap gap-2">
            {can("prices.view") && (
              <Button variant="outline" asChild>
                <Link to="/invoices/print">
                  <PrinterIcon />
                  Print a range
                </Link>
              </Button>
            )}
            {canCredit && (
              <Button variant="outline" onClick={() => setCreating("credit")}>
                <FileMinusIcon />
                New credit on account
              </Button>
            )}
            {canCreate && (
              <Button onClick={() => setCreating("invoice")}>
                <FilePlusIcon />
                New manual invoice
              </Button>
            )}
          </div>
        }
      />
      <ClientOnly fallback={<RegisterLoading />}>
        {canCreate && <ManualInvoiceDialog {...creates("invoice")} />}
        {canCredit && <CreditOnAccountDialog {...creates("credit")} />}
        <Register />
        <InvoiceSheet
          invoiceNo={invoice}
          onOpenInvoice={openInvoice}
          onClose={() => openInvoice(undefined)}
        />
      </ClientOnly>
    </Page>
  );
}

/**
 * The figures and the list load side by side: the tiles and charts come from a small
 * summary, so they show without waiting for every row of the register.
 */
function Register() {
  const today = useToday();
  return (
    <>
      <SetupGaps show={["gst", "howToPay", "incomeAccounts", "calendar"]} />
      <PageFigures page="/invoices">
        <RegisterFigures today={today} />
      </PageFigures>
      <BilledNotShippedPanel />
      <RegisterRows today={today} />
    </>
  );
}

const Failed = ({
  what,
  cause,
}: {
  readonly what: string;
  readonly cause: Cause.Cause<unknown>;
}) => (
  <Panel>
    <EmptyMessage
      icon={CircleAlertIcon}
      title={`Couldn't load ${what}`}
      description={describeCause(cause)}
    />
  </Panel>
);

function RegisterFigures({ today }: { readonly today: string }) {
  return AsyncResult.builder(useAtomValue(invoiceSummaryAtom(today)))
    .onInitial(() => <FiguresLoading />)
    .onFailure((cause) => <Failed what="the invoice figures" cause={cause} />)
    .onSuccess((summary) => <FiguresView summary={summary} today={today} />)
    .render();
}

function FiguresView({
  summary,
  today,
}: {
  readonly summary: InvoiceRegisterSummary;
  readonly today: string;
}) {
  const prices = useAccess().can("prices.view");
  const stats = useMemo(() => computeInvoiceStats(summary), [summary]);
  return (
    <>
      <StatTiles stats={stats} today={today} prices={prices} />
      {/* Every figure here is a selling value: staff without prices.view get none. */}
      {prices && (
        <div className="grid gap-6 lg:grid-cols-3">
          <MonthlyChart stats={stats} className="lg:col-span-2" />
          <MonthBreakdown byType={summary.thisMonthByType} today={today} />
        </div>
      )}
    </>
  );
}

/** One order's invoices, one part's, those between two dates, or the last 12 months' and open. */
function RegisterRows({ today }: { readonly today: string }) {
  const { order, part, from, to } = Route.useSearch();
  if (order !== undefined) return <Rows key="order" atom={orderInvoicesQuery(order)} />;
  if (part !== undefined) return <Rows key="part" atom={partInvoicesQuery(part)} />;
  return (
    <Rows
      key="all"
      keepShown
      atom={
        from === undefined && to === undefined
          ? invoiceRegisterAtom(today)
          : datedInvoicesQuery({
              ...(from === undefined ? {} : { from: from as IsoDate }),
              ...(to === undefined ? {} : { to: to as IsoDate }),
            })
      }
    />
  );
}

function Rows({
  atom,
  keepShown = false,
}: {
  readonly atom: Atom.Atom<AsyncResult.AsyncResult<ReadonlyArray<InvoiceSummary>, unknown>>;
  /** The rows on screen stay while other dates load, so the date boxes keep the keyboard. */
  readonly keepShown?: boolean;
}) {
  const result = useAtomValue(atom);
  const shown = useRef<ReadonlyArray<InvoiceSummary> | null>(null);
  if (keepShown && AsyncResult.isSuccess(result)) shown.current = result.value;
  return AsyncResult.builder(result)
    .onInitial(() =>
      shown.current === null ? <TableLoading /> : <RegisterTable rows={shown.current} refreshing />,
    )
    .onFailure((cause) => <Failed what="invoices" cause={cause} />)
    .onSuccess((rows, r) => <RegisterTable rows={rows} refreshing={r.waiting} />)
    .render();
}

/** The part's number, linked to its page; "this part" until it loads or without stock.view. */
function PartName({ partId }: { readonly partId: number }) {
  const allowed = useAccess().canCall("getPart");
  const part = AsyncResult.getOrElse(
    useAtomValue(queryIf(allowed, () => partDetailAtom(partId))),
    () => null,
  );
  if (part === null) return <>this part</>;
  return (
    <PartLink partId={partId}>
      {part.partNo}
      {part.description && <span className="font-sans"> {part.description}</span>}
    </PartLink>
  );
}

const ageLabel = (days: number | null) =>
  days === null ? "" : days <= 0 ? "oldest today" : `oldest ${days} ${days === 1 ? "day" : "days"}`;

function StatTiles({
  stats,
  today,
  prices,
}: {
  readonly stats: InvoiceStats;
  readonly today: string;
  /** Without, only the counts show. */
  readonly prices: boolean;
}) {
  const month = formatMonthYear(monthKey(today)).split(" ")[0];
  const change = stats.monthToDateChange;
  const credits = stats.creditsThisMonth;
  const waiting = (label: string, icon: LucideIcon, queue: InvoiceStats["toIssue"]) => {
    const age = queue.count > 0 && ageLabel(queue.oldestDays);
    return (
      <StatCard
        label={label}
        icon={icon}
        value={formatInteger(queue.count)}
        footer={
          prices ? (
            <span className="tabular">
              {formatMoney(queue.total)}
              {age !== false && ` · ${age}`}
            </span>
          ) : (
            age
          )
        }
      />
    );
  };
  return (
    <div className={cn("grid gap-4 sm:grid-cols-2", prices && "xl:grid-cols-4")}>
      {prices && (
        <StatCard
          label={`Net invoiced · ${month}`}
          icon={TrendingUpIcon}
          value={formatMoneyCompact(stats.thisMonth.net)}
          delta={
            change === null
              ? undefined
              : {
                  value: formatPercent(Math.abs(change)),
                  trend: Math.abs(change) < 0.005 ? "flat" : change > 0 ? "up" : "down",
                }
          }
          deltaLabel={
            change === null ? "No sales in the same days last month" : "vs same days last month"
          }
          chart={
            <Sparkline
              values={stats.months.map((m) => m.net)}
              ariaLabel="Net invoiced, last 12 months"
            />
          }
        />
      )}
      {waiting("To issue", SendIcon, stats.toIssue)}
      {waiting("Awaiting QuickBooks posting", BookCheckIcon, stats.awaitingPosting)}
      {prices && (
        <StatCard
          label={`Credit notes · ${month}`}
          icon={FileMinusIcon}
          value={formatMoneyCompact(credits.goods)}
          footer={
            <span className="tabular">
              {credits.count === 0
                ? "None raised this month"
                : `${formatInteger(credits.count)} ${credits.count === 1 ? "credit note" : "credit notes"}`}
              {stats.thisMonth.invoiced > 0 &&
                credits.goods > 0 &&
                ` · ${formatPercent(credits.goods / stats.thisMonth.invoiced)} of sales`}
            </span>
          }
        />
      )}
    </div>
  );
}

const chartSeries = ["Invoiced", "Credited"] as const;

function MonthlyChart({
  stats,
  className,
}: {
  readonly stats: InvoiceStats;
  readonly className: string;
}) {
  const { compact } = useCompactView();
  const data = useMemo(
    () =>
      stats.months.flatMap((m) => [
        { label: m.label, series: "Invoiced", value: m.invoiced },
        { label: m.label, series: "Credited", value: -m.credited },
      ]),
    [stats.months],
  );
  return (
    <Panel
      className={className}
      title="Invoiced by month"
      description={`Goods before tax, last 12 months · ${formatMoney(stats.yearNet)} net · ${IN_CAD_NOTE}`}
      action={<Legend />}
    >
      <StackedColumnChart
        data={data}
        series={chartSeries}
        format={formatMoneyCompact}
        height={compact ? 150 : 248}
        ariaLabel="Goods invoiced and credited by month over the last 12 months"
      />
    </Panel>
  );
}

function Legend() {
  return (
    <div className="text-muted-foreground flex items-center gap-4 text-xs">
      {chartSeries.map((name, i) => (
        <span key={name} className="inline-flex items-center gap-1.5">
          <span
            className="size-2 rounded-[3px]"
            style={{ background: `var(--chart-${i + 1})` }}
            aria-hidden
          />
          {name === "Credited" ? "Credit notes" : "Invoices"}
        </span>
      ))}
    </div>
  );
}

/** This month by document type: what the net figure is made of. */
function MonthBreakdown({
  byType,
  today,
}: {
  readonly byType: InvoiceRegisterSummary["thisMonthByType"];
  readonly today: string;
}) {
  const items = (
    [
      ["invoice", "Shipment invoices", 1],
      ["manual_invoice", "Manual invoices", 1],
      ["credit_note", "Credit notes", -1],
    ] as const
  ).map(([type, label, sign]) => {
    const row = byType.find((t) => t.type === type);
    return {
      type,
      label,
      sign,
      count: row?.count ?? 0,
      goods: row?.goods ?? 0,
      tax: row?.tax ?? 0,
    };
  });
  const net = items.reduce((sum, item) => sum + item.sign * item.goods, 0);
  const tax = items.reduce((sum, item) => sum + item.sign * item.tax, 0);
  const max = Math.max(...items.map((item) => item.goods), 1);

  return (
    <Panel
      title={`${formatMonthYear(monthKey(today))} so far`}
      description={`By document type, goods before tax · ${IN_CAD_NOTE}`}
    >
      <div className="space-y-4">
        {items.map((item) => (
          <div key={item.type}>
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <span>
                {item.label}
                <span className="text-muted-foreground ml-1.5 text-xs tabular">
                  {formatInteger(item.count)}
                </span>
              </span>
              <span className={item.sign < 0 ? "text-muted-foreground tabular" : "tabular"}>
                {item.sign < 0 && item.goods > 0 ? "−" : ""}
                {formatMoney(item.goods)}
              </span>
            </div>
            <div className="bg-muted mt-1.5 h-1.5 overflow-hidden rounded-full compact:mt-0.5">
              <div
                className="h-full rounded-full"
                style={{
                  width: `${(item.goods / max) * 100}%`,
                  background: `var(--chart-${item.sign < 0 ? 2 : 1})`,
                }}
              />
            </div>
          </div>
        ))}
        <dl className="space-y-1.5 border-t pt-3 text-sm compact:space-y-0 compact:pt-1.5">
          {[
            ["Net goods", net],
            ["Tax", tax],
            ["Gross", net + tax],
          ].map(([label, value], i) => (
            <div key={label} className="flex justify-between">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className={cn("tabular", i === 0 && "font-medium")}>{formatMoney(value)}</dd>
            </div>
          ))}
        </dl>
      </div>
    </Panel>
  );
}

function RegisterTable({
  rows,
  refreshing,
}: {
  readonly rows: ReadonlyArray<InvoiceSummary>;
  readonly refreshing: boolean;
}) {
  const search = Route.useSearch();
  const { view = "all", order, part, from, to } = search;
  const dated = from !== undefined || to !== undefined;
  const showAll = (text: string) => (
    <Link
      to="/invoices"
      search={view === "all" ? {} : { view }}
      className="text-primary underline-offset-4 hover:underline"
    >
      {text}
    </Link>
  );
  const navigate = Route.useNavigate();
  const counts = useMemo(() => viewNames.map((v) => rows.filter(views[v].has).length), [rows]);
  const visible = useMemo(
    () => (view === "all" ? rows : rows.filter(views[view].has)),
    [rows, view],
  );
  const { can, canCall } = useAccess();
  const mayEmail = useMayEmail("invoice");
  const table = useInvoiceTable(visible, {
    prices: can("prices.view"),
    selectable: canCall("issueInvoices") || canCall("markInvoicesPosted") || mayEmail,
    sendable: mayEmail || canCall("markInvoicesSent"),
  });
  const shared = asDataTable(table);
  const atATime = useRowsAtATime();

  // A batch belongs to the view it was picked in.
  useEffect(() => {
    table.resetRowSelection();
    table.setPageSize(atATime);
  }, [view]);

  // Invoices to issue show what the issue run needs (Print Invoices): despatch, where each
  // one is emailed, items, goods apart from charges; sorted by customer or despatch number.
  const issuing = view === "issue";
  const [issueSort, setIssueSort] = useState<"customer" | "despatchNo">("customer");
  useEffect(() => {
    for (const id of ["customerEmail", "itemCount", "goodsOnly", "chargesTotal"]) {
      table.getColumn(id)?.toggleVisibility(issuing);
    }
    table.setSorting(issuing ? [{ id: issueSort, desc: false }] : []);
  }, [issuing, issueSort]);

  const selected = table.getSelectedRowModel().rows.map((r) => r.original);
  const filtering = table.state.columnFilters.length > 0 || Boolean(table.state.globalFilter);
  const [emptyTitle, emptyText] =
    rows.length === 0
      ? dated
        ? ["No invoices in these dates", "Pick other dates, or clear them for the last 12 months."]
        : [
            "No invoices yet",
            "Invoices appear here when goods are shipped or a manual invoice is raised.",
          ]
      : filtering
        ? ["No invoices match", "Try a different search or clear the filters."]
        : views[view].empty;

  return (
    <Panel contentClassName="space-y-4">
      <ListHead className="space-y-3 compact:space-y-1.5">
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
          <div className="min-w-0 compact:flex compact:flex-wrap compact:items-baseline compact:gap-x-2">
            <h2 className="text-sm font-semibold tracking-[-0.01em]">
              {order !== undefined ? `Order ${order}` : part !== undefined ? "By part" : "Register"}
            </h2>
            <p className="text-muted-foreground mt-0.5 text-xs compact:mt-0">
              {order !== undefined ? (
                <>
                  Every invoice and credit note raised for{" "}
                  <OrderLink orderNo={order}>order {order}</OrderLink> ·{" "}
                  {showAll("Show all invoices")}
                </>
              ) : part !== undefined ? (
                <>
                  Every invoice and credit note with a line for <PartName partId={part} /> ·{" "}
                  {showAll("Show all invoices")}
                </>
              ) : dated ? (
                <>
                  Dated {from !== undefined && `from ${formatDate(from)} `}
                  {to !== undefined && `to ${formatDate(to)} `}·{" "}
                  {showAll("Show the last 12 months")}
                </>
              ) : (
                "Last 12 months, plus anything older still waiting on accounting. Pick dates to go further back."
              )}
            </p>
          </div>
          <div className="max-w-full overflow-x-auto overflow-y-hidden [scrollbar-width:none]">
            <Tabs
              value={view}
              onValueChange={(v) =>
                navigate({
                  search: ({ view: _view, ...rest }) =>
                    v === "all" ? rest : { ...rest, view: v as View },
                  replace: true,
                })
              }
            >
              <TabsList className="h-8">
                {viewNames.map((v, i) => (
                  <TabsTrigger key={v} value={v} className="px-2.5 text-[13px]">
                    {views[v].label}
                    <span className="text-muted-foreground font-mono text-[11px] tabular">
                      {formatInteger(counts[i])}
                    </span>
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
          </div>
        </div>
        <DataTableToolbar table={shared} searchPlaceholder="Search number, customer, PO…">
          {order === undefined && part === undefined && (
            <div className="flex items-center gap-1.5">
              {(
                [
                  ["from", "Dated from", from],
                  ["to", "to", to],
                ] as const
              ).map(([key, text, value]) => (
                <div
                  key={key}
                  className="text-muted-foreground flex items-center gap-1.5 text-xs whitespace-nowrap"
                >
                  <span aria-hidden>{text}</span>
                  <DateInput
                    aria-label={key === "from" ? "Dated from" : "Dated to"}
                    className="h-8 w-36"
                    value={value}
                    wait={500}
                    onChange={(date) =>
                      navigate({
                        search: ({ [key]: _date, ...rest }) =>
                          date === undefined ? rest : { ...rest, [key]: date },
                        replace: true,
                      })
                    }
                  />
                </div>
              ))}
              <PeriodFilter
                compact
                label="Dated in"
                from={from}
                to={to}
                onChange={(days) =>
                  navigate({ search: (prev) => ({ ...prev, ...days }), replace: true })
                }
                onClear={() =>
                  navigate({
                    search: ({ from: _from, to: _to, ...rest }) => rest,
                    replace: true,
                  })
                }
              />
            </div>
          )}
          {issuing && (
            <ToggleGroup
              type="single"
              variant="outline"
              size="sm"
              value={issueSort}
              onValueChange={(v) => v && setIssueSort(v as "customer" | "despatchNo")}
              aria-label="Sort invoices to issue by"
            >
              <ToggleGroupItem value="customer" className="px-2.5 text-xs">
                By customer
              </ToggleGroupItem>
              <ToggleGroupItem value="despatchNo" className="px-2.5 text-xs">
                By BOL no.
              </ToggleGroupItem>
            </ToggleGroup>
          )}
          {refreshing && <Skeleton className="h-2 w-10 rounded-full" />}
          <ExportCsvButton
            table={shared}
            columns={async () =>
              (await import("@/components/exports/list-columns")).invoiceCsvColumns
            }
            filename="invoices"
          />
        </DataTableToolbar>
      </ListHead>
      <DataTable
        table={shared}
        getRowLink={(row) => ({
          to: "/invoices",
          search: { ...search, invoice: row.invoiceNo },
          replace: search.invoice !== undefined,
        })}
        emptyState={
          <EmptyMessage icon={ReceiptTextIcon} title={emptyTitle} description={emptyText} />
        }
      />
      <DataTableScrollRows table={shared} noun="invoices" />
      <InvoiceBatchBar selected={selected} onDone={() => table.resetRowSelection()} />
    </Panel>
  );
}

function RegisterLoading() {
  return (
    <>
      <PageFigures page="/invoices">
        <FiguresLoading />
      </PageFigures>
      <TableLoading />
    </>
  );
}

function FiguresLoading() {
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="bg-card shadow-card space-y-3 rounded-xl p-5">
            <Skeleton className="h-3.5 w-28" />
            <Skeleton className="h-7 w-24" />
            <Skeleton className="h-3 w-32" />
          </div>
        ))}
      </div>
      <div className="grid gap-6 lg:grid-cols-3">
        <Skeleton className="h-[330px] rounded-xl lg:col-span-2" />
        <Skeleton className="h-[330px] rounded-xl" />
      </div>
    </>
  );
}

function TableLoading() {
  return (
    <Panel>
      <DataTableSkeleton columns={8} />
    </Panel>
  );
}
