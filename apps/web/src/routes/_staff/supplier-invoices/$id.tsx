import { useAtomSet } from "@effect/atom-react";
import type { PriceCurrency, PurchaseInvoice, PurchaseInvoiceLine } from "@rl-one/domain";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import { BookCheckIcon, Loader2Icon, XIcon } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { CrumbLabel } from "@/components/app/breadcrumbs";
import { StatusBadge as ToneBadge } from "@/components/app/page";
import { RecordTabs } from "@/components/app/record-tabs";
import { type Column, DataTable } from "@/components/data-table";
import { DetailList } from "@/components/detail-list";
import { SupplierInvoiceChangedNote } from "@/components/finance/supplier-invoice-export";
import { UndoPostedButton } from "@/components/invoices/undo-posted";
import {
  GoodsReceiptLink,
  JobLink,
  PartLink,
  PurchaseOrderLink,
  SupplierLink,
} from "@/components/links";
import { moneyIn } from "@/components/money-in";
import { fillColumn, OneLine } from "@/components/one-line";
import { Page, Section } from "@/components/page";
import { EditSupplierInvoiceAction } from "@/components/purchasing/edit-supplier-invoice";
import { RecordSupplierCreditAction } from "@/components/purchasing/supplier-credit";
import { DetailPageSkeleton, ErrorMessage, QueryView } from "@/components/query-view";
import { Refusal } from "@/components/refusal";
import { ReportWarning } from "@/components/report/valuation-notes";
import { StatusBadge } from "@/components/status-badge";
import { boardSize } from "@/components/stock/part-no";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { date, dateTime, formatMoneyIn, qty, text } from "@/lib/format";
import { recordNo } from "@/lib/record-no";
import { recordTab, searchParams } from "@/lib/search-params";
import { countWord } from "@/lib/units";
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

/** "1,000 sheets", "40 pcs". */
const quantityText = (l: PurchaseInvoiceLine) =>
  `${qty(l.quantity)} ${boardSize(l.partNo) === null ? countWord(l.unitCode ?? "") : "sheets"}`.trim();

/** The lines, their money in the invoice's currency. */
const lineColumns = (
  invoice: PriceCurrency,
  isCredit: boolean,
): ReadonlyArray<Column<PurchaseInvoiceLine>> => [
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
      ) : isCredit ? (
        "Credit"
      ) : (
        "Charge"
      ),
    sort: (l) => l.grnNo,
  },
  { header: "Received", cell: (l) => date(l.receivedOn), sort: (l) => l.receivedOn },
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
  {
    header: "Part",
    priority: 1,
    cell: (l) => (
      <OneLine text={l.partNo ?? (l.partId === null ? null : String(l.partId))}>
        {l.partId !== null && (
          <PartLink partId={l.partId}>{boardSize(l.partNo) ?? l.partNo ?? l.partId}</PartLink>
        )}
      </OneLine>
    ),
    sort: (l) => l.partNo,
  },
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
  {
    header: "Invoiced",
    cell: (l) => moneyIn(l.value, invoice),
    numeric: true,
    sort: (l) => l.value,
  },
  {
    header: "Variance",
    cell: (l) => (Math.abs(l.variance) >= 0.005 ? moneyIn(l.variance, invoice) : ""),
    numeric: true,
    sort: (l) => l.variance,
  },
  {
    header: "Expense account",
    priority: 1,
    cell: (l) => l.nominal || "—",
    sort: (l) => l.nominal,
  },
];

/** Clears a receipt or charge off an entered invoice ("Clear Receipt From Allocation List?"). */
function ClearLineAction({
  invoice,
  line,
}: {
  readonly invoice: PurchaseInvoice;
  readonly line: PurchaseInvoiceLine;
}) {
  const navigate = useNavigate();
  const clear = useAtomSet(removePurchaseInvoiceLineAtom, { mode: "promiseExit" });
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // How the button and the question say it: a receipt, goods billed ahead of coming, or a charge.
  const [name, label] =
    line.grnNo !== null
      ? [`GRN ${line.grnNo}`, `GRN ${line.grnNo}`]
      : line.notReceivedQty !== null
        ? [
            `the goods not received on PO ${line.poNo} line ${line.lineNo}`,
            `PO ${line.poNo} line ${line.lineNo} not received`,
          ]
        : [`the charge "${line.description}"`, `charge ${line.description}`];
  const run = async () => {
    setBusy(true);
    setError(null);
    const exit = await clear({ payload: { id: line.id }, reactivityKeys: [purchasingKey] });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      setOpen(false);
      if (exit.value === null) {
        toast.success(`Invoice ${invoice.invoiceNo} removed: it had nothing else on it`);
        navigate({ to: "/supplier-invoices" });
      } else {
        toast.success(`Cleared ${name} from invoice ${invoice.invoiceNo}`);
      }
      return;
    }
    setError(describeExit(exit));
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
          <DialogHeader>
            <DialogTitle>Clear from the invoice?</DialogTitle>
            <DialogDescription>
              Takes {name} off invoice {invoice.invoiceNo}.{" "}
              {line.grnNo === null
                ? ""
                : "The receipt goes back on the list waiting for an invoice."}
            </DialogDescription>
          </DialogHeader>
          <Refusal message={error} />
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              Keep it
            </Button>
            <Button variant="destructive" disabled={busy} onClick={run}>
              {busy && <Loader2Icon className="animate-spin" />}
              Clear
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** Records that accounting has keyed the invoice, with its reference. */
function MarkPostedAction({ invoice }: { readonly invoice: PurchaseInvoice }) {
  const id = useId();
  const mark = useAtomSet(markPurchaseInvoicesPostedAtom, { mode: "promiseExit" });
  const [open, setOpen] = useState(false);
  const [postingRef, setPostingRef] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async () => {
    setBusy(true);
    setError(null);
    const exit = await mark({
      payload: { ids: [invoice.id], postingRef: postingRef.trim() },
      reactivityKeys: [purchasingKey],
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`Invoice ${invoice.invoiceNo} marked posted`);
      setOpen(false);
      return;
    }
    setError(describeExit(exit));
  };
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <BookCheckIcon />
        Mark posted
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Mark invoice {invoice.invoiceNo} posted?</DialogTitle>
            <DialogDescription>
              Once accounting has keyed it. Nothing is sent from here; a posted invoice changes only
              if its posting is undone.
            </DialogDescription>
          </DialogHeader>
          <Field>
            <FieldLabel htmlFor={id}>Accounting reference</FieldLabel>
            <Input
              id={id}
              autoComplete="off"
              placeholder="Optional"
              value={postingRef}
              onChange={(e) => setPostingRef(e.target.value)}
            />
          </Field>
          <Refusal message={error} />
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              Not yet
            </Button>
            <Button disabled={busy} onClick={run}>
              {busy && <Loader2Icon className="animate-spin" />}
              Mark posted
            </Button>
          </DialogFooter>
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
  const access = useAccess();
  const canClear = access.canCall("removePurchaseInvoiceLine");
  const canEdit = access.canCall("updatePurchaseInvoice");
  const canPost = access.canCall("markPurchaseInvoicesPosted");
  const canCredit = access.canCall("recordSupplierCredit");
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
        const columns = lineColumns(invoice, isCredit);
        return (
          <Page
            title={`Supplier ${isCredit ? "credit note" : "invoice"} ${invoice.invoiceNo}`}
            description={
              entered
                ? `${isCredit ? "Counts below zero in every total." : "Matched to the receipts below."} Mark it posted once accounting has keyed it.`
                : `Posted ${dateTime(invoice.postedAt)}${invoice.postedByName ? ` by ${invoice.postedByName}` : ""}${invoice.postingRef ? `, reference ${invoice.postingRef}` : ""}. It changes only if the posting is undone.`
            }
            actions={
              <>
                {canCredit && !isCredit && <RecordSupplierCreditAction invoice={invoice} />}
                {entered && canEdit && <EditSupplierInvoiceAction invoice={invoice} />}
                {entered && canPost && <MarkPostedAction invoice={invoice} />}
                {!entered && access.canCall("undoPurchaseInvoicesPosted") && (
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
                            ...(invoice.creditedInvoiceId === null
                              ? []
                              : ([
                                  [
                                    "Corrects invoice",
                                    <Link
                                      to="/supplier-invoices/$id"
                                      params={{ id: String(invoice.creditedInvoiceId) }}
                                      className="underline"
                                    >
                                      {invoice.creditedInvoiceNo}
                                    </Link>,
                                  ],
                                ] as const)),
                            [
                              isCredit ? "Credit note date" : "Invoice date",
                              date(invoice.invoiceDate),
                            ],
                            ...(invoice.accountingDate === invoice.invoiceDate
                              ? []
                              : ([
                                  [
                                    "Counted on",
                                    `${date(invoice.accountingDate)}: it came in after its own month was closed`,
                                  ],
                                ] as const)),
                            ["Due date", date(invoice.dueDate)],
                            ["Internal ref", text(invoice.internalRef)],
                            ["Status", <StatusBadge status={invoice.status} />],
                            ["Before tax", formatMoneyIn(invoice.total, invoice)],
                            ...(invoice.taxes.length === 0
                              ? ([["Tax", "None recorded"]] as const)
                              : invoice.taxes.map(
                                  (t) =>
                                    [
                                      `Tax, ${t.taxCodeName || t.taxCode}`,
                                      formatMoneyIn(t.value, invoice),
                                    ] as const,
                                )),
                            ["Total", formatMoneyIn(invoice.payable, invoice)],
                            ["Charges", formatMoneyIn(invoice.charges, invoice)],
                            ["Variance from PO prices", formatMoneyIn(invoice.variance, invoice)],
                            [
                              "Entered",
                              `${dateTime(invoice.createdAt)}${invoice.createdByName ? ` by ${invoice.createdByName}` : ""}`,
                            ],
                            ["Notes", text(invoice.notes)],
                            ...(invoice.unpostedAt === null
                              ? []
                              : [
                                  [
                                    "Posting undone",
                                    `${dateTime(invoice.unpostedAt)}${invoice.unpostedByName ? ` by ${invoice.unpostedByName}` : ""}: ${invoice.unpostedReason}`,
                                  ] as const,
                                ]),
                          ]}
                        />
                      </Section>
                      <Section title="Lines">
                        <DataTable
                          rows={invoice.lines}
                          columns={
                            entered && canClear
                              ? [
                                  ...columns,
                                  {
                                    header: <span className="sr-only">Actions</span>,
                                    cell: (l) => <ClearLineAction invoice={invoice} line={l} />,
                                  },
                                ]
                              : columns
                          }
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
