import type { CustomerStockStatusLine } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import { CustomerFilter } from "@/components/account-filter";
import { CheckboxFilter } from "@/components/filters";
import { CustomerLink, OrderLink, PartLink } from "@/components/links";
import { QueryView } from "@/components/query-view";
import type { ReportColumn } from "@/components/report/report";
import { dateColumn, quantity } from "@/components/report/report-columns";
import { accountCode } from "@/components/report/stock-filters";
import { StockReportPage, StockReportResult } from "@/components/report/stock-report";
import { useReportSearch } from "@/components/report/use-report-search";
import { boolean, searchParams, string } from "@/lib/search-params";
import { stockKey } from "@/rpc/stock";
import { RlOneClient } from "@/rpc-client";

export const Route = createFileRoute("/_staff/reports/customer-stock-status")({
  validateSearch: searchParams({
    customer: string,
    ordered: boolean,
    detail: boolean,
  }),
  component: CustomerStockStatusPage,
});

/** A part, or with order detail one row per open order line of it. */
interface Row {
  readonly key: string;
  readonly line: CustomerStockStatusLine;
  readonly order: CustomerStockStatusLine["orders"][number] | null;
}

const rowsOf = (lines: ReadonlyArray<CustomerStockStatusLine>, detail: boolean) =>
  lines.flatMap(
    (line): ReadonlyArray<Row> =>
      detail && line.orders.length > 0
        ? line.orders.map((order) => ({
            key: `${line.partId}-${order.orderNo}-${order.lineNo}`,
            line,
            order,
          }))
        : [{ key: String(line.partId), line, order: null }],
  );

const partColumns: ReadonlyArray<ReportColumn<Row>> = [
  {
    header: "Customer",
    value: (r) => r.line.customerCode,
    cell: (r) => <CustomerLink code={r.line.customerCode} />,
  },
  {
    header: "Customer name",
    priority: 2,
    value: (r) => r.line.customerName,
    className: "max-w-[12rem] truncate",
  },
  {
    header: "Item",
    value: (r) => r.line.partNo,
    cell: (r) => <PartLink partId={r.line.partId}>{r.line.partNo}</PartLink>,
  },
  { header: "Description", value: (r) => r.line.description, className: "max-w-xs truncate" },
  { header: "Stock", value: (r) => r.line.physical, ...quantity },
  { header: "Allocated", priority: "phone", value: (r) => r.line.allocated, ...quantity },
  { header: "Free", value: (r) => r.line.free, ...quantity },
  { header: "In production", priority: "phone", value: (r) => r.line.inProduction, ...quantity },
  { header: "Ordered", value: (r) => r.line.ordered, ...quantity },
  { header: "Balance", value: (r) => r.line.balance, ...quantity },
];

const summaryColumns: ReadonlyArray<ReportColumn<Row>> = [
  dateColumn("Next due", (r) => r.line.nextDueOn),
];

const orderColumns: ReadonlyArray<ReportColumn<Row>> = [
  { header: "Customer PO", value: (r) => r.order?.customerPo ?? null },
  {
    header: "Order",
    value: (r) => (r.order ? `${r.order.orderNo}/${r.order.lineNo}` : null),
    cell: (r) =>
      r.order ? (
        <OrderLink orderNo={r.order.orderNo}>
          {r.order.orderNo}/{r.order.lineNo}
        </OrderLink>
      ) : (
        "—"
      ),
  },
  dateColumn("Due", (r) => r.order?.dueOn ?? null),
  { header: "Outstanding", value: (r) => r.order?.outstanding ?? null, ...quantity },
];

function CustomerStockStatusPage() {
  const [search, setSearch] = useReportSearch(Route);

  const customerCode = accountCode(search.customer);
  const detail = search.detail ?? false;
  const atom = RlOneClient.query(
    "customerStockStatus",
    {
      ...(customerCode ? { customerCode } : {}),
      ...(search.ordered ? { orderedOnly: true } : {}),
    },
    { reactivityKeys: [stockKey] },
  );

  return (
    <StockReportPage
      title="Customer stock status"
      description="Each customer's finished stock against their open order lines. Balance = stock − ordered; below zero the orders need more than is in stock."
      filters={
        <>
          <CustomerFilter
            value={search.customer}
            onChange={(value) => setSearch({ customer: value })}
          />
          <CheckboxFilter
            label="Only parts on order"
            checked={search.ordered ?? false}
            onChange={(checked) => setSearch({ ordered: checked || undefined })}
          />
          <CheckboxFilter
            label="Show each order line"
            checked={detail}
            onChange={(checked) => setSearch({ detail: checked || undefined })}
          />
        </>
      }
    >
      <QueryView atom={atom}>
        {(lines) => (
          <StockReportResult
            name="customer-stock-status"
            rows={rowsOf(lines, detail)}
            columns={[...partColumns, ...(detail ? orderColumns : summaryColumns)]}
            rowKey={(r) => r.key}
            criteria={[
              customerCode ? `Customer ${customerCode}` : "Every customer",
              ...(search.ordered ? ["Parts on order only"] : []),
            ]}
            empty="No customer stock or open orders match."
          />
        )}
      </QueryView>
    </StockReportPage>
  );
}
