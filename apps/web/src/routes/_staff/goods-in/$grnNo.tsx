import type { GoodsReceipt, GoodsReceiptLine } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import { Undo2Icon } from "lucide-react";
import { useState } from "react";
import { type Column, DataTable } from "@/components/data-table";
import { DetailList } from "@/components/detail-list";
import { PartLink, PurchaseOrderLink, SupplierLink } from "@/components/links";
import { Page, Section } from "@/components/page";
import { FollowUpList } from "@/components/purchasing/follow-ups";
import { CancelReceiptDialog } from "@/components/purchasing/po-actions";
import { DetailPageSkeleton, ErrorMessage, QueryView } from "@/components/query-view";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { date, dateTime, qty, text } from "@/lib/format";
import { goodsReceiptAtom, purchaseFollowUpsAtom } from "@/rpc/purchasing";

export const Route = createFileRoute("/_staff/goods-in/$grnNo")({ component: GoodsReceiptPage });

const lineColumns: ReadonlyArray<Column<GoodsReceiptLine>> = [
  { header: "PO line", cell: (l) => l.lineNo, numeric: true },
  {
    header: "Part",
    cell: (l) => (l.partId ? <PartLink partId={l.partId}>{l.partNo ?? l.partId}</PartLink> : "—"),
  },
  { header: "Description", cell: (l) => text(l.description), className: "max-w-xs truncate" },
  { header: "Quantity", cell: (l) => qty(l.quantity), numeric: true },
  {
    header: "Damaged",
    cell: (l) => (l.damagedQty > 0 ? qty(l.damagedQty) : ""),
    numeric: true,
  },
  { header: "Damage note", cell: (l) => l.damageNote, className: "max-w-xs truncate" },
  { header: "Closed the line", cell: (l) => (l.markComplete ? "Yes" : "") },
  {
    header: "Pallets",
    cell: (l) => (l.palletIds.length ? l.palletIds.map((id) => `#${id}`).join(", ") : "—"),
  },
];

function CancelReceiptAction({ grn }: { readonly grn: GoodsReceipt }) {
  const canCancel = useAccess().canCall("cancelGoodsReceipt");
  const [open, setOpen] = useState(false);
  if (!canCancel || grn.cancelledAt !== null) return null;
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <Undo2Icon />
        Cancel receipt
      </Button>
      <CancelReceiptDialog grnNo={grn.grnNo} poNo={grn.poNo} open={open} onOpenChange={setOpen} />
    </>
  );
}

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
  const atom = goodsReceiptAtom(number);

  return (
    <QueryView
      atom={atom}
      loading={<DetailPageSkeleton title={`Goods received note ${number}`} fields={5} />}
    >
      {(grn) => (
        <Page
          title={`Goods received note ${grn.grnNo}`}
          description={
            grn.cancelledAt !== null
              ? `Cancelled ${dateTime(grn.cancelledAt)}${grn.cancelledByName ? ` by ${grn.cancelledByName}` : ""}${grn.cancelReason ? `: ${grn.cancelReason}` : ""}. It counts for nothing.`
              : undefined
          }
          actions={<CancelReceiptAction grn={grn} />}
        >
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
          <Section
            title="Supplier follow-ups"
            description="Open and cleared follow-ups on the purchase order lines this receipt booked."
          >
            <div className="-mx-6">
              <QueryView atom={purchaseFollowUpsAtom({ poNo: grn.poNo })}>
                {(followUps) => {
                  const lineIds = new Set(grn.lines.map((l) => l.poLineId));
                  return (
                    <FollowUpList
                      followUps={followUps.filter((f) => lineIds.has(f.poLineId))}
                      empty="Nothing to follow up on these lines."
                    />
                  );
                }}
              </QueryView>
            </div>
          </Section>
        </Page>
      )}
    </QueryView>
  );
}
