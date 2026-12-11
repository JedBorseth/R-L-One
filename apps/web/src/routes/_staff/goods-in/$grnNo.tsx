import type { GoodsReceiptLine } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import { type Column, DataTable } from "@/components/data-table";
import { DetailList } from "@/components/detail-list";
import { PartLink, PurchaseOrderLink, SupplierLink } from "@/components/links";
import { Page, Section } from "@/components/page";
import { DetailPageSkeleton, ErrorMessage, QueryView } from "@/components/query-view";
import { date, dateTime, qty, text } from "@/lib/format";
import { RlOneClient } from "@/rpc-client";

export const Route = createFileRoute("/_staff/goods-in/$grnNo")({ component: GoodsReceiptPage });

const lineColumns: ReadonlyArray<Column<GoodsReceiptLine>> = [
  { header: "PO line", cell: (l) => l.lineNo, numeric: true },
  {
    header: "Part",
    cell: (l) => (l.partId ? <PartLink partId={l.partId}>{l.partNo ?? l.partId}</PartLink> : "—"),
  },
  { header: "Description", cell: (l) => text(l.description), className: "max-w-xs truncate" },
  { header: "Quantity", cell: (l) => qty(l.quantity), numeric: true },
  { header: "Closed the line", cell: (l) => (l.markComplete ? "Yes" : "") },
  {
    header: "Pallets",
    cell: (l) => (l.palletIds.length ? l.palletIds.map((id) => `#${id}`).join(", ") : "—"),
  },
];

function GoodsReceiptPage() {
  const { grnNo } = Route.useParams();
  const number = Number(grnNo);
  if (!Number.isInteger(number) || number <= 0) {
    return (
      <Page title="Goods receipt">
        <ErrorMessage message={`"${grnNo}" is not a goods received note number.`} />
      </Page>
    );
  }
  const atom = RlOneClient.query("getGoodsReceipt", { grnNo: number });

  return (
    <QueryView
      atom={atom}
      loading={<DetailPageSkeleton title={`Goods received note ${number}`} fields={5} />}
    >
      {(grn) => (
        <Page title={`Goods received note ${grn.grnNo}`}>
          <Section title="Receipt">
            <DetailList
              items={[
                ["Purchase order", <PurchaseOrderLink poNo={grn.poNo} />],
                ["Supplier", <SupplierLink code={grn.supplierCode} />],
                ["Received on", date(grn.receivedOn)],
                ["Supplier advice no.", text(grn.supplierAdviceNo)],
                ["Entered", dateTime(grn.createdAt)],
              ]}
            />
          </Section>
          <Section title="Lines">
            <DataTable
              rows={grn.lines}
              columns={lineColumns}
              rowKey={(l) => l.id}
              empty="No lines."
            />
          </Section>
        </Page>
      )}
    </QueryView>
  );
}
