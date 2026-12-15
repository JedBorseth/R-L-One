import type { DespatchLine } from "@rl-one/domain";
import { deliveryWindowLabel, FREIGHT_TERMS_LABELS } from "@rl-one/domain";
import { createFileRoute, Link } from "@tanstack/react-router";
import { CircleSlashIcon, PrinterIcon, TruckIcon } from "lucide-react";
import { useState } from "react";
import { type Column, DataTable } from "@/components/data-table";
import { deliveryMethodText } from "@/components/delivery/delivery-terms";
import { CancelDespatchDialog } from "@/components/despatch/cancel-despatch-dialog";
import { DespatchDeliveryDialog } from "@/components/despatch/despatch-delivery-dialog";
import { ProofOfDeliveryPanel } from "@/components/despatch/proof-of-delivery";
import { DetailList } from "@/components/detail-list";
import { CustomerLink, InvoiceLink, OrderLink, PartLink } from "@/components/links";
import { Page, Section } from "@/components/page";
import { DetailPageSkeleton, ErrorMessage, QueryView } from "@/components/query-view";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { date, dateTime, money, qty, text } from "@/lib/format";
import { despatchAtom } from "@/rpc/despatch";

export const Route = createFileRoute("/_staff/despatches/$despatchNo")({
  component: DespatchNotePage,
});

const lineColumns: ReadonlyArray<Column<DespatchLine>> = [
  {
    header: "Order / line",
    cell: (l) => <OrderLink orderNo={l.orderNo}>{`${l.orderNo}/${l.lineNo}`}</OrderLink>,
  },
  { header: "Customer PO", cell: (l) => text(l.customerPo) },
  { header: "Part", cell: (l) => <PartLink partId={l.partId}>{l.partNo}</PartLink> },
  { header: "Description", cell: (l) => text(l.description), className: "max-w-xs truncate" },
  { header: "Due", cell: (l) => date(l.dueOn) },
  { header: "Quantity", cell: (l) => qty(l.quantity), numeric: true },
  { header: "Closed line", cell: (l) => (l.completeLine ? "Yes" : "No") },
  {
    header: "Pallets",
    cell: (l) => l.pallets.map((p) => `${p.palletId}×${qty(p.quantity)}`).join(", ") || "—",
    className: "font-mono text-xs",
  },
];

function DespatchNotePage() {
  const { despatchNo } = Route.useParams();
  const no = Number(despatchNo);
  if (!Number.isInteger(no) || no <= 0) {
    return (
      <Page title="Despatch note">
        <ErrorMessage message={`"${despatchNo}" is not a despatch note number.`} />
      </Page>
    );
  }
  return <DespatchDetailView despatchNo={no} />;
}

function DespatchDetailView({ despatchNo }: { despatchNo: number }) {
  const { can, canCall } = useAccess();
  const prices = can("prices.view");
  const mayCancel = canCall("cancelDespatch");
  const mayChangeDelivery = canCall("setDespatchDelivery");
  const [cancelling, setCancelling] = useState(false);
  const [changingDelivery, setChangingDelivery] = useState(false);
  const atom = despatchAtom(despatchNo);
  return (
    <QueryView
      atom={atom}
      loading={
        <DetailPageSkeleton
          title={
            <span className="flex flex-wrap items-center gap-2">
              Despatch note <span className="font-mono">{despatchNo}</span>
            </span>
          }
        />
      }
    >
      {(d) => {
        const address = d.deliveryAddress;
        return (
          <Page
            title={
              <span className="flex flex-wrap items-center gap-2">
                Despatch note <span className="font-mono">{d.despatchNo}</span>
                <StatusBadge kind="despatch" status={d.status} />
              </span>
            }
            actions={
              d.status === "confirmed" && (
                <div className="flex flex-wrap gap-2">
                  {mayChangeDelivery && (
                    <Button variant="outline" onClick={() => setChangingDelivery(true)}>
                      <TruckIcon />
                      Change delivery
                    </Button>
                  )}
                  {mayCancel && (
                    <Button variant="outline" onClick={() => setCancelling(true)}>
                      <CircleSlashIcon />
                      Cancel despatch
                    </Button>
                  )}
                  <Button asChild>
                    <Link
                      to="/despatches/$despatchNo/print"
                      params={{ despatchNo: String(d.despatchNo) }}
                    >
                      <PrinterIcon />
                      Print despatch note
                    </Link>
                  </Button>
                </div>
              )
            }
          >
            {mayChangeDelivery && (
              <DespatchDeliveryDialog
                despatch={d}
                open={changingDelivery}
                onOpenChange={setChangingDelivery}
              />
            )}
            {mayCancel && (
              <CancelDespatchDialog despatch={d} open={cancelling} onOpenChange={setCancelling} />
            )}
            <Section title="Despatch">
              <DetailList
                items={[
                  [
                    "Customer",
                    <span key="c">
                      <CustomerLink code={d.customerCode} /> {d.customerName}
                    </span>,
                  ],
                  ["Despatch date", date(d.despatchDate)],
                  ["Delivery", deliveryMethodText(d.deliveryMethod, d.haulier)],
                  ["Delivery window", deliveryWindowLabel(d.deliveryWindow)],
                  ["Freight terms", FREIGHT_TERMS_LABELS[d.freightTerms]],
                  ["Call ahead", d.callAhead ? d.callAheadNote || "Yes" : "No"],
                  [
                    "Deliver to",
                    address
                      ? [
                          address.number ? `${address.number}. ${address.name}` : address.name,
                          ...address.addressLines,
                          address.postcode,
                          address.phone,
                        ]
                          .filter(Boolean)
                          .join("\n")
                      : "Account address",
                  ],
                  [
                    "Invoice",
                    d.invoiceNo ? (
                      <span key="i" className="flex items-center gap-1">
                        <InvoiceLink invoiceNo={d.invoiceNo} />
                        {d.invoiceStatus && <StatusBadge kind="invoice" status={d.invoiceStatus} />}
                      </span>
                    ) : (
                      "—"
                    ),
                  ],
                  ...(prices ? [["Invoice total", money(d.invoiceTotal)] as const] : []),
                  ["Lines", d.lineCount],
                  ["Total quantity", qty(d.totalQuantity)],
                  ["Narrative", text(d.narrative)],
                  ["Despatch note", d.blind ? "Blind (no RL Packaging details)" : "Standard"],
                  ["Created", dateTime(d.createdAt)],
                ]}
              />
            </Section>
            <Section title="Proof of delivery">
              <ProofOfDeliveryPanel despatch={d} />
            </Section>
            <Section title="Lines">
              <DataTable
                rows={d.lines}
                columns={lineColumns}
                rowKey={(l) => l.id}
                empty="No lines."
              />
            </Section>
          </Page>
        );
      }}
    </QueryView>
  );
}
