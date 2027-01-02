import { useAtomValue } from "@effect/atom-react";
import {
  canUploadAttachments,
  type GoodsReceipt,
  type GoodsReceiptLine,
  type SupplierReturn,
} from "@rl-one/domain";
import { createFileRoute, Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { CameraIcon, TagsIcon, Undo2Icon, UndoDotIcon } from "lucide-react";
import { useState } from "react";
import { RecordTabs, useOpenRecordTab } from "@/components/app/record-tabs";
import { type Column, DataTable } from "@/components/data-table";
import { DetailList } from "@/components/detail-list";
import { PurchaseOrderLink, SupplierLink } from "@/components/links";
import { fillColumn, OneLine } from "@/components/one-line";
import { Page, Section } from "@/components/page";
import { FollowUpList } from "@/components/purchasing/follow-ups";
import { MatchInvoiceStep } from "@/components/purchasing/match-invoice";

import { useCanCancelReceipt } from "@/components/purchasing/po-meta";
import { ReturnCreditDialog } from "@/components/purchasing/return-credit-dialog";
import { owesCredit, ReturnCreditAction } from "@/components/purchasing/supplier-credit";

import { SupplierReturnList } from "@/components/purchasing/supplier-returns";
import { DetailPageSkeleton, ErrorMessage, QueryView } from "@/components/query-view";
import { SheetPartLink } from "@/components/stock/sheet-part-link";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { date, dateTime, qty, text } from "@/lib/format";
import { openedLater } from "@/lib/preloadable";
import { recordNo } from "@/lib/record-no";
import { recordTab, searchParams } from "@/lib/search-params";
import { parseBoardPartNo, purchaseLineText } from "@/lib/units";
import { queryIf } from "@/rpc/allowed";
import { goodsReceiptAtom, goodsReceiptTagsAtom, purchaseFollowUpsAtom } from "@/rpc/purchasing";
import { supplierReturnsAtom } from "@/rpc/supplier-invoices";

const CancelReceiptDialog = openedLater(() =>
  import("@/components/purchasing/po-actions").then((m) => m.CancelReceiptDialog),
);
const ReturnToSupplierDialog = openedLater(() =>
  import("@/components/purchasing/supplier-return-dialogs").then((m) => m.ReturnToSupplierDialog),
);

export const Route = createFileRoute("/_staff/goods-in/$grnNo")({
  validateSearch: searchParams(recordTab),
  component: GoodsReceiptPage,
});

const lineColumns: ReadonlyArray<Column<GoodsReceiptLine>> = [
  { header: "PO line", cell: (l) => l.lineNo, numeric: true, sort: (l) => l.lineNo },
  {
    header: "Part",
    cell: (l) => <SheetPartLink part={l} />,
    sort: (l) => l.partNo,
  },
  {
    header: "Description",
    className: fillColumn,
    cell: (l) => <OneLine fill text={purchaseLineText(l)} />,
    sort: purchaseLineText,
  },
  { header: "Quantity", cell: (l) => qty(l.quantity), numeric: true, sort: (l) => l.quantity },
  {
    header: "Damaged",
    cell: (l) => (l.damagedQty > 0 ? qty(l.damagedQty) : ""),
    numeric: true,
    sort: (l) => l.damagedQty,
  },
  {
    header: "Damage note",
    priority: 1,
    cell: (l) => l.damageNote && <OneLine text={l.damageNote} className="max-w-56" />,
  },
  { header: "Closed the line", priority: 2, cell: (l) => (l.markComplete ? "Yes" : "") },
  {
    header: "Pallets",
    cell: (l) => <OneLine text={l.palletIds.map((id) => `#${id}`).join(", ")} />,
  },
];

/** Sends goods from one receipt line back to the supplier (`PCKt001err`). */
function ReturnLineAction({
  grn,
  line,
}: {
  readonly grn: GoodsReceipt;
  readonly line: GoodsReceiptLine;
}) {
  const [open, setOpen] = useState(false);
  /** The return just made, while it asks for the credit note it is owed. */
  const [toCredit, setToCredit] = useState<SupplierReturn | null>(null);
  const canCredit = useAccess().canCall("recordSupplierCredit");
  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        aria-label={`Return PO line ${line.lineNo} to supplier`}
        onClick={() => setOpen(true)}
      >
        <UndoDotIcon />
        Return
      </Button>
      <ReturnToSupplierDialog
        grnNo={grn.grnNo}
        line={line}
        open={open}
        onOpenChange={setOpen}
        onReturned={(ret) => {
          if (canCredit && owesCredit(ret)) setToCredit(ret);
        }}
      />
      {toCredit && (
        <ReturnCreditDialog
          ret={toCredit}
          open
          onOpenChange={(next) => {
            if (!next) setToCredit(null);
          }}
        />
      )}
    </>
  );
}

/** Some of it came in damaged: to the receipt's files, where a photo of it goes. */
function DamagePhotoAction() {
  const { can } = useAccess();
  const openTab = useOpenRecordTab();
  if (!canUploadAttachments("goodsReceipt", can)) return null;
  return (
    <Button variant="outline" size="sm" onClick={() => openTab("documents")}>
      <CameraIcon />
      Photos of the damage
    </Button>
  );
}

function CancelReceiptAction({ grn }: { readonly grn: GoodsReceipt }) {
  const canCancel = useCanCancelReceipt();
  const [open, setOpen] = useState(false);
  if (!canCancel(grn)) return null;
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <Undo2Icon />
        Cancel receipt
      </Button>
      <CancelReceiptDialog receipt={grn} open={open} onOpenChange={setOpen} />
    </>
  );
}

/** Load tags for the pallets and board it put into stock; nothing for rolls or sundries. */
function LoadTagsAction({ grn }: { readonly grn: GoodsReceipt }) {
  const canPrint = useAccess().canCall("goodsReceiptTags");
  const result = useAtomValue(
    queryIf(
      canPrint &&
        grn.lines.some((l) => l.palletIds.length > 0 || parseBoardPartNo(l.partNo) !== null),
      () => goodsReceiptTagsAtom(grn.grnNo),
    ),
  );
  if (!AsyncResult.isSuccess(result) || !result.value?.lines.length) return null;
  return (
    <Button variant="outline" asChild>
      <Link to="/goods-in/$grnNo/tags" params={{ grnNo: String(grn.grnNo) }}>
        <TagsIcon />
        Load tags
      </Link>
    </Button>
  );
}

function GoodsReceiptPage() {
  const access = useAccess();
  const canReturn = access.canCall("returnToSupplier");
  const showCosts = access.can("costs.view");
  const { grnNo } = Route.useParams();
  const number = recordNo(grnNo);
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
          actions={
            <>
              <CancelReceiptAction grn={grn} />
              <LoadTagsAction grn={grn} />
            </>
          }
        >
          {grn.cancelledAt === null && (
            <MatchInvoiceStep supplierCode={grn.supplierCode} poNo={grn.poNo} grnNo={grn.grnNo} />
          )}
          <RecordTabs
            kind="goodsReceipt"
            recordKey={grn.grnNo}
            tabs={[
              {
                value: "details",
                label: "Details",
                content: (
                  <>
                    <Section title="Receipt">
                      <DetailList
                        items={[
                          ["Purchase order", <PurchaseOrderLink poNo={grn.poNo} />],
                          ["Supplier", <SupplierLink code={grn.supplierCode} />],
                          ["Received on", date(grn.receivedOn)],
                          ...(grn.directToCustomer
                            ? [
                                [
                                  "Delivered to",
                                  "Straight to the customer: nothing went into stock",
                                ] as const,
                              ]
                            : []),
                          ["Supplier advice no.", text(grn.supplierAdviceNo)],
                          ["Entered", dateTime(grn.createdAt)],
                        ]}
                      />
                    </Section>
                    <Section
                      title="Lines"
                      actions={
                        grn.lines.some((l) => l.damagedQty > 0) ? <DamagePhotoAction /> : undefined
                      }
                    >
                      <DataTable
                        rows={grn.lines}
                        columns={
                          canReturn && grn.cancelledAt === null
                            ? [
                                ...lineColumns,
                                {
                                  header: <span className="sr-only">Actions</span>,
                                  cell: (l) => <ReturnLineAction grn={grn} line={l} />,
                                },
                              ]
                            : lineColumns
                        }
                        rowKey={(l) => l.id}
                        empty="No lines."
                      />
                    </Section>
                    <Section
                      title="Returns to supplier"
                      description="Goods sent back to the supplier from this receipt."
                    >
                      <div>
                        <QueryView atom={supplierReturnsAtom({ grnNo: grn.grnNo })}>
                          {(returns) => (
                            <SupplierReturnList
                              returns={returns}
                              showCosts={showCosts}
                              creditAction={(ret) => <ReturnCreditAction ret={ret} />}
                              empty="Nothing from this receipt has gone back to the supplier."
                            />
                          )}
                        </QueryView>
                      </div>
                    </Section>
                    <Section
                      title="Supplier follow-ups"
                      description="Open and cleared follow-ups on the purchase order lines this receipt booked."
                    >
                      <div>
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
                  </>
                ),
              },
            ]}
          />
        </Page>
      )}
    </QueryView>
  );
}
