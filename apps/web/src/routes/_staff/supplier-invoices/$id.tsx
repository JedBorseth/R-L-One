import { useAtomSet } from "@effect/atom-react";
import type { PurchaseInvoice, PurchaseInvoiceLine } from "@rl-one/domain";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import { BookCheckIcon, XIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { CrumbLabel } from "@/components/app/breadcrumbs";
import { StatusBadge as ToneBadge } from "@/components/app/page";
import { RecordTabs } from "@/components/app/record-tabs";
import { type Column, DataTable } from "@/components/data-table";
import { columnIf } from "@/components/data-table/column-if";
import { DetailList } from "@/components/detail-list";
import { DialogButtons, DialogHead } from "@/components/dialog-parts";
import { InputField } from "@/components/field-box";
import { SupplierInvoiceChangedNote } from "@/components/finance/supplier-invoice-export";
import { UndoPostedButton } from "@/components/invoices/undo-posted";
import { GoodsReceiptLink, JobLink, PurchaseOrderLink, SupplierLink } from "@/components/links";
import { moneyIn } from "@/components/money-in";
import { fillColumn, OneLine } from "@/components/one-line";
import { Page, Section } from "@/components/page";
import { EditSupplierInvoiceAction } from "@/components/purchasing/edit-supplier-invoice";
import { RecordSupplierCreditAction } from "@/components/purchasing/supplier-credit";
import { moneyColumn, partColumn } from "@/components/purchasing/supplier-invoice-parts";
import { DetailPageSkeleton, ErrorMessage, QueryView } from "@/components/query-view";
import { Refusal } from "@/components/refusal";
import { ReportWarning } from "@/components/report/valuation-notes";
import { column } from "@/components/setup/setup-parts";
import { StatusBadge } from "@/components/status-badge";
import { boardSize } from "@/components/stock/part-no";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { date, dateTime, formatMoneyIn, qty, text } from "@/lib/format";
import { recordNo } from "@/lib/record-no";
import { recordTab, searchParams } from "@/lib/search-params";
import { countWord } from "@/lib/units";
import { useSave } from "@/lib/use-save";
import { purchasingKey } from "@/rpc/purchasing";
import {
  markPurchaseInvoicesPostedAtom,
  purchaseInvoiceAtom,
  removePurchaseInvoiceLineAtom,
  undoPurchaseInvoicesPostedAtom,
} from "@/rpc/supplier-invoices";

export const Route = createFileRoute("/_staff/supplier-invoices/$id")({
  validateSearch: searchParams(recordTab),
  component: SupplierInvoicePage,
});

/** Goods, received or billed before they came, not a charge or a credit. */
const isGoods = (l: PurchaseInvoiceLine) => l.grnLineId !== null || l.notReceivedQty !== null;

const byWhom = (at: Date | null, name: string | null) =>
  `${dateTime(at)}${name ? ` by ${name}` : ""}`;

/** "1,000 sheets", "40 pcs". */
const quantityText = (l: PurchaseInvoiceLine) =>
  `${qty(l.quantity)} ${boardSize(l.partNo) === null ? countWord(l.unitCode ?? "") : "sheets"}`.trim();

/** The lines, their money in the invoice's currency. */
const lineColumns = (invoice: PurchaseInvoice): ReadonlyArray<Column<PurchaseInvoiceLine>> => [
  {
    header: "GRN",
    cell: (l) =>
      l.grnNo !== null ? (
        <GoodsReceiptLink grnNo={l.grnNo} />
      ) : l.notReceivedQty !== null ? (
        l.notReceivedQty > 0 ? (
          <ToneBadge tone="warning">
            {l.notReceivedQty < l.quantity
              ? `${qty(l.notReceivedQty)} not received`
              : "Not received"}
          </ToneBadge>
        ) : (
          "Billed ahead"
        )
      ) : invoice.type === "credit_note" ? (
        "Credit"
      ) : (
        "Charge"
      ),
    sort: (l) => l.grnNo,
  },
  column("Received", (l) => l.receivedOn, date),
  {
    header: "PO / line",
    cell: (l) =>
      l.worksOrderNo !== null ? (
        <JobLink woNo={l.worksOrderNo}>Job {l.worksOrderNo}</JobLink>
      ) : l.poNo === null ? (
        "—"
      ) : (
        <PurchaseOrderLink poNo={l.poNo}>
          {l.lineNo === null ? l.poNo : `${l.poNo}/${l.lineNo}`}
        </PurchaseOrderLink>
      ),
    sort: (l) => (l.poNo === null ? null : `${l.poNo}/${l.lineNo ?? ""}`),
  },
  {
    header: "Advice no.",
    priority: 2,
    cell: (l) => <OneLine text={l.supplierAdviceNo} className="max-w-36" />,
  },
  { ...partColumn, priority: 1 },
  {
    header: "Description",
    className: fillColumn,
    cell: (l) => <OneLine fill text={l.description} />,
    sort: (l) => l.description,
  },
  {
    header: "Quantity",
    cell: (l) => (isGoods(l) ? quantityText(l) : ""),
    numeric: true,
    sort: (l) => (isGoods(l) ? l.quantity : null),
  },
  {
    header: "PO value",
    cell: (l) => (!isGoods(l) && l.poChargeId === null ? "" : moneyIn(l.receiptValue, invoice)),
    numeric: true,
    sort: (l) => (!isGoods(l) && l.poChargeId === null ? null : l.receiptValue),
  },
  moneyColumn(
    "Invoiced",
    (l) => l.value,
    () => invoice,
  ),
  {
    header: "Variance",
    cell: (l) => (Math.abs(l.variance) >= 0.005 ? moneyIn(l.variance, invoice) : ""),
    numeric: true,
    sort: (l) => l.variance,
  },
  column(
    "Expense account",
    (l) => l.nominal,
    (nominal) => nominal || "—",
    { priority: 1 },
  ),
];

/** How the question and the button say a line: a receipt, goods billed ahead of coming, or a charge. */
const lineNames = ({ grnNo, notReceivedQty, poNo, lineNo, description }: PurchaseInvoiceLine) => {
  if (grnNo !== null) return [`GRN ${grnNo}`, `GRN ${grnNo}`];
  const place = `PO ${poNo} line ${lineNo}`;
  return notReceivedQty === null
    ? [`the charge "${description}"`, `charge ${description}`]
    : [`the goods not received on ${place}`, `${place} not received`];
};

/** Clears a receipt or charge off an entered invoice ("Clear Receipt From Allocation List?"). */
function ClearLineAction({
  invoice,
  line,
}: {
  readonly invoice: PurchaseInvoice;
  readonly line: PurchaseInvoiceLine;
}) {
  const navigate = useNavigate();
  const save = useSave(removePurchaseInvoiceLineAtom, [purchasingKey]);
  const [open, setOpen] = useState(false);
  const [name, label] = lineNames(line);
  const clear = async () => {
    const cleared = await save.run({ id: line.id });
    if (!cleared) return;
    setOpen(false);
    if (cleared.value === null) {
      toast.success(`Invoice ${invoice.invoiceNo} removed: it had nothing else on it`);
      navigate({ to: "/supplier-invoices" });
    } else {
      toast.success(`Cleared ${name} from invoice ${invoice.invoiceNo}`);
    }
  };
  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        aria-label={`Clear ${label} from the invoice`}
        onClick={() => setOpen(true)}
      >
        <XIcon />
        Clear
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHead title="Clear from the invoice?">
            Takes {name} off invoice {invoice.invoiceNo}.{" "}
            {line.grnNo === null ? "" : "The receipt goes back on the list waiting for an invoice."}
          </DialogHead>
          <Refusal message={save.error} />
          <DialogButtons
            onCancel={() => setOpen(false)}
            cancel="Keep it"
            save="Clear"
            destructive
            busy={save.busy}
            onSave={clear}
          />
        </DialogContent>
      </Dialog>
    </>
  );
}

/** Records that accounting has keyed the invoice, with its reference. */
function MarkPostedAction({ invoice }: { readonly invoice: PurchaseInvoice }) {
  const save = useSave(markPurchaseInvoicesPostedAtom, [purchasingKey]);
  const [open, setOpen] = useState(false);
  const [postingRef, setPostingRef] = useState("");
  const mark = async () => {
    if (!(await save.run({ ids: [invoice.id], postingRef: postingRef.trim() }))) return;
    toast.success(`Invoice ${invoice.invoiceNo} marked posted`);
    setOpen(false);
  };
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <BookCheckIcon />
        Mark posted
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHead title={<>Mark invoice {invoice.invoiceNo} posted?</>}>
            Once accounting has keyed it. Nothing is sent from here; a posted invoice changes only
            if its posting is undone.
          </DialogHead>
          <InputField
            label="Accounting reference"
            autoComplete="off"
            placeholder="Optional"
            value={postingRef}
            onValue={setPostingRef}
          />
          <Refusal message={save.error} />
          <DialogButtons
            onCancel={() => setOpen(false)}
            cancel="Not yet"
            save="Mark posted"
            busy={save.busy}
            onSave={mark}
          />
        </DialogContent>
      </Dialog>
    </>
  );
}

/** Takes a posting back, so the invoice waits for posting and can change again. */
function UndoPostedAction({ invoice }: { readonly invoice: PurchaseInvoice }) {
  const undo = useAtomSet(undoPurchaseInvoicesPostedAtom, { mode: "promiseExit" });
  return (
    <UndoPostedButton
      document={`invoice ${invoice.invoiceNo}`}
      undo={async (reason) => {
        const exit = await undo({
          payload: { ids: [invoice.id], reason },
          reactivityKeys: [purchasingKey],
        });
        return Exit.isSuccess(exit) ? null : describeExit(exit);
      }}
    />
  );
}

/** Lines accounting can't key: no expense account. */
function NoAccountNote({ invoice }: { readonly invoice: PurchaseInvoice }) {
  const canEdit = useAccess().canCall("updatePurchaseInvoice");
  const without = invoice.lines.filter((l) => l.nominal.trim() === "").length;
  if (invoice.status === "posted" || without === 0) return null;
  return (
    <ReportWarning>
      {without === 1 ? "1 line has" : `${qty(without)} lines have`} no expense account, so
      accounting can't key {without === 1 ? "it" : "them"}.{" "}
      {canEdit ? "Click Edit to add it." : "Ask accounting to add it."}
    </ReportWarning>
  );
}

function SupplierInvoicePage() {
  const { canCall } = useAccess();
  const { id } = Route.useParams();
  const number = recordNo(id);
  if (!Number.isInteger(number) || number <= 0) {
    return (
      <Page title="Supplier invoice">
        <ErrorMessage message={`"${id}" is not a supplier invoice.`} />
      </Page>
    );
  }
  return (
    <QueryView
      atom={purchaseInvoiceAtom(number)}
      loading={<DetailPageSkeleton title="Supplier invoice" fields={6} />}
    >
      {(invoice) => {
        const entered = invoice.status === "entered";
        const isCredit = invoice.type === "credit_note";
        const inInvoice = (amount: number) => formatMoneyIn(amount, invoice);
        return (
          <Page
            title={`Supplier ${isCredit ? "credit note" : "invoice"} ${invoice.invoiceNo}`}
            description={
              entered
                ? `${isCredit ? "Counts below zero in every total." : "Matched to the receipts below."} Mark it posted once accounting has keyed it.`
                : `Posted ${byWhom(invoice.postedAt, invoice.postedByName)}${invoice.postingRef ? `, reference ${invoice.postingRef}` : ""}. It changes only if the posting is undone.`
            }
            actions={
              <>
                {canCall("recordSupplierCredit") && !isCredit && (
                  <RecordSupplierCreditAction invoice={invoice} />
                )}
                {entered && canCall("updatePurchaseInvoice") && (
                  <EditSupplierInvoiceAction invoice={invoice} />
                )}
                {entered && canCall("markPurchaseInvoicesPosted") && (
                  <MarkPostedAction invoice={invoice} />
                )}
                {!entered && canCall("undoPurchaseInvoicesPosted") && (
                  <UndoPostedAction invoice={invoice} />
                )}
              </>
            }
          >
            <CrumbLabel label={`${isCredit ? "Credit note" : "Invoice"} ${invoice.invoiceNo}`} />
            <SupplierInvoiceChangedNote invoice={invoice} />
            <NoAccountNote invoice={invoice} />
            <RecordTabs
              kind="supplierInvoice"
              recordKey={invoice.id}
              tabs={[
                {
                  value: "details",
                  label: "Details",
                  content: (
                    <>
                      <Section title={isCredit ? "Credit note" : "Invoice"}>
                        <DetailList
                          items={[
                            ["Supplier", <SupplierLink code={invoice.supplierCode} />],
                            ["Supplier name", invoice.supplierName],
                            invoice.creditedInvoiceId !== null && [
                              "Corrects invoice",
                              <Link
                                to="/supplier-invoices/$id"
                                params={{ id: String(invoice.creditedInvoiceId) }}
                                className="underline"
                              >
                                {invoice.creditedInvoiceNo}
                              </Link>,
                            ],
                            [
                              isCredit ? "Credit note date" : "Invoice date",
                              date(invoice.invoiceDate),
                            ],
                            invoice.accountingDate !== invoice.invoiceDate && [
                              "Counted on",
                              `${date(invoice.accountingDate)}: it came in after its own month was closed`,
                            ],
                            ["Due date", date(invoice.dueDate)],
                            ["Internal ref", text(invoice.internalRef)],
                            ["Status", <StatusBadge status={invoice.status} />],
                            ["Before tax", inInvoice(invoice.total)],
                            invoice.taxes.length === 0 && ["Tax", "None recorded"],
                            ...invoice.taxes.map(
                              (t) =>
                                [`Tax, ${t.taxCodeName || t.taxCode}`, inInvoice(t.value)] as const,
                            ),
                            ["Total", inInvoice(invoice.payable)],
                            ["Charges", inInvoice(invoice.charges)],
                            ["Variance from PO prices", inInvoice(invoice.variance)],
                            ["Entered", byWhom(invoice.createdAt, invoice.createdByName)],
                            ["Notes", text(invoice.notes)],
                            invoice.unpostedAt !== null && [
                              "Posting undone",
                              `${byWhom(invoice.unpostedAt, invoice.unpostedByName)}: ${invoice.unpostedReason}`,
                            ],
                          ]}
                        />
                      </Section>
                      <Section title="Lines">
                        <DataTable
                          rows={invoice.lines}
                          columns={[
                            ...lineColumns(invoice),
                            ...columnIf<PurchaseInvoiceLine>(
                              entered && canCall("removePurchaseInvoiceLine"),
                              {
                                header: <span className="sr-only">Actions</span>,
                                cell: (l) => <ClearLineAction invoice={invoice} line={l} />,
                              },
                            ),
                          ]}
                          rowKey={(l) => l.id}
                          empty="No lines."
                        />
                      </Section>
                    </>
                  ),
                },
              ]}
            />
          </Page>
        );
      }}
    </QueryView>
  );
}
