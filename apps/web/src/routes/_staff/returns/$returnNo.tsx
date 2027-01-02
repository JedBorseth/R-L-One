import {
  CUSTOMER_RETURN_DISPOSITION_LABELS,
  CUSTOMER_RETURN_REASON_LABELS,
  type CustomerReturn,
  type CustomerReturnLine,
  returnToCredit,
} from "@rl-one/domain";
import { createFileRoute, Link } from "@tanstack/react-router";
import { HammerIcon, PrinterIcon, ReceiptTextIcon, Undo2Icon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { RecordTabs } from "@/components/app/record-tabs";
import { AskStaff } from "@/components/asks/ask-staff";
import { ComplaintsSection, RaiseComplaintButton } from "@/components/complaints/complaints";
import { type Column, DataTable } from "@/components/data-table";

import { ReturnCredit, useSaveNoCredit } from "@/components/despatch/customer-returns";
import { DetailList } from "@/components/detail-list";
import { KeepOpen } from "@/components/keep-open";
import {
  CustomerLink,
  DespatchLink,
  InvoiceLink,
  JobLink,
  OrderLink,
  PartLink,
} from "@/components/links";
import { Page, Section } from "@/components/page";
import { cancelledText } from "@/components/purchasing/supplier-returns";
import { DetailPageSkeleton, ErrorMessage, QueryView } from "@/components/query-view";
import { ReportWarning } from "@/components/report/valuation-notes";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { date, dateTime, money, qty, text } from "@/lib/format";
import { openedLater } from "@/lib/preloadable";
import { recordNo } from "@/lib/record-no";
import { recordTab, searchParams } from "@/lib/search-params";
import { customerReturnAtom } from "@/rpc/customer-returns";

const NoCreditDialog = openedLater(() =>
  import("@/components/despatch/customer-return-dialogs").then((m) => m.NoCreditDialog),
);
const MakeAgainDialog = openedLater(() =>
  import("@/components/despatch/customer-return-dialogs").then((m) => m.MakeAgainDialog),
);
const CreditReturnDialog = openedLater(() =>
  import("@/components/despatch/customer-return-dialogs").then((m) => m.CreditReturnDialog),
);
const CancelCustomerReturnDialog = openedLater(() =>
  import("@/components/despatch/customer-return-dialogs").then((m) => m.CancelCustomerReturnDialog),
);

export const Route = createFileRoute("/_staff/returns/$returnNo")({
  validateSearch: searchParams(recordTab),
  component: CustomerReturnPage,
});

const lineColumns = (costs: boolean): ReadonlyArray<Column<CustomerReturnLine>> => [
  {
    header: "Order / line",
    cell: (l) => (
      <OrderLink orderNo={l.orderNo}>
        {l.orderNo}/{l.lineNo}
      </OrderLink>
    ),
  },
  { header: "Item", cell: (l) => <PartLink partId={l.partId}>{l.partNo}</PartLink> },
  { header: "Description", cell: (l) => text(l.description), className: "max-w-xs truncate" },
  { header: "Quantity", cell: (l) => qty(l.quantity), numeric: true },
  { header: "Goods", cell: (l) => CUSTOMER_RETURN_DISPOSITION_LABELS[l.disposition] },
  {
    header: "Made again by",
    cell: (l) =>
      l.replacementWoNo !== null ? (
        <span className="whitespace-nowrap">
          <JobLink woNo={l.replacementWoNo} />{" "}
          <span className="text-muted-foreground">makes {qty(l.replacementQty)}</span>
        </span>
      ) : l.toReplace > 0 ? (
        <span className="text-warning-ink">No job yet</span>
      ) : (
        "—"
      ),
  },
  { header: "Pallet", cell: (l) => (l.palletId ? `#${l.palletId}` : "—"), className: "font-mono" },
  ...(costs
    ? [
        {
          header: "Unit cost",
          cell: (l: CustomerReturnLine) => money(l.unitCost),
          numeric: true,
        },
        { header: "Value", cell: (l: CustomerReturnLine) => money(l.value), numeric: true },
      ]
    : []),
];

function CustomerReturnPage() {
  const { returnNo } = Route.useParams();
  const no = recordNo(returnNo);
  if (!Number.isInteger(no) || no <= 0) {
    return (
      <Page title="Return">
        <ErrorMessage message={`"${returnNo}" is not a return number.`} />
      </Page>
    );
  }
  return <CustomerReturnView returnNo={no} />;
}

function CustomerReturnView({ returnNo }: { readonly returnNo: number }) {
  const { can, canCall } = useAccess();
  const costs = can("costs.view");
  const mayCredit = canCall("creditCustomerReturn");
  const mayCancel = canCall("cancelCustomerReturn");
  const mayRemake = canCall("makeReturnReplacements");
  const [remaking, setRemaking] = useState(false);
  const [crediting, setCrediting] = useState(false);
  const mayWaive = canCall("setCustomerReturnNoCredit");
  const [waiving, setWaiving] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  return (
    <QueryView
      atom={customerReturnAtom(returnNo)}
      loading={<DetailPageSkeleton title={`Return ${returnNo}`} />}
    >
      {(r) => {
        const live = r.cancelledAt === null;
        const toReplace = r.lines.some((l) => l.toReplace > 0);
        const credited = r.creditNoteNo !== null && r.creditNoteStatus !== "void";
        return (
          <Page
            title={`Return ${r.returnNo}`}
            description={
              live
                ? `${r.customerName}, against BOL ${r.despatchNo}`
                : `${cancelledText(r)}. It counts for nothing.`
            }
            actions={
              <div className="flex flex-wrap gap-2">
                {live && (
                  <RaiseComplaintButton
                    about={{
                      customerCode: r.customerCode,
                      customerName: r.customerName,
                      despatchNo: r.despatchNo,
                      returnNo: r.returnNo,
                    }}
                  />
                )}
                <KeepOpen when={mayWaive} open={waiving}>
                  <NoCreditDialog ret={r} open={waiving} onOpenChange={setWaiving} />
                </KeepOpen>
                {mayCancel && live && (
                  <Button variant="outline" onClick={() => setCancelling(true)}>
                    <Undo2Icon />
                    Cancel return
                  </Button>
                )}
                {mayWaive && returnToCredit(r) && (
                  <Button variant="outline" onClick={() => setWaiving(true)}>
                    No credit needed…
                  </Button>
                )}
                {mayWaive && r.noCredit && <CreditAfterAllButton ret={r} />}
                {mayRemake && toReplace && (
                  <Button variant="outline" onClick={() => setRemaking(true)}>
                    <HammerIcon />
                    Make them again
                  </Button>
                )}
                {/* Goods already off the invoice would be credited twice. */}
                {mayCredit && live && !credited && !r.noCredit?.takenOffInvoiceNo && (
                  <Button variant="outline" onClick={() => setCrediting(true)}>
                    <ReceiptTextIcon />
                    Credit the return
                  </Button>
                )}
                {live && (
                  <Button asChild>
                    <Link to="/returns/$returnNo/print" params={{ returnNo: String(r.returnNo) }}>
                      <PrinterIcon />
                      Print returns note
                    </Link>
                  </Button>
                )}
              </div>
            }
          >
            <KeepOpen when={mayRemake} open={remaking}>
              <MakeAgainDialog ret={r} open={remaking} onOpenChange={setRemaking} />
            </KeepOpen>
            <KeepOpen when={mayCredit} open={crediting}>
              <CreditReturnDialog ret={r} open={crediting} onOpenChange={setCrediting} />
            </KeepOpen>
            <KeepOpen when={mayCancel && live} open={cancelling}>
              <CancelCustomerReturnDialog ret={r} open={cancelling} onOpenChange={setCancelling} />
            </KeepOpen>
            {returnToCredit(r) && (
              <ReportWarning>
                The customer has not been credited for these goods yet.
                {r.reopenLines &&
                  " They ship again on a new BOL, which bills them again: check that the customer is not billed twice."}
              </ReportWarning>
            )}
            {returnToCredit(r) && (
              <AskStaff
                kind="creditReturn"
                recordKey={String(r.returnNo)}
                says="Crediting a return"
              />
            )}
            <RecordTabs
              kind="customerReturn"
              recordKey={r.returnNo}
              tabs={[
                {
                  value: "details",
                  label: "Details",
                  content: (
                    <>
                      <Section title="Return">
                        <DetailList
                          items={[
                            [
                              "Customer",
                              <span key="c">
                                <CustomerLink code={r.customerCode} /> {r.customerName}
                              </span>,
                            ],
                            ["BOL", <DespatchLink key="d" despatchNo={r.despatchNo} />],
                            [
                              "Invoice",
                              r.invoiceNo ? (
                                <span key="i" className="inline-flex items-center gap-1">
                                  <InvoiceLink invoiceNo={r.invoiceNo} />
                                  {r.invoiceStatus && (
                                    <StatusBadge kind="invoice" status={r.invoiceStatus} />
                                  )}
                                </span>
                              ) : (
                                "—"
                              ),
                            ],
                            ["Returned on", date(r.returnedOn)],
                            ["Reason", CUSTOMER_RETURN_REASON_LABELS[r.reason]],
                            ["Notes", text(r.notes)],
                            ["Restocked to", r.locationCode ?? "Nothing restocked"],
                            ["Ships again", r.reopenLines ? "Yes: the order lines reopened" : "No"],
                            ["Credit note", <ReturnCredit key="cn" ret={r} />],
                            ["Total quantity", qty(r.totalQuantity)],
                            ...(costs ? [["Scrapped value", money(r.scrappedValue)] as const] : []),
                            [
                              "Recorded",
                              `${dateTime(r.createdAt)}${r.createdByName ? ` by ${r.createdByName}` : ""}`,
                            ],
                          ]}
                        />
                      </Section>
                      <Section title="Lines">
                        <DataTable
                          rows={r.lines}
                          columns={lineColumns(costs)}
                          rowKey={(l) => l.id}
                          empty="No lines."
                        />
                      </Section>
                      <ComplaintsSection filter={{ returnNo: r.returnNo }} />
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

/** Puts a return marked as needing no credit back on the list of returns to credit. */
function CreditAfterAllButton({ ret }: { readonly ret: CustomerReturn }) {
  const save = useSaveNoCredit(ret);
  const [busy, setBusy] = useState(false);
  return (
    <Button
      variant="outline"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        const failed = await save(null);
        setBusy(false);
        if (failed) toast.error(failed);
        else toast.success(`Return ${ret.returnNo} waits for a credit again`);
      }}
    >
      Needs a credit after all
    </Button>
  );
}
