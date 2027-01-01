import {
  type IsoDate,
  type OrderDueRow,
  type OrdersDueAnalysis,
  type OrdersDueGroupBy,
  type OrdersDueMeasure,
  summariseOrdersDue,
} from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import { useMemo } from "react";
import { CustomerFilter } from "@/components/account-filter";
import { Page, PageHeader, Panel } from "@/components/app/page";
import { ColumnChart } from "@/components/charts/charts";
import { ListHead } from "@/components/data-table/frozen";
import { ariaSort, SortHeading, sortRows, useSorting } from "@/components/data-table/sort-heading";
import { FilterBar } from "@/components/filters";
import { CustomerLink, JobLink, OrderLink, PartLink } from "@/components/links";
import { QueryView } from "@/components/query-view";
import { codeOf } from "@/components/report/order-report";
import { ReportActions, type ReportColumn, ReportTable } from "@/components/report/report";
import { printTable } from "@/components/report/report-print";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useAccess } from "@/lib/access";
import {
  date,
  formatCompact,
  formatMoney,
  formatMoneyCompact,
  formatNumber,
  IN_CAD_NOTE,
  todayIso,
} from "@/lib/format";
import { literal, number, searchParams, string } from "@/lib/search-params";
import { cn } from "@/lib/utils";
import { ordersDueQuery } from "@/rpc/order-reports";

const ordersDueSearch = searchParams({
  /** Customer is the default. */
  by: literal(["part", "machine"] as const),
  /** Quantity is the default. */
  measure: literal(["value"] as const),
  customer: string,
  /** The summary row picked: a customer code, item number or machine code ("" = none). */
  key: string,
  /** The due-date column picked. */
  bucket: number,
});

export const Route = createFileRoute("/_staff/reports/orders-due")({
  validateSearch: ordersDueSearch,
  component: OrdersDuePage,
});

const BY_LABEL: Record<OrdersDueGroupBy, string> = {
  customer: "Customer",
  part: "Item",
  machine: "Machine",
};

/** The summary row a delivery belongs to, as `summariseOrdersDue` keys it. */
const keyOf = (row: OrderDueRow, by: OrdersDueGroupBy) =>
  by === "customer" ? row.customerCode : by === "part" ? row.partNo : (row.machineCode ?? "");

/**
 * OrderlineBOX's Orders Due Analysis (SOPe016): what is due on open orders, late, this week,
 * each of the next four weeks and later, by customer, item or the machine each job is at, in
 * quantity or value. The dashboard shows the daily late and total figures; this is the full
 * list behind them. Pick a row or a column to list its deliveries.
 */
const DESCRIPTION =
  "What open orders still have to deliver, late and by week, by customer, item or machine.";

const deliveryKey = (r: OrderDueRow) => `${r.lineId}-${r.callOffSeq ?? 0}`;

function OrdersDuePage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });
  const showPrices = useAccess().can("prices.view");
  const by: OrdersDueGroupBy = search.by ?? "customer";
  const measure: OrdersDueMeasure = showPrices && search.measure === "value" ? "value" : "quantity";
  const customerCode = codeOf(search.customer);
  const asOf = todayIso() as IsoDate;
  const atom = ordersDueQuery({ asOf, ...(customerCode ? { customerCode } : {}) });

  return (
    <Page>
      <PageHeader eyebrow="Reports" title="Orders due" description={DESCRIPTION} />
      <div className="space-y-4">
        <Panel contentClassName="space-y-4 print:p-0" className="print:shadow-none">
          <ListHead className="print:hidden">
            <FilterBar>
              <Choice
                label="Analyse by"
                value={by}
                options={[
                  ["customer", "Customer"],
                  ["part", "Item"],
                  ["machine", "Machine"],
                ]}
                onChange={(next) =>
                  setSearch({
                    by: next === "customer" ? undefined : next,
                    key: undefined,
                  })
                }
              />
              {showPrices && (
                <Choice
                  label="Measure"
                  value={measure}
                  options={[
                    ["quantity", "Quantity"],
                    ["value", "Value"],
                  ]}
                  onChange={(next) =>
                    setSearch({ measure: next === "value" ? "value" : undefined })
                  }
                />
              )}
              <CustomerFilter
                value={search.customer}
                onChange={(customer) => setSearch({ customer, key: undefined })}
              />
            </FilterBar>
          </ListHead>
          <QueryView atom={atom}>
            {(analysis) => (
              <Analysis
                analysis={analysis}
                by={by}
                measure={measure}
                picked={{ key: search.key, bucket: search.bucket }}
                onPick={(key, bucket) => setSearch({ key, bucket })}
                showPrices={showPrices}
                facts={[
                  ["By", BY_LABEL[by]],
                  ["Measure", measure === "value" ? `Value · ${IN_CAD_NOTE}` : "Quantity"],
                  ["Customer", customerCode ?? "All"],
                ]}
              />
            )}
          </QueryView>
        </Panel>
      </div>
    </Page>
  );
}

function Choice<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  readonly label: string;
  readonly value: T;
  readonly options: ReadonlyArray<readonly [T, string]>;
  readonly onChange: (value: T) => void;
}) {
  return (
    <div className="grid gap-1.5">
      <Label>{label}</Label>
      <ToggleGroup
        type="single"
        variant="outline"
        aria-label={label}
        value={value}
        onValueChange={(next) => next && onChange(next as T)}
      >
        {options.map(([v, text]) => (
          <ToggleGroupItem key={v} value={v}>
            {text}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </div>
  );
}

function Analysis({
  analysis,
  by,
  measure,
  picked,
  onPick,
  showPrices,
  facts,
}: {
  readonly analysis: OrdersDueAnalysis;
  readonly by: OrdersDueGroupBy;
  readonly measure: OrdersDueMeasure;
  readonly picked: { readonly key: string | undefined; readonly bucket: number | undefined };
  readonly onPick: (key: string | undefined, bucket: number | undefined) => void;
  readonly showPrices: boolean;
  /** What the report is run for, printed under its name. */
  readonly facts: ReadonlyArray<readonly [string, string]>;
}) {
  const groups = useMemo(() => summariseOrdersDue(analysis, by, measure), [analysis, by, measure]);
  const sorts = useSorting();
  const sortedGroups = sorts.sorting
    ? sortRows(
        groups,
        (g) => {
          const column = sorts.sorting?.column;
          if (column === "name") return g.label;
          return column === "total" ? g.total : g.due[Number(column)];
        },
        sorts.sorting.desc,
      )
    : groups;
  const format = measure === "value" ? formatMoney : formatNumber;
  const totals = analysis.buckets.map((_, i) =>
    groups.reduce((sum, g) => sum + (g.due[i] ?? 0), 0),
  );
  const chart = analysis.buckets.map((b, i) => ({ label: b.label, value: totals[i] ?? 0 }));
  const rows = analysis.rows.filter(
    (r) =>
      (picked.key === undefined || keyOf(r, by) === picked.key) &&
      (picked.bucket === undefined || r.bucket === picked.bucket),
  );
  const pickedGroup = groups.find((g) => g.key === picked.key);
  const pickedBucket = picked.bucket === undefined ? undefined : analysis.buckets[picked.bucket];
  const columns: ReadonlyArray<ReportColumn<OrderDueRow>> = [
    {
      header: "Due",
      value: (r) => r.dueOn,
      cell: (r) => (
        <span className={cn(r.bucket === 0 && "text-destructive font-medium")}>
          {date(r.dueOn)}
        </span>
      ),
    },
    {
      header: "Order",
      value: (r) => `${r.orderNo}/${r.lineNo}${r.callOffSeq === null ? "" : `-${r.callOffSeq}`}`,
      cell: (r) => (
        <OrderLink orderNo={r.orderNo}>
          {r.orderNo}/{r.lineNo}
          {r.callOffSeq === null ? "" : ` · call-off ${r.callOffSeq}`}
        </OrderLink>
      ),
    },
    {
      header: "Customer",
      value: (r) => r.customerCode,
      cell: (r) => <CustomerLink code={r.customerCode} />,
    },
    {
      header: "Customer name",
      priority: 1,
      value: (r) => r.customerName,
      className: "max-w-48 truncate",
    },
    { header: "Customer PO", priority: 2, value: (r) => r.customerPo },
    {
      header: "Item",
      value: (r) => r.partNo,
      cell: (r) => <PartLink partId={r.partId}>{r.partNo}</PartLink>,
    },
    { header: "Description", value: (r) => r.description, className: "max-w-56 truncate" },
    {
      header: "Job",
      value: (r) => r.worksOrderNo,
      cell: (r) => (r.worksOrderNo ? <JobLink woNo={r.worksOrderNo} /> : "—"),
    },
    { header: "Machine", priority: 2, value: (r) => r.machineCode ?? "" },
    {
      header: "Due qty",
      value: (r) => r.quantity,
      numeric: true,
      format: formatNumber,
      total: "sum",
    },
    ...(showPrices
      ? [
          {
            header: "Value (C$)",
            value: (r: OrderDueRow) => r.value,
            numeric: true,
            format: (v: number) => formatMoney(v),
            total: "sum" as const,
          },
        ]
      : []),
  ];
  const filename = `orders-due-${analysis.asOf}`;
  const summaryColumns: ReadonlyArray<ReportColumn<(typeof groups)[number]>> = [
    { header: BY_LABEL[by], value: (g) => g.label, className: "max-w-56 truncate" },
    ...analysis.buckets.map((b, i) => ({
      header: b.label,
      value: (g: (typeof groups)[number]) => g.due[i] ?? 0,
      numeric: true,
      format: (v: number) => (v === 0 ? "—" : format(v)),
      total: "sum" as const,
    })),
    { header: "Total", value: (g) => g.total, numeric: true, format, total: "sum" },
  ];
  const deliveriesLabel = `Deliveries due${pickedGroup ? ` · ${pickedGroup.label}` : ""}${
    pickedBucket ? ` · ${pickedBucket.label}` : ""
  }`;

  return (
    <div className="space-y-6">
      <ColumnChart
        data={chart}
        ariaLabel={`${measure === "value" ? "Value" : "Quantity"} due by week`}
        valueLabel={measure === "value" ? "Value due" : "Quantity due"}
        format={measure === "value" ? formatMoneyCompact : formatCompact}
        height={220}
      />
      <Table aria-label="Orders due summary" className="print:text-[10px]">
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead aria-sort={ariaSort(sorts.by("name"))}>
              <SortHeading
                sorted={sorts.by("name")}
                right={false}
                onSort={() => sorts.next("name")}
              >
                {BY_LABEL[by]}
              </SortHeading>
            </TableHead>
            {analysis.buckets.map((b, i) => (
              <TableHead
                key={b.label}
                aria-sort={ariaSort(sorts.by(String(i)))}
                className="text-right"
              >
                <SortHeading
                  sorted={sorts.by(String(i))}
                  right={false}
                  onSort={() => sorts.next(String(i))}
                >
                  <span className="sr-only">Sort by {b.label}</span>
                </SortHeading>
                <button
                  type="button"
                  className={cn(
                    "hover:underline",
                    picked.bucket === i && "text-foreground font-semibold",
                  )}
                  onClick={() => onPick(picked.key, picked.bucket === i ? undefined : i)}
                >
                  {b.label}
                </button>
              </TableHead>
            ))}
            <TableHead aria-sort={ariaSort(sorts.by("total"))} className="text-right">
              <SortHeading sorted={sorts.by("total")} right onSort={() => sorts.next("total")}>
                Total
              </SortHeading>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {groups.length === 0 && (
            <TableRow>
              <TableCell
                colSpan={analysis.buckets.length + 2}
                className="text-muted-foreground py-6 text-center"
              >
                Nothing is due on open orders.
              </TableCell>
            </TableRow>
          )}
          {sortedGroups.map((g) => (
            <TableRow
              key={g.key}
              data-state={picked.key === g.key ? "selected" : undefined}
              className="break-inside-avoid"
            >
              <TableCell className="max-w-56 truncate">
                <button
                  type="button"
                  className="text-left hover:underline"
                  onClick={() => onPick(picked.key === g.key ? undefined : g.key, picked.bucket)}
                >
                  {g.label}
                </button>
              </TableCell>
              {g.due.map((v, i) => (
                <TableCell
                  key={i}
                  className={cn("text-right tabular-nums", i === 0 && v > 0 && "text-destructive")}
                >
                  {v === 0 ? "—" : format(v)}
                </TableCell>
              ))}
              <TableCell className="text-right font-medium tabular-nums">
                {format(g.total)}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
        {groups.length > 0 && (
          <TableFooter>
            <TableRow className="hover:bg-transparent font-medium">
              <TableCell>Total</TableCell>
              {totals.map((v, i) => (
                <TableCell key={i} className="text-right tabular-nums">
                  {format(v)}
                </TableCell>
              ))}
              <TableCell className="text-right tabular-nums">
                {format(totals.reduce((a, b) => a + b, 0))}
              </TableCell>
            </TableRow>
          </TableFooter>
        )}
      </Table>

      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-semibold">{deliveriesLabel}</h2>
          <div className="flex flex-wrap gap-2 print:hidden">
            {(picked.key !== undefined || picked.bucket !== undefined) && (
              <Button variant="ghost" onClick={() => onPick(undefined, undefined)}>
                Show all
              </Button>
            )}
            <ReportActions
              filename={filename}
              columns={columns}
              rows={rows}
              print={{
                title: "Orders due",
                description: DESCRIPTION,
                parameters: facts,
                tables: [
                  printTable({
                    label: "Summary",
                    columns: summaryColumns,
                    rows: groups,
                    rowKey: (g) => g.key,
                    empty: "Nothing is due on open orders.",
                  }),
                  printTable({
                    label: deliveriesLabel,
                    columns,
                    rows,
                    rowKey: deliveryKey,
                    empty: "No deliveries match.",
                  }),
                ],
              }}
            />
          </div>
        </div>
        <ReportTable
          label="Deliveries due"
          rows={rows}
          columns={columns}
          rowKey={deliveryKey}
          empty="No deliveries match."
        />
      </section>
    </div>
  );
}
