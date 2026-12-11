import type { GoodsReceiptSummary, PurchaseOrderLine } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import { type Column, DataTable } from "@/components/data-table";
import { DetailList } from "@/components/detail-list";
import { GoodsReceiptLink, JobLink, OrderLink, PartLink, SupplierLink } from "@/components/links";
import { Page, ReadOnlyNote, Section } from "@/components/page";
import { ErrorMessage, QueryView } from "@/components/query-view";
import { StatusBadge } from "@/components/status-badge";
import { date, dateTime, label, money, price, qty, text } from "@/lib/format";
import { RlOneClient } from "@/rpc-client";

export const Route = createFileRoute("/_staff/purchase-orders/$poNo")({
  component: PurchaseOrderPage,
});

const lineColumns: ReadonlyArray<Column<PurchaseOrderLine>> = [
  { header: "Line", cell: (l) => l.lineNo, numeric: true },
  {
    header: "Part",
    cell: (l) => (l.partId ? <PartLink partId={l.partId}>{l.partNo ?? l.partId}</PartLink> : "—"),
  },
  { header: "Description", cell: (l) => text(l.description), className: "max-w-xs truncate" },
  { header: "Qty", cell: (l) => qty(l.quantity), numeric: true },
  { header: "Unit", cell: (l) => l.unitCode },
  { header: "Price", cell: (l) => price(l.price), numeric: true },
  { header: "Basis", cell: (l) => (l.priceBasis === "per_msf" ? "Per MSF" : "Per unit") },
  { header: "Sheet ft²", cell: (l) => qty(l.sheetFt2), numeric: true },
  { header: "Disc. %", cell: (l) => (l.discountPct ? qty(l.discountPct) : ""), numeric: true },
  { header: "Due", cell: (l) => date(l.dueOn) },
  { header: "Job", cell: (l) => (l.worksOrderNo ? <JobLink woNo={l.worksOrderNo} /> : "—") },
  { header: "Received", cell: (l) => qty(l.receivedQty), numeric: true },
  { header: "Outstanding", cell: (l) => qty(l.outstandingQty), numeric: true },
  { header: "Value", cell: (l) => money(l.value), numeric: true },
  { header: "Status", cell: (l) => <StatusBadge status={l.status} /> },
];

const receiptColumns: ReadonlyArray<Column<GoodsReceiptSummary>> = [
  { header: "GRN", cell: (r) => <GoodsReceiptLink grnNo={r.grnNo} /> },
  { header: "Received", cell: (r) => date(r.receivedOn) },
  { header: "Advice no.", cell: (r) => text(r.supplierAdviceNo) },
  { header: "Lines", cell: (r) => r.lineCount, numeric: true },
  { header: "Quantity", cell: (r) => qty(r.totalQuantity), numeric: true },
];

function PurchaseOrderPage() {
  const { poNo } = Route.useParams();
  const number = Number(poNo);
  if (!Number.isInteger(number) || number <= 0) {
    return (
      <Page title="Purchase order">
        <ErrorMessage message={`"${poNo}" is not a purchase order number.`} />
      </Page>
    );
  }
  const atom = RlOneClient.query("getPurchaseOrder", { poNo: number });

  return (
    <QueryView atom={atom}>
      {(po) => (
        <Page
          title={
            <span className="flex flex-wrap items-center gap-2">
              Purchase order {po.poNo}
              <StatusBadge status={po.status} />
            </span>
          }
          description={`${label(po.type)} PO to ${po.supplierName}.`}
        >
          <Section title="Order">
            <DetailList
              items={[
                [
                  "Supplier",
                  <SupplierLink code={po.supplierCode}>
                    {po.supplierName} ({po.supplierCode})
                  </SupplierLink>,
                ],
                ["Type", label(po.type)],
                ["Category", label(po.category)],
                ["Order date", date(po.orderDate)],
                ["Currency", po.currencyCode],
                ["Total value", money(po.totalValue)],
                [
                  "Deliver to",
                  po.deliverTo === "customer"
                    ? `Customer address #${po.customerDeliveryAddressId ?? "—"}`
                    : "RL Packaging",
                ],
                [
                  "Supplier address",
                  po.supplierAddressId ? `#${po.supplierAddressId}` : "Account address",
                ],
                ["Sales order", po.salesOrderNo ? <OrderLink orderNo={po.salesOrderNo} /> : "—"],
                ["Created", dateTime(po.createdAt)],
                ["Notes", text(po.notes)],
              ]}
            />
          </Section>
          <Section title="Lines">
            <DataTable
              rows={po.lines}
              columns={lineColumns}
              rowKey={(l) => l.id}
              empty="No lines."
            />
          </Section>
          <Section title="Goods received">
            <DataTable
              rows={po.receipts}
              columns={receiptColumns}
              rowKey={(r) => r.grnNo}
              empty="Nothing received yet."
            />
          </Section>
          <ReadOnlyNote />
        </Page>
      )}
    </QueryView>
  );
}
