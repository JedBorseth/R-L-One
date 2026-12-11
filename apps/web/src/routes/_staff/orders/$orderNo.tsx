import type { DespatchSummary, SalesOrderCharge, SalesOrderLine } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import { type Column, DataTable } from "@/components/data-table";
import { DetailList } from "@/components/detail-list";
import {
  CustomerLink,
  DespatchLink,
  InvoiceLink,
  JobLink,
  PartLink,
  SpecLink,
} from "@/components/links";
import { Page, ReadOnlyNote, Section } from "@/components/page";
import { ErrorMessage, QueryView } from "@/components/query-view";
import { StatusBadge } from "@/components/status-badge";
import { date, dateTime, label, money, price, qty, text } from "@/lib/format";
import { RlOneClient } from "@/rpc-client";

export const Route = createFileRoute("/_staff/orders/$orderNo")({ component: OrderPage });

function OrderPage() {
  const params = Route.useParams();
  const orderNo = Number(params.orderNo);
  if (!Number.isInteger(orderNo) || orderNo <= 0) {
    return (
      <Page title="Sales order">
        <ErrorMessage message={`"${params.orderNo}" is not an order number.`} />
      </Page>
    );
  }
  return <OrderView orderNo={orderNo} />;
}

const lineColumns: ReadonlyArray<Column<SalesOrderLine>> = [
  { header: "Line", cell: (l) => l.lineNo, numeric: true },
  {
    header: "Part / spec",
    cell: (l) => (
      <span className="flex flex-col">
        <PartLink partId={l.partId}>{l.partNo}</PartLink>
        {l.specNo != null && <SpecLink specNo={l.specNo} versionNo={l.versionNo} />}
      </span>
    ),
  },
  {
    header: "Description",
    cell: (l) => text(l.description),
    className: "max-w-xs whitespace-normal",
  },
  { header: "Type", cell: (l) => label(l.orderType) },
  { header: "Qty", cell: (l) => qty(l.quantity), numeric: true },
  { header: "Price", cell: (l) => `${price(l.price)} ${l.priceUnitCode}`, numeric: true },
  { header: "Value", cell: (l) => money(l.lineValue), numeric: true },
  { header: "Due", cell: (l) => date(l.dueOn) },
  { header: "Despatched", cell: (l) => qty(l.despatchedQty), numeric: true },
  { header: "Outstanding", cell: (l) => qty(l.outstandingQty), numeric: true },
  { header: "Job", cell: (l) => (l.worksOrderNo ? <JobLink woNo={l.worksOrderNo} /> : "—") },
  { header: "Status", cell: (l) => <StatusBadge status={l.status} /> },
];

const chargeColumns: ReadonlyArray<Column<SalesOrderCharge>> = [
  { header: "Description", cell: (c) => c.description },
  { header: "Value", cell: (c) => money(c.value), numeric: true },
  { header: "Recurring", cell: (c) => (c.recurring ? "Every despatch" : "Once") },
  { header: "Invoiced", cell: (c) => (c.invoiced ? "Yes" : "No") },
];

const despatchColumns: ReadonlyArray<Column<DespatchSummary>> = [
  { header: "Despatch", cell: (d) => <DespatchLink despatchNo={d.despatchNo} /> },
  { header: "Date", cell: (d) => date(d.despatchDate) },
  { header: "Lines", cell: (d) => d.lineCount, numeric: true },
  { header: "Quantity", cell: (d) => qty(d.totalQuantity), numeric: true },
  { header: "Haulier", cell: (d) => text(d.haulier) },
  {
    header: "Invoice",
    cell: (d) => (d.invoiceNo ? <InvoiceLink invoiceNo={d.invoiceNo} /> : "—"),
  },
  { header: "Invoice total", cell: (d) => money(d.invoiceTotal), numeric: true },
  { header: "Status", cell: (d) => <StatusBadge status={d.status} /> },
];

function OrderView({ orderNo }: { orderNo: number }) {
  const atom = RlOneClient.query("getSalesOrder", { orderNo });
  const despatchesAtom = RlOneClient.query("listDespatches", { orderNo, limit: 200 });

  return (
    <QueryView atom={atom}>
      {(order) => (
        <Page
          title={
            <span className="flex flex-wrap items-center gap-2">
              Sales order {order.orderNo}
              <StatusBadge status={order.status} />
            </span>
          }
          description={
            <span>
              <CustomerLink code={order.customerCode} /> {order.customerName}
            </span>
          }
        >
          <Section title="Order">
            <DetailList
              items={[
                ["Customer", order.customerName],
                ["Order date", date(order.orderDate)],
                ["Customer PO", text(order.customerPo)],
                [
                  "Delivery address",
                  order.deliveryAddressId ? `#${order.deliveryAddressId}` : "Account address",
                ],
                ["Special instructions", text(order.specialInstructions)],
                ["Status", label(order.status)],
                ["Entered", dateTime(order.createdAt)],
                ["Updated", dateTime(order.updatedAt)],
              ]}
            />
          </Section>
          <Section title="Lines">
            <DataTable
              rows={order.lines}
              columns={lineColumns}
              rowKey={(l) => l.id}
              empty="No lines."
            />
          </Section>
          <Section title="Charges">
            <DataTable
              rows={order.charges}
              columns={chargeColumns}
              rowKey={(c) => c.id}
              empty="No extra charges."
            />
          </Section>
          <Section title="Despatches">
            <QueryView atom={despatchesAtom}>
              {(rows) => (
                <DataTable
                  rows={rows}
                  columns={despatchColumns}
                  rowKey={(d) => d.despatchNo}
                  limit={200}
                  empty="Nothing despatched yet."
                />
              )}
            </QueryView>
          </Section>
          <ReadOnlyNote />
        </Page>
      )}
    </QueryView>
  );
}
