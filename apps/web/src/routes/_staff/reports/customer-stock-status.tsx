import type { CustomerStockStatusLine } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import { CustomerFilter } from "@/components/account-filter";
import { CheckboxFilter, FilterBar } from "@/components/filters";
import { CustomerLink, OrderLink, PartLink } from "@/components/links";
import { QueryView } from "@/components/query-view";
import { accountCode } from "@/components/report/stock-filters";
import {
  type StockReportColumn,
  StockReportPage,
  StockReportResult,
} from "@/components/report/stock-report";
import { boolean, searchParams, string } from "@/lib/search-params";
import { stockKey } from "@/rpc/stock";
import { RlOneClient } from "@/rpc-client";

const reportSearch = searchParams({
  customer: string,
  ordered: boolean,
  detail: boolean,
});

export const Route = createFileRoute("/_staff/reports/customer-stock-status")({
  validateSearch: reportSearch,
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

const partColumns: ReadonlyArray<StockReportColumn<Row>> = [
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
  { header: "Stock", value: (r) => r.line.physical, format: "qty" },
  { header: "Allocated", priority: "phone", value: (r) => r.line.allocated, format: "qty" },
  { header: "Free", value: (r) => r.line.free, format: "qty" },
  { header: "In production", priority: "phone", value: (r) => r.line.inProduction, format: "qty" },
  { header: "Ordered", value: (r) => r.line.ordered, format: "qty" },
  { header: "Balance", value: (r) => r.line.balance, format: "qty" },
];

const summaryColumns: ReadonlyArray<StockReportColumn<Row>> = [
  { header: "Next due", value: (r) => r.line.nextDueOn, format: "date" },
];

const orderColumns: ReadonlyArray<StockReportColumn<Row>> = [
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
  { header: "Due", value: (r) => r.order?.dueOn ?? null, format: "date" },
  { header: "Outstanding", value: (r) => r.order?.outstanding ?? null, format: "qty" },
];

function CustomerStockStatusPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });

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
        <FilterBar>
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
        </FilterBar>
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
