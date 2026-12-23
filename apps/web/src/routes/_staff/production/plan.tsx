import { useAtomValue } from "@effect/atom-react";
import type { IsoDate, ProductionPlanRow } from "@rl-one/domain";
import { ClientOnly, createFileRoute } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Page, PageHeader, Panel } from "@/components/app/page";
import { ListHead } from "@/components/data-table/frozen";
import { DateFilter, FilterBar, SelectFilter } from "@/components/filters";
import { JobLink, OrderRef, PurchaseOrderLink } from "@/components/links";
import {
  currentMachineText,
  useCurrentMachineOptions,
} from "@/components/production/current-machine";
import { BoardStockFlag, boardGradeText, boardWhereText } from "@/components/production/job-board";
import { sampleText } from "@/components/production/job-sample";
import { QueryView } from "@/components/query-view";
import {
  ReportActions,
  type ReportColumn,
  ReportParameters,
  ReportTable,
} from "@/components/report/report";
import { FollowFilterFields, followPayload, RepName } from "@/components/watching/follow-filters";
import { addDays, date, formatInteger, todayIso } from "@/lib/format";
import { code, followSearch, literal, searchParams, string } from "@/lib/search-params";
import { productionPlanQuery } from "@/rpc/production-plan";

/**
 * The Production Plan (OrderlineBOX PCKe026, Planning > Production Planning): every job due
 * by a date with its order line, route and board. "Board in stock" and "Board short" are the
 * material availability view: the jobs that can run now, and those waiting for board.
 */

const boardFilters = ["in_stock", "short"] as const;

const planSearch = searchParams({
  /** Due on or after; omitted, everything still outstanding (late jobs too). */
  from: string,
  /** Due on or before; omitted, two weeks from today. */
  to: string,
  board: literal(boardFilters),
  /** Only jobs whose current machine is this one ("outwork": at a supplier); may be all digits. */
  machine: code,
  ...followSearch,
});

export const Route = createFileRoute("/_staff/production/plan")({
  validateSearch: planSearch,
  component: ProductionPlanPage,
});

type Row = ProductionPlanRow;

const orderText = (r: Row) =>
  r.orderNo === null
    ? (sampleText(r.sample) ?? "Stock")
    : [r.customerPo && `PO ${r.customerPo}`, `${r.orderNo}/${r.lineNo ?? 1}`]
        .filter(Boolean)
        .join(" ");

const columns: ReadonlyArray<ReportColumn<Row>> = [
  { header: "Planned", value: (r) => r.plannedOn, cell: (r) => date(r.plannedOn) },
  { header: "Due", value: (r) => r.dueOn, cell: (r) => date(r.dueOn) },
  { header: "Job", value: (r) => r.woNo, cell: (r) => <JobLink woNo={r.woNo} /> },
  {
    header: "Order",
    priority: 1,
    value: orderText,
    cell: (r) =>
      r.orderNo === null ? (
        (sampleText(r.sample) ?? "Stock")
      ) : (
        <OrderRef customerPo={r.customerPo} orderNo={r.orderNo} lineNo={r.lineNo} />
      ),
    className: "max-w-40 truncate",
  },
  { header: "Customer", value: (r) => r.customerName ?? "", className: "max-w-40 truncate" },
  // A long item code breaks onto two lines rather than widen the plan.
  {
    header: "Item",
    value: (r) => r.partNo,
    className: "min-w-24 whitespace-normal [overflow-wrap:anywhere]",
  },
  {
    header: "Customer ref",
    priority: 3,
    value: (r) => r.customerRef,
    className: "max-w-32 truncate",
  },
  {
    header: "Description",
    priority: 1,
    value: (r) => r.description,
    className: "max-w-48 truncate",
  },
  { header: "Printed", priority: 3, value: (r) => (r.printed ? "Yes" : "No") },
  { header: "Closure", priority: 3, value: (r) => r.closure.replaceAll("_", " ") },
  { header: "Qty", value: (r) => r.quantity, numeric: true, format: formatInteger },
  {
    header: "Board",
    value: (r) => (r.board ? boardGradeText(r.board) : ""),
    cell: (r) =>
      r.board ? (
        <span className="inline-flex items-center gap-1.5">
          <BoardStockFlag board={r.board} />
          {boardGradeText(r.board)}
        </span>
      ) : (
        "—"
      ),
  },
  // The board column's flag says it too.
  {
    header: "Board in",
    priority: 2,
    value: (r) => (r.board ? (r.board.inStock ? "Yes" : "Short") : ""),
  },
  {
    header: "Supplier",
    priority: 2,
    value: (r) => r.board?.supplierName ?? "",
    className: "max-w-36 truncate",
  },
  {
    header: "Board PO",
    priority: 2,
    value: (r) => r.board?.poNo ?? null,
    cell: (r) => (r.board?.poNo ? <PurchaseOrderLink poNo={r.board.poNo} /> : "—"),
  },
  { header: "Board due", value: (r) => r.board?.dueOn ?? null, cell: (r) => date(r.board?.dueOn) },
  {
    header: "Sheets",
    priority: 1,
    value: (r) => r.board?.sheetsRequired ?? null,
    numeric: true,
    format: formatInteger,
  },
  {
    header: "Board inventory",
    priority: 2,
    value: (r) => (r.board ? r.board.heldQty + r.board.stockQty : null),
    numeric: true,
    format: formatInteger,
  },
  {
    header: "Where",
    priority: 2,
    value: (r) => (r.board ? boardWhereText(r.board) : ""),
    className: "max-w-40 truncate",
  },
  { header: "Route", priority: 1, value: (r) => r.route },
  // Where the job is now: its first step not done, before it starts too; blank once all are.
  { header: "Current machine", value: (r) => currentMachineText(r.nextMachineCode) },
  { header: "Pallets", priority: 2, value: (r) => r.pallets, numeric: true, format: formatInteger },
];

const boardLabel: Record<(typeof boardFilters)[number], string> = {
  in_stock: "Board in stock",
  short: "Board short",
};

function ProductionPlanPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });
  const to = (search.to ?? addDays(todayIso(), 14)) as IsoDate;
  const atom = productionPlanQuery({
    dueTo: to,
    ...(search.from ? { dueFrom: search.from as IsoDate } : {}),
    ...(search.board ? { board: search.board } : {}),
    ...(search.machine ? { currentMachineCode: search.machine } : {}),
    ...followPayload(search),
  });

  return (
    <Page width="full">
      <PageHeader
        eyebrow="Planning"
        title="Production plan"
        description="Jobs due by a date with their order, route and board: the grade, its supplier and PO, when it is due and the board in stock. Pick Board in stock to see what can run now."
        actions={
          <ClientOnly fallback={<ReportActions filename="" columns={columns} rows={undefined} />}>
            <Actions atom={atom} to={to} />
          </ClientOnly>
        }
      />
      <ReportParameters
        facts={[
          ["Due", search.from ? `${date(search.from)} to ${date(to)}` : `by ${date(to)}`],
          ["Board", search.board ? boardLabel[search.board] : "All"],
          ...(search.machine
            ? ([["Current machine", currentMachineText(search.machine)]] as const)
            : []),
          ["Rep", <RepName key="rep" rep={search.rep} />],
          ...(search.starred ? ([["Starred", "Only"]] as const) : []),
        ]}
      />
      <Panel contentClassName="space-y-4 print:p-0" className="print:shadow-none">
        <ListHead className="print:hidden">
          <FilterBar>
            <DateFilter
              label="Due from"
              value={search.from}
              onChange={(value) => setSearch({ from: value })}
            />
            <DateFilter label="Due by" value={to} onChange={(value) => setSearch({ to: value })} />
            <SelectFilter
              label="Board"
              value={search.board}
              options={boardFilters.map((f) => [f, boardLabel[f]] as const)}
              allLabel="All jobs"
              onChange={(board) => setSearch({ board })}
            />
            <ClientOnly
              fallback={
                <SelectFilter
                  label="Current machine"
                  value={undefined}
                  options={[]}
                  onChange={() => {}}
                />
              }
            >
              <CurrentMachineFilter
                value={search.machine}
                onChange={(machine) => setSearch({ machine })}
              />
            </ClientOnly>
            <FollowFilterFields search={search} onChange={setSearch} />
          </FilterBar>
        </ListHead>
        <QueryView atom={atom}>
          {(rows) => (
            <ReportTable
              label="Production plan"
              rows={rows}
              columns={columns}
              rowKey={(r) => String(r.woNo)}
              empty="No jobs due in this range."
            />
          )}
        </QueryView>
      </Panel>
    </Page>
  );
}

function CurrentMachineFilter({
  value,
  onChange,
}: {
  readonly value: string | undefined;
  readonly onChange: (value: string | undefined) => void;
}) {
  return (
    <SelectFilter
      label="Current machine"
      value={value}
      options={useCurrentMachineOptions(value)}
      allLabel="Any machine"
      onChange={onChange}
    />
  );
}

function Actions({
  atom,
  to,
}: {
  readonly atom: ReturnType<typeof productionPlanQuery>;
  readonly to: string;
}) {
  const result = useAtomValue(atom);
  const rows = AsyncResult.isSuccess(result) ? result.value : undefined;
  return <ReportActions filename={`production-plan-to-${to}`} columns={columns} rows={rows} />;
}
