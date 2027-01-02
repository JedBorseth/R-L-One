import {
  type IsoDate,
  type MinimumStockLine,
  type StockAdjustmentTotal,
  StockPartKind,
  type StockValuation,
  type StockValuationLine,
} from "@rl-one/domain";
import { stockPartKinds } from "@rl-one/domain/literals";
import { createFileRoute } from "@tanstack/react-router";
import { type Column, DataTable } from "@/components/data-table";
import { CheckboxFilter, DateFilter, FilterBar, SelectFilter } from "@/components/filters";
import { PartLink } from "@/components/links";
import { OneLine } from "@/components/one-line";
import { Page, Section } from "@/components/page";
import { PeriodFilter } from "@/components/period-filter";
import { QueryView } from "@/components/query-view";
import { valuationNotes } from "@/components/report/report-notes";
import {
  NoCostOnlyButton,
  ReportNotes,
  totalValueText,
  valueText,
} from "@/components/report/valuation-notes";
import { isBelowMinimum } from "@/components/stock/below-minimum";
import { PartNo } from "@/components/stock/part-no";
import { useAccess } from "@/lib/access";
import { cents } from "@/lib/csv";
import { date, formatInteger, label, money, price, qty } from "@/lib/format";
import { boolean, day, literal, searchParams } from "@/lib/search-params";
import { useToday } from "@/lib/today";
import { RlOneClient } from "@/rpc-client";

const valuationSearch = searchParams({
  asAt: day,
  kind: literal(stockPartKinds),
  noCost: boolean,
  adjustedFrom: day,
  adjustedTo: day,
});

export const Route = createFileRoute("/_staff/stock/valuation")({
  validateSearch: valuationSearch,
  component: ValuationPage,
});

/** The columns both tables start with. */
const partColumns: ReadonlyArray<Column<StockValuationLine | MinimumStockLine>> = [
  {
    header: "Part",
    cell: (l) => (
      <PartLink partId={l.partId}>
        <PartNo partNo={l.partNo} inline plain />
      </PartLink>
    ),
    sort: (l) => l.partNo,
  },
  { header: "Kind", cell: (l) => label(l.kind), sort: (l) => label(l.kind), priority: 3 },
  {
    header: "Description",
    cell: (l) => <OneLine fill>{l.description}</OneLine>,
    sort: (l) => l.description,
    className: "w-full",
  },
];

const valuationColumns: ReadonlyArray<Column<StockValuationLine>> = [
  ...partColumns,
  { header: "Quantity", cell: (l) => qty(l.quantity), numeric: true, sort: (l) => l.quantity },
  {
    header: "Average cost",
    cell: (l) => price(l.averageCost),
    numeric: true,
    sort: (l) => l.averageCost,
    priority: "phone",
  },
  {
    header: "At no cost",
    cell: (l) => (l.noCostQty > 0 ? qty(l.noCostQty) : "—"),
    numeric: true,
    sort: (l) => l.noCostQty,
    priority: "phone",
  },
  {
    header: "Value",
    cell: (l) => valueText(l.value, l.noCostQty),
    numeric: true,
    sort: (l) => l.value,
    csv: (l) => cents(l.value),
  },
  {
    header: "Asset account",
    cell: (l) => l.assetAccount || "—",
    sort: (l) => l.assetAccount,
    priority: 2,
  },
];

const minimumColumns: ReadonlyArray<Column<MinimumStockLine>> = [
  ...partColumns,
  { header: "Minimum", cell: (l) => qty(l.minStock), numeric: true, sort: (l) => l.minStock },
  {
    header: "Re-order",
    cell: (l) => qty(l.reorderLevel),
    numeric: true,
    sort: (l) => l.reorderLevel,
    priority: "phone",
  },
  { header: "Physical", cell: (l) => qty(l.physical), numeric: true, sort: (l) => l.physical },
  { header: "Free", cell: (l) => qty(l.free), numeric: true, sort: (l) => l.free },
  { header: "On order", cell: (l) => qty(l.onOrder), numeric: true, sort: (l) => l.onOrder },
  { header: "Shortfall", cell: (l) => qty(l.shortfall), numeric: true, sort: (l) => l.shortfall },
];

/** Raw, work in progress and finished, as a bank asks for them, and stock by asset account. */
function InventoryFigures({ valuation }: { readonly valuation: StockValuation }) {
  const { rawValue, workInProgress, finishedValue, accounts } = valuation;
  const accountsSet = accounts.some((a) => a.assetAccount !== "");
  const noCost = valuation.lines.filter((l) => l.noCostQty > 0);
  const finishedNoCost = noCost.filter((l) => l.kind === "finished").length;
  const rawNoCost = noCost.length - finishedNoCost;
  const figure = (value: number, uncosted: number) => (
    <>
      {totalValueText({ totalValue: value, noCostLines: uncosted })}
      {uncosted > 0 && (
        <span className="text-warning-ink block text-xs">
          {formatInteger(uncosted)} {uncosted === 1 ? "part" : "parts"} at no cost
        </span>
      )}
    </>
  );
  return (
    <div className="grid items-start gap-6 lg:grid-cols-2">
      <div className="grid gap-2">
        <dl
          className="grid max-w-md grid-cols-[1fr_auto] gap-x-6 gap-y-1 text-sm"
          data-testid="inventory-figures"
        >
          <dt className="text-muted-foreground">Raw material and supplies</dt>
          <dd className="text-right tabular-nums">{figure(rawValue, rawNoCost)}</dd>
          <dt className="text-muted-foreground">Finished goods</dt>
          <dd className="text-right tabular-nums">{figure(finishedValue, finishedNoCost)}</dd>
          {workInProgress && (
            <>
              <dt className="text-muted-foreground">
                Work in progress, {formatInteger(workInProgress.jobs)}{" "}
                {workInProgress.jobs === 1 ? "job" : "jobs"}
              </dt>
              <dd className="text-right tabular-nums">{money(workInProgress.value)}</dd>
              <dt className="border-t pt-1 font-medium">Inventory with work in progress</dt>
              <dd className="border-t pt-1 text-right font-medium tabular-nums">
                {figure(rawValue + finishedValue + workInProgress.value, noCost.length)}
              </dd>
            </>
          )}
        </dl>
        <p className="text-muted-foreground max-w-md text-xs">
          {workInProgress
            ? "Work in progress is the material issued to open jobs, less the share of each job already made. Labour and overheads aren't in it."
            : "Show every kind for work in progress."}
        </p>
      </div>
      {accountsSet && (
        <div data-testid="stock-by-account">
          <DataTable
            rows={accounts}
            rowKey={(a) => a.assetAccount}
            exportAs="stock-by-asset-account"
            columns={[
              { header: "Asset account", cell: (a) => a.assetAccount || "None set" },
              { header: "Parts", cell: (a) => formatInteger(a.parts), numeric: true },
              { header: "Value", cell: (a) => money(a.value), numeric: true },
            ]}
          />
        </div>
      )}
    </div>
  );
}

/** What stock was adjusted by over some dates, by asset account: the period-end journal's figures. */
function StockAdjustments({
  from,
  to,
  onChange,
}: {
  readonly from: IsoDate;
  readonly to: IsoDate;
  readonly onChange: (patch: {
    adjustedFrom?: string | undefined;
    adjustedTo?: string | undefined;
  }) => void;
}) {
  const columns: ReadonlyArray<Column<StockAdjustmentTotal>> = [
    { header: "Asset account", cell: (t) => t.assetAccount || "None set" },
    { header: "Cause", cell: (t) => label(t.type) },
    { header: "Movements", cell: (t) => formatInteger(t.movements), numeric: true, priority: 2 },
    {
      header: "At no cost",
      cell: (t) => (t.noCostMovements > 0 ? formatInteger(t.noCostMovements) : "—"),
      numeric: true,
      priority: 3,
    },
    { header: "Added", cell: (t) => money(t.increase), numeric: true, priority: 1 },
    { header: "Taken off", cell: (t) => money(t.decrease), numeric: true, priority: 1 },
    { header: "Net change", cell: (t) => money(t.net), numeric: true },
  ];
  return (
    <Section
      title="Stock adjustments by asset account"
      description="Adjustments, stocktake variances, warehouse use and trim, for the period-end journal. Receipts, issues to jobs, BOLs and returns aren't in it."
    >
      <div className="space-y-4" data-testid="stock-adjustments">
        <FilterBar>
          <DateFilter
            label="Adjusted from"
            value={from}
            onChange={(value) => onChange({ adjustedFrom: value })}
          />
          <DateFilter
            label="Adjusted to"
            value={to}
            onChange={(value) => onChange({ adjustedTo: value })}
          />
          <PeriodFilter
            from={from}
            to={to}
            onChange={({ from, to }) => onChange({ adjustedFrom: from, adjustedTo: to })}
          />
        </FilterBar>
        <QueryView atom={RlOneClient.query("stockAdjustmentTotals", { from, to })}>
          {(totals) => (
            <>
              <DataTable
                rows={totals}
                rowKey={(t) => `${t.assetAccount}/${t.type}`}
                exportAs="stock-adjustments-by-asset-account"
                columns={columns}
                empty="No stock was adjusted between those dates."
              />
              {totals.length > 0 && (
                <p className="text-sm">
                  Net change{" "}
                  <span className="font-medium tabular-nums">
                    {money(totals.reduce((sum, t) => sum + t.net, 0))}
                  </span>
                </p>
              )}
            </>
          )}
        </QueryView>
      </div>
    </Section>
  );
}

function ValuationPage() {
  // The valuation needs `costs.view`; everyone with the screen sees the minimums.
  const showValuation = useAccess().canCall("stockValuation");
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });

  const today = useToday();
  const asAt = (search.asAt ?? today) as IsoDate;
  const kind = search.kind ? { kind: search.kind } : {};
  const valuationAtom = RlOneClient.query("stockValuation", {
    asAt,
    ...kind,
    ...(search.noCost ? { noCostOnly: true } : {}),
  });
  const minimumAtom = RlOneClient.query("minimumStockList", kind);

  return (
    <Page
      title="Valuation and minimums"
      description={
        showValuation
          ? "Stock value as at any date, and the parts below their minimum."
          : "Parts below their minimum stock."
      }
    >
      <FilterBar>
        {showValuation && (
          <DateFilter label="As at" value={asAt} onChange={(value) => setSearch({ asAt: value })} />
        )}
        <SelectFilter
          label="Kind"
          value={search.kind}
          options={StockPartKind.literals}
          onChange={(value) => setSearch({ kind: value })}
        />
        {showValuation && (
          <CheckboxFilter
            label="Only stock at no cost"
            checked={search.noCost ?? false}
            onChange={(checked) => setSearch({ noCost: checked || undefined })}
          />
        )}
      </FilterBar>
      {showValuation && (
        <Section title={`Stock valuation as at ${date(asAt)}`}>
          <QueryView atom={valuationAtom}>
            {(valuation) => (
              <div className="space-y-4">
                <p className="text-sm">
                  <span className="text-2xl font-semibold tabular-nums">
                    {totalValueText(valuation)}
                  </span>
                  <span className="text-muted-foreground">
                    {" "}
                    across {qty(valuation.lines.length)} parts
                  </span>
                </p>
                <ReportNotes notes={valuationNotes(valuation, search.noCost ?? false)} />
                <NoCostOnlyButton
                  noCostLines={valuation.noCostLines}
                  noCostOnly={search.noCost ?? false}
                  onNoCostOnly={(only) => setSearch({ noCost: only || undefined })}
                />
                {!search.noCost && <InventoryFigures valuation={valuation} />}
                <DataTable
                  rows={valuation.lines}
                  exportAs="stock-valuation"
                  columns={valuationColumns}
                  rowKey={(l) => l.partId}
                  empty={
                    search.noCost ? "No stock held at no cost." : "No stock held at that date."
                  }
                />
              </div>
            )}
          </QueryView>
        </Section>
      )}
      {showValuation && (
        <StockAdjustments
          from={(search.adjustedFrom ?? `${today.slice(0, 8)}01`) as IsoDate}
          to={(search.adjustedTo ?? today) as IsoDate}
          onChange={setSearch}
        />
      )}
      <Section
        title="Below minimum"
        description="Parts whose free stock plus stock on order is below their minimum."
      >
        <QueryView atom={minimumAtom}>
          {(rows) => (
            <DataTable
              rows={rows.filter(isBelowMinimum)}
              exportAs="below-minimum"
              columns={minimumColumns}
              rowKey={(l) => l.partId}
              empty="No parts are below their minimum."
            />
          )}
        </QueryView>
      </Section>
    </Page>
  );
}
