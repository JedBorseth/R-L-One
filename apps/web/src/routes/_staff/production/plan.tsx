import { useAtomValue } from "@effect/atom-react";
import type { IsoDate, ProductionPlanRow } from "@rl-one/domain";
import { ClientOnly, createFileRoute } from "@tanstack/react-router";
import { CustomerFilter } from "@/components/account-filter";
import { Page, PageHeader, Panel } from "@/components/app/page";
import { ListHead } from "@/components/data-table/frozen";
import { positive } from "@/components/despatch/bols-search";
import { DateFilter, FilterBar, SearchFilter, SelectFilter } from "@/components/filters";
import { JobLink, OrderRef, PurchaseOrderLink } from "@/components/links";
import { fillColumn, OneLine } from "@/components/one-line";
import { PeriodFilter } from "@/components/period-filter";
import { noSpeedWork } from "@/components/planning/model";
import {
  currentMachineText,
  useCurrentMachineOptions,
} from "@/components/production/current-machine";
import { BoardStockFlag, boardGradeText, boardWhereText } from "@/components/production/job-board";
import { sampleText } from "@/components/production/job-sample";
import { NoSpeedNotice } from "@/components/production/no-speed";
import { orderText, productionPlanPrint } from "@/components/production/plan-print";
import { QueryView } from "@/components/query-view";
import { codeOf } from "@/components/report/order-report";
import { ReportActions, type ReportColumn, ReportTable } from "@/components/report/report";
import { printTable } from "@/components/report/report-print";
import {
  FollowFilterFields,
  followPayload,
  useRepName,
} from "@/components/watching/follow-filters";
import { addDays, date, formatInteger } from "@/lib/format";
import { everyRow } from "@/lib/paged-list";
import { code, day, followSearch, literal, number, searchParams } from "@/lib/search-params";
import { useToday } from "@/lib/today";
import { productionPlanQuery } from "@/rpc/production-plan";

/**
 * The Production Plan (OrderlineBOX PCKe026, Planning > Production Planning): every job due
 * by a date with its order line, route and board. "Board in stock" and "Board short" are the
 * material availability view: the jobs that can run now, and those waiting for board. Customer
 * and Sales order narrow it to one account or one order (its `custcode` and `FindOrder`).
 */

const boardFilters = ["in_stock", "short"] as const;

const planSearch = searchParams({
  /** Due on or after; omitted, everything still outstanding (late jobs too). */
  from: day,
  /** Due on or before; omitted, two weeks from today. */
  to: day,
  board: literal(boardFilters),
  /** Only this customer's jobs; an account code that is all digits arrives as a number. */
  customer: code,
  /** Only the jobs made for this sales order. */
  order: number,
  /** Only jobs whose current machine is this one ("outwork": at a supplier); may be all digits. */
  machine: code,
  ...followSearch,
});

export const Route = createFileRoute("/_staff/production/plan")({
  validateSearch: planSearch,
  component: ProductionPlanPage,
});

type Row = ProductionPlanRow;

/** The plan's columns. Reference ones (`priority` 3) are left out where not all of them fit. */
const columns: ReadonlyArray<ReportColumn<Row>> = [
  { header: "Planned", value: (r) => r.plannedOn, cell: (r) => date(r.plannedOn) },
  { header: "Due", value: (r) => r.dueOn, cell: (r) => date(r.dueOn) },
  { header: "Job", value: (r) => r.woNo, cell: (r) => <JobLink woNo={r.woNo} /> },
  {
    header: "Order",
    priority: "phone",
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
  {
    header: "Item",
    className: fillColumn,
    value: (r) => r.partNo,
    cell: (r) => (
      <OneLine fill className="min-w-24">
        {r.partNo}
      </OneLine>
    ),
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
    manyLines: true,
    cell: (r) =>
      r.board ? (
        <span className="inline-flex items-center gap-1.5">
          <BoardStockFlag board={r.board} />
          <span>{boardGradeText(r.board)}</span>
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
    manyLines: true,
    className: "min-w-36",
  },
  { header: "Route", priority: 1, value: (r) => r.route, manyLines: true, className: "min-w-20" },
  // Where the job is now: its first step not done, before it starts too; blank once all are.
  { header: "Current machine", value: (r) => currentMachineText(r.nextMachineCode) },
  { header: "Pallets", priority: 2, value: (r) => r.pallets, numeric: true, format: formatInteger },
];

/** The steps on the list planned with no run speed, by machine, most first. */
const noSpeedOf = (rows: ReadonlyArray<Row>) =>
  noSpeedWork(
    rows.flatMap((r) =>
      r.noSpeedMachines.map((machineCode) => ({ machineCode, runSpeed: 0, remainingQty: 1 })),
    ),
  );

const boardLabel: Record<(typeof boardFilters)[number], string> = {
  in_stock: "Board in stock",
  short: "Board short",
};

function ProductionPlanPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });
  const today = useToday();
  const to = (search.to ?? addDays(today, 14)) as IsoDate;
  // A value typed into the address that can't be a code or an order number is left out.
  const customerCode = codeOf(search.customer);
  const orderNo = search.order === undefined ? undefined : positive(String(search.order));
  const atom = productionPlanQuery({
    dueTo: to,
    ...(search.from ? { dueFrom: search.from as IsoDate } : {}),
    ...(customerCode ? { customerCode } : {}),
    ...(orderNo ? { orderNo } : {}),
    ...(search.board ? { board: search.board } : {}),
    ...(search.machine ? { currentMachineCode: search.machine } : {}),
    ...followPayload(search),
  });

  const empty = orderNo
    ? `No outstanding jobs for order ${orderNo} due by ${date(to)} with these filters. If it is due later, move Due by later.`
    : "No jobs due in this range.";

  return (
    <Page width="full">
      <PageHeader
        eyebrow="Planning"
        title="Production plan"
        description="Jobs due by a date with their order, route and board: the grade, its supplier and PO, when it is due and the board in stock. Pick Board in stock to see what can run now."
        actions={
          <ClientOnly
            fallback={
              <ReportActions filename="" columns={columns} rows={undefined} print={undefined} />
            }
          >
            <Actions
              atom={atom}
              to={to}
              rep={search.rep}
              facts={[
                ["Due", search.from ? `${date(search.from)} to ${date(to)}` : `by ${date(to)}`],
                ["Customer", customerCode ?? "All"],
                ...(orderNo ? ([["Sales order", String(orderNo)]] as const) : []),
                ["Board", search.board ? boardLabel[search.board] : "All"],
                ...(search.machine
                  ? ([["Current machine", currentMachineText(search.machine)]] as const)
                  : []),
                ...(search.starred ? ([["Starred", "Only"]] as const) : []),
              ]}
              empty={empty}
            />
          </ClientOnly>
        }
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
            <PeriodFilter from={search.from} to={to} onChange={setSearch} />
            <ClientOnly
              fallback={
                <SelectFilter label="Customer" value={undefined} options={[]} onChange={() => {}} />
              }
            >
              <CustomerFilter
                value={search.customer}
                onChange={(customer) => setSearch({ customer })}
              />
            </ClientOnly>
            <SearchFilter
              label="Sales order"
              placeholder="Order number"
              className="grid w-full gap-1.5 sm:w-32"
              value={orderNo ? String(orderNo) : ""}
              onChange={(order) => {
                // Text that is not a number yet is left in the box, not sent.
                const n = positive(order);
                if (n !== undefined || order.trim() === "") setSearch({ order: n });
              }}
            />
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
            <>
              <NoSpeedNotice work={noSpeedOf(rows)} className="print:hidden" />
              <ReportTable
                label="Production plan"
                rows={rows}
                columns={columns}
                rowKey={(r) => String(r.woNo)}
                empty={empty}
              />
            </>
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
  rep,
  facts,
  empty,
}: {
  readonly atom: ReturnType<typeof productionPlanQuery>;
  readonly to: string;
  readonly rep: string | undefined;
  readonly facts: ReadonlyArray<readonly [string, string]>;
  readonly empty: string;
}) {
  const result = useAtomValue(atom);
  const repName = useRepName(rep);
  // Every job: the buttons wait for the last page.
  const rows = everyRow(result);
  return (
    <ReportActions
      filename={`production-plan-to-${to}`}
      columns={columns}
      rows={rows}
      print={
        rows && {
          title: "Production plan",
          eyebrow: "Planning",
          parameters: [...facts, ["Rep", repName]],
          tables: [
            printTable({
              columns: productionPlanPrint,
              rows,
              rowKey: (r) => String(r.woNo),
              empty,
            }),
          ],
        }
      }
    />
  );
}
