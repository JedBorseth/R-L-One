import { useAtomValue } from "@effect/atom-react";
import {
  HOME_CURRENCY,
  type OutstandingOrderLine,
  type PurchaseOrderBookLine,
} from "@rl-one/domain";
import { itemNumber } from "@rl-one/domain/literals";
import { ClientOnly } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type * as Atom from "effect/reactivity/Atom";
import type { ReactNode } from "react";
import { Page, PageHeader, Panel } from "@/components/app/page";
import { ListHead } from "@/components/data-table/frozen";
import { SearchFilter } from "@/components/filters";
import {
  CustomerLink,
  JobLink,
  OrderLink,
  PartLink,
  PurchaseOrderLink,
  SpecLink,
  SupplierLink,
} from "@/components/links";
import { outstandingHomeValue, outstandingValue } from "@/components/purchasing/po-meta";
import { QueryView } from "@/components/query-view";
import { date, formatDate, formatMoney, formatNumber, label, todayIso } from "@/lib/format";
import {
  ReportActions,
  type ReportColumn,
  type ReportGrouping,
  ReportParameters,
  ReportTable,
} from "./report";

/**
 * The order book reports (outstanding sales orders, purchase orders) on the shared report
 * pieces: a header with Print and Download CSV, the parameters that print, the filters
 * (screen only) and the table.
 */

type Rows<T> = Atom.Atom<AsyncResult.AsyncResult<ReadonlyArray<T>, unknown>>;

export function OrderReportPage<T>({
  title,
  description,
  filename,
  atom,
  columns,
  rowKey,
  groupBy,
  parameters,
  filters,
  empty,
}: {
  readonly title: string;
  readonly description: string;
  /** CSV file name stem; today's date is added. */
  readonly filename: string;
  readonly atom: Rows<T>;
  readonly columns: ReadonlyArray<ReportColumn<T>>;
  readonly rowKey: (row: T) => string;
  readonly groupBy?: ReportGrouping<T>;
  readonly parameters: ReadonlyArray<readonly [string, ReactNode]>;
  readonly filters: ReactNode;
  readonly empty: string;
}) {
  const name = `${filename}-${todayIso()}`;
  return (
    <Page>
      <PageHeader
        eyebrow="Reports"
        title={title}
        description={description}
        actions={
          <ClientOnly
            fallback={<ReportActions filename={name} columns={columns} rows={undefined} />}
          >
            <LoadedActions atom={atom} filename={name} columns={columns} />
          </ClientOnly>
        }
      />
      <ReportParameters facts={[...parameters, ["Printed", formatDate(todayIso())]]} />
      <Panel contentClassName="space-y-4 print:p-0" className="print:shadow-none">
        <ListHead className="print:hidden">{filters}</ListHead>
        <QueryView atom={atom}>
          {(rows) => (
            <ReportTable
              label={title}
              rows={rows}
              columns={columns}
              rowKey={rowKey}
              groupBy={groupBy}
              empty={empty}
            />
          )}
        </QueryView>
      </Panel>
    </Page>
  );
}

function LoadedActions<T>({
  atom,
  filename,
  columns,
}: {
  readonly atom: Rows<T>;
  readonly filename: string;
  readonly columns: ReadonlyArray<ReportColumn<T>>;
}) {
  const result = useAtomValue(atom);
  const rows = AsyncResult.isSuccess(result) ? result.value : undefined;
  return <ReportActions filename={filename} columns={columns} rows={rows} />;
}

/** An account code typed into a filter, upper-cased; undefined unless it can be one. */
export const codeOf = (value: string | undefined) => {
  const code = value?.trim().toUpperCase();
  return code && /^[A-Z0-9]{1,10}$/.test(code) ? code : undefined;
};

/** A customer or supplier code filter (upper-cased as typed). */
export function CodeFilter({
  label: name,
  value,
  onChange,
}: {
  readonly label: string;
  readonly value: string | undefined;
  readonly onChange: (value: string | undefined) => void;
}) {
  return (
    <SearchFilter
      label={name}
      value={value ?? ""}
      placeholder="Account code"
      className="grid w-full gap-1.5 sm:w-36"
      onChange={(next) => onChange(next.trim().toUpperCase() || undefined)}
    />
  );
}

/** "12/01/26 to 12/14/26", "from 12/01/26", or "Any". */
export const rangeText = (from: string | undefined, to: string | undefined) => {
  if (from && to) return from === to ? date(from) : `${date(from)} to ${date(to)}`;
  if (from) return `from ${date(from)}`;
  if (to) return `to ${date(to)}`;
  return "Any";
};

const qtyFormat = (value: number) => formatNumber(value);
const moneyFormat = (value: number) => formatMoney(value);

// ---------------------------------------------------------------------------------------
// Outstanding sales order lines

type Outstanding = OutstandingOrderLine;

/** "10 CORR done · 20 DIE 03/20/33", the job's routing on one line. */
export const routingText = (line: Outstanding) =>
  line.routing
    .map((step) =>
      [
        step.seq,
        step.machineCode,
        step.operationCode,
        step.complete ? "done" : step.plannedOn ? date(step.plannedOn) : null,
      ]
        .filter((part) => part !== null && part !== "")
        .join(" "),
    )
    .join(" · ");

export const outstandingColumns = {
  due: { header: "Due", value: (l) => l.dueOn, cell: (l) => date(l.dueOn) },
  ordered: {
    header: "Ordered",
    priority: 2,
    value: (l) => l.orderDate,
    cell: (l) => date(l.orderDate),
  },
  order: {
    header: "Order",
    value: (l) => `${l.orderNo}/${l.lineNo}`,
    cell: (l) => (
      <OrderLink orderNo={l.orderNo}>
        {l.orderNo}/{l.lineNo}
      </OrderLink>
    ),
  },
  customer: {
    header: "Customer",
    value: (l) => l.customerCode,
    cell: (l) => <CustomerLink code={l.customerCode} />,
  },
  customerName: {
    header: "Customer name",
    value: (l) => l.customerName,
    className: "max-w-48 truncate",
  },
  customerPo: { header: "Customer PO", priority: 2, value: (l) => l.customerPo },
  part: {
    header: "Item",
    value: (l) => l.partNo,
    cell: (l) => <PartLink partId={l.partId}>{l.partNo}</PartLink>,
  },
  description: {
    header: "Description",
    priority: 1,
    value: (l) => l.description,
    className: "max-w-56 truncate",
  },
  quantity: {
    header: "Ordered qty",
    priority: 1,
    value: (l) => l.quantity,
    numeric: true,
    format: qtyFormat,
  },
  despatched: {
    header: "Shipped",
    priority: 2,
    value: (l) => l.despatchedQty,
    numeric: true,
    format: qtyFormat,
  },
  outstanding: {
    header: "Outstanding",
    value: (l) => l.outstandingQty,
    numeric: true,
    format: qtyFormat,
    total: "sum",
  },
  freeStock: {
    header: "Free stock",
    priority: 1,
    value: (l) => l.freeStock,
    numeric: true,
    format: qtyFormat,
  },
  value: {
    header: "Value",
    priority: 2,
    value: (l) => l.outstandingValue,
    numeric: true,
    format: moneyFormat,
    total: "sum",
  },
  job: {
    header: "Job",
    priority: 1,
    value: (l) => l.worksOrderNo,
    cell: (l) => (l.worksOrderNo ? <JobLink woNo={l.worksOrderNo} /> : "—"),
  },
  routing: {
    header: "Routing",
    priority: 2,
    value: routingText,
    className: "min-w-48 whitespace-normal",
  },
} satisfies Record<string, ReportColumn<Outstanding>>;

export const outstandingKey = (l: Outstanding) => String(l.lineId);

// ---------------------------------------------------------------------------------------
// Purchase order lines

type PoLine = PurchaseOrderBookLine;

const cents = (value: number | null) => (value === null ? null : Math.round(value * 100) / 100);

export const poColumns = {
  po: {
    header: "PO",
    value: (l) => `${l.poNo}/${l.lineNo}`,
    cell: (l) => (
      <PurchaseOrderLink poNo={l.poNo}>
        {l.poNo}/{l.lineNo}
      </PurchaseOrderLink>
    ),
  },
  ordered: {
    header: "Ordered",
    priority: 2,
    value: (l) => l.orderDate,
    cell: (l) => date(l.orderDate),
  },
  due: { header: "Due", value: (l) => l.dueOn, cell: (l) => date(l.dueOn) },
  supplier: {
    header: "Supplier",
    value: (l) => l.supplierCode,
    cell: (l) => <SupplierLink code={l.supplierCode} />,
  },
  supplierName: {
    header: "Supplier name",
    priority: 1,
    value: (l) => l.supplierName,
    className: "max-w-48 truncate",
  },
  category: { header: "Category", priority: 3, value: (l) => label(l.category) },
  part: {
    header: "Part",
    value: (l) => l.partNo,
    cell: (l) => (l.partId ? <PartLink partId={l.partId}>{l.partNo ?? l.partId}</PartLink> : "—"),
  },
  description: {
    header: "Description",
    priority: 1,
    value: (l) => l.description,
    className: "max-w-56 truncate",
  },
  quantity: {
    header: "Qty",
    priority: 2,
    value: (l) => l.quantity,
    numeric: true,
    format: qtyFormat,
  },
  received: {
    header: "Received",
    priority: 2,
    value: (l) => l.receivedQty,
    numeric: true,
    format: qtyFormat,
  },
  outstanding: {
    header: "Outstanding",
    value: (l) => l.outstandingQty,
    numeric: true,
    format: qtyFormat,
  },
  unit: { header: "Unit", priority: 3, value: (l) => l.unitCode },
  value: {
    header: "Value",
    priority: 2,
    value: (l) => l.value,
    numeric: true,
    format: moneyFormat,
  },
  /** What the PO's own values are in; only the home-currency columns add up. */
  currency: { header: "Currency", priority: 2, value: (l) => l.currencyCode },
  homeValue: {
    header: `Value (${HOME_CURRENCY})`,
    priority: 1,
    value: (l) => l.homeValue,
    numeric: true,
    format: moneyFormat,
    total: "sum",
  },
  outstandingValue: {
    header: "Outstanding value",
    priority: 2,
    value: (l) => cents(outstandingValue(l)),
    numeric: true,
    format: moneyFormat,
  },
  outstandingHomeValue: {
    header: `Outstanding value (${HOME_CURRENCY})`,
    priority: 1,
    value: (l) => cents(outstandingHomeValue(l)),
    numeric: true,
    format: moneyFormat,
    total: "sum",
  },
  receivedValue: {
    header: "Received value",
    priority: 3,
    value: (l) => l.receivedValue,
    numeric: true,
    format: moneyFormat,
    total: "sum",
  },
  job: {
    header: "Job",
    priority: 2,
    value: (l) => l.worksOrderNo,
    cell: (l) => (l.worksOrderNo ? <JobLink woNo={l.worksOrderNo} /> : "—"),
  },
  customer: {
    header: "Customer",
    priority: 2,
    value: (l) => l.customerCode,
    cell: (l) => (l.customerCode ? <CustomerLink code={l.customerCode} /> : "—"),
  },
  spec: {
    header: "Item",
    priority: 2,
    value: (l) => (l.specNo === null ? null : itemNumber(l.specNo, l.specVersionNo)),
    cell: (l) =>
      l.specNo === null ? "—" : <SpecLink specNo={l.specNo} versionNo={l.specVersionNo} />,
  },
  status: { header: "Status", priority: 1, value: (l) => label(l.status) },
} satisfies Record<string, ReportColumn<PoLine>>;

export const poKey = (l: PoLine) => String(l.id);
