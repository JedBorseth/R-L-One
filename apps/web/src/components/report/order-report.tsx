import { useAtomValue } from "@effect/atom-react";
import type { OutstandingOrderLine, PurchaseOrderBookLine } from "@rl-one/domain";
import { itemNumber } from "@rl-one/domain/literals";
import { ClientOnly } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import type { ReactNode } from "react";
import { Page, PageHeader, Panel } from "@/components/app/page";
import { ListHead } from "@/components/data-table/frozen";
import {
  CustomerLink,
  JobLink,
  OrderLink,
  PartLink,
  PurchaseOrderLink,
  SpecLink,
  SupplierLink,
} from "@/components/links";
import { fillColumn, OneLine } from "@/components/one-line";
import { hasNoPrice, homeValue, outstandingValue } from "@/components/purchasing/po-meta";
import { QueryView } from "@/components/query-view";
import {
  date,
  formatMoney,
  formatMoneyIn,
  formatNumber,
  price as formatPrice,
  label,
  todayIso,
} from "@/lib/format";
import { ReportActions, type ReportColumn, type ReportGrouping, ReportTable } from "./report";
import type { ReportNote } from "./report-notes";
import { printTable, type ReportPrint } from "./report-print";
import { ReportNotes } from "./valuation-notes";

/**
 * The order book reports (outstanding sales orders, purchase orders) on the shared report
 * pieces: a header with Print (a PDF with the parameters) and Download CSV, the filters
 * (screen only) and the table.
 */

type Rows<T> = Atom.Atom<AsyncResult.AsyncResult<ReadonlyArray<T>, unknown>>;

const noNotes: Rows<ReportNote> = Atom.make(AsyncResult.success([]));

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
  notes,
  notesFrom = noNotes,
  summary,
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
  /** What the report was run for, as words: printed under its name. */
  readonly parameters: ReadonlyArray<readonly [string, string]>;
  readonly filters: ReactNode;
  /** What the figures leave out: over the table, printed and in the CSV. */
  readonly notes?: (rows: ReadonlyArray<T>) => ReadonlyArray<ReportNote>;
  /** More of them, for a report whose rows don't say what is left out. */
  readonly notesFrom?: Rows<ReportNote>;
  /** What stands above the table: figures. */
  readonly summary?: ReactNode;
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
            fallback={
              <ReportActions filename={name} columns={columns} rows={undefined} print={undefined} />
            }
          >
            <LoadedActions
              atom={atom}
              filename={name}
              columns={columns}
              notesFrom={notesFrom}
              print={(rows, more) => ({
                title,
                description,
                parameters,
                notes: [...more, ...(notes?.(rows) ?? [])],
                tables: [printTable({ columns, rows, rowKey, groupBy, empty })],
              })}
            />
          </ClientOnly>
        }
      />
      <Panel contentClassName="space-y-4 print:p-0" className="print:shadow-none">
        <ListHead className="print:hidden">{filters}</ListHead>
        {summary}
        {notesFrom !== noNotes && (
          <QueryView atom={notesFrom} loading={null}>
            {(more) => <ReportNotes notes={more} />}
          </QueryView>
        )}
        <QueryView atom={atom}>
          {(rows) => (
            <div className="space-y-4">
              <ReportNotes notes={notes?.(rows) ?? []} />
              <ReportTable
                label={title}
                rows={rows}
                columns={columns}
                rowKey={rowKey}
                groupBy={groupBy}
                empty={empty}
              />
            </div>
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
  notesFrom,
  print,
}: {
  readonly atom: Rows<T>;
  readonly filename: string;
  readonly columns: ReadonlyArray<ReportColumn<T>>;
  readonly notesFrom: Rows<ReportNote>;
  readonly print: (rows: ReadonlyArray<T>, notes: ReadonlyArray<ReportNote>) => ReportPrint;
}) {
  const result = useAtomValue(atom);
  const notes = useAtomValue(notesFrom);
  // Not before its notes: a copy never leaves out what the figures are missing.
  const rows =
    AsyncResult.isSuccess(result) && AsyncResult.isSuccess(notes) ? result.value : undefined;
  return (
    <ReportActions
      filename={filename}
      columns={columns}
      rows={rows}
      print={rows && AsyncResult.isSuccess(notes) ? print(rows, notes.value) : undefined}
    />
  );
}

/** An account code typed into a filter, upper-cased; undefined unless it can be one. */
export const codeOf = (value: string | undefined) => {
  const code = value?.trim().toUpperCase();
  return code && /^[A-Z0-9]{1,10}$/.test(code) ? code : undefined;
};

/** "12/01/26 to 12/14/26", "from 12/01/26", or "Any". */
export const rangeText = (from: string | undefined, to: string | undefined) => {
  if (from && to) return from === to ? date(from) : `${date(from)} to ${date(to)}`;
  if (from) return `from ${date(from)}`;
  if (to) return `to ${date(to)}`;
  return "Any";
};

const qtyFormat = (value: number) => formatNumber(value);
const moneyFormat = (value: number) => formatMoney(value);
const priceFormat = (value: number) => formatPrice(value);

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
    header: "Value (C$)",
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
    className: fillColumn,
    cell: (l) => (
      <OneLine fill className="min-w-48">
        {routingText(l)}
      </OneLine>
    ),
  },
} satisfies Record<string, ReportColumn<Outstanding>>;

export const outstandingKey = (l: Outstanding) => String(l.lineId);

// ---------------------------------------------------------------------------------------
// Purchase order lines

type PoLine = PurchaseOrderBookLine;

/** A total of the lines' `value` in Canadian dollars; lines with no rate to convert at are left out. */
const homeTotal = (value: (l: PoLine) => number | null) => (lines: ReadonlyArray<PoLine>) =>
  lines.reduce((sum, l) => {
    const home = homeValue(l);
    return sum + (home && l.value ? ((value(l) ?? 0) * home) / l.value : 0);
  }, 0);

/** Said by the reports that total `poColumns`' money; `purchaseOrderNotes` says what is left out. */
export const PO_TOTALS_NOTE = "Totals are in C$ at each PO's exchange rate.";

/** A line nobody has put a price on yet: not known, and no $0.00. */
const NO_PRICE = "No price";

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
  // The line's price and what it is for (OrderlineBOX `PCKe007` lists "price and unit").
  price: {
    header: "Price",
    priority: 2,
    value: (l) => (hasNoPrice(l) ? NO_PRICE : l.price),
    numeric: true,
    format: priceFormat,
  },
  pricePer: {
    header: "Per",
    priority: 2,
    value: (l) =>
      l.priceBasis === "per_msf" ? "MSF" : l.priceBasis === "per_ton" ? "ton" : l.unitCode,
  },
  discount: {
    header: "Disc %",
    priority: 3,
    value: (l) => (l.discountPct > 0 ? l.discountPct : null),
    numeric: true,
    format: qtyFormat,
  },
  value: {
    header: "Value",
    priority: 2,
    value: (l) => (hasNoPrice(l) ? NO_PRICE : l.value),
    cell: (l) => (hasNoPrice(l) ? NO_PRICE : formatMoneyIn(l.value, l)),
    numeric: true,
    format: moneyFormat,
    total: homeTotal((l) => l.value),
  },
  /** What is still to come on the line: its value less what has been received. */
  outstandingValue: {
    header: "Outstanding value",
    priority: 2,
    value: (l) => {
      if (hasNoPrice(l)) return NO_PRICE;
      const value = outstandingValue(l);
      return value === null ? null : Math.round(value * 100) / 100;
    },
    cell: (l) => (hasNoPrice(l) ? NO_PRICE : formatMoneyIn(outstandingValue(l), l)),
    numeric: true,
    format: moneyFormat,
    total: homeTotal(outstandingValue),
  },
  receivedValue: {
    header: "Received value",
    priority: 3,
    value: (l) => l.receivedValue,
    cell: (l) => formatMoneyIn(l.receivedValue, l),
    numeric: true,
    format: moneyFormat,
    total: homeTotal((l) => l.receivedValue),
  },
  currency: { header: "Currency", priority: 3, value: (l) => l.currencyCode },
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
