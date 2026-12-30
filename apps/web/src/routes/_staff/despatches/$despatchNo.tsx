import { useAtomValue } from "@effect/atom-react";
import type { DespatchLine } from "@rl-one/domain";
import { deliveryWindowLabel, FREIGHT_TERMS_LABELS } from "@rl-one/domain";
import { createFileRoute, Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { CircleSlashIcon, PrinterIcon, ReceiptIcon, TruckIcon, Undo2Icon } from "lucide-react";
import { useState } from "react";
import { RecordTabs } from "@/components/app/record-tabs";
import { ComplaintsSection, RaiseComplaintButton } from "@/components/complaints/complaints";
import { type Column, DataTable } from "@/components/data-table";
import { deliveryMethodText } from "@/components/delivery/delivery-terms";
import { OrderInstructionsText } from "@/components/delivery/order-instructions";
import { CancelDespatchDialog } from "@/components/despatch/cancel-despatch-dialog";
import { CustomerReturnList, RecordReturnDialog } from "@/components/despatch/customer-returns";
import { DeliveryProblemPanel } from "@/components/despatch/delivery-problem";
import { DespatchDeliveryDialog } from "@/components/despatch/despatch-delivery-dialog";
import { ProofOfDeliveryPanel } from "@/components/despatch/proof-of-delivery";
import { ReadyForPickup } from "@/components/despatch/ready-for-pickup";
import { DetailList } from "@/components/detail-list";
import { DespatchFreightDialog } from "@/components/freight/despatch-freight";
import { ItemFlags } from "@/components/item-flags";
import {
  CustomerLink,
  InvoiceLink,
  ItemLink,
  JobLink,
  OrderLink,
  TripLink,
} from "@/components/links";
import { CrossBorderBadge } from "@/components/orders/cross-border";
import { Page, Section } from "@/components/page";
import { DetailPageSkeleton, ErrorMessage, QueryView } from "@/components/query-view";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { date, dateTime, formatMoney, formatMoneyIn, formatPlace, qty, text } from "@/lib/format";
import { orderNumber } from "@/lib/order-ref";
import { recordTab, searchParams } from "@/lib/search-params";
import { customerReturnsAtom } from "@/rpc/customer-returns";
import { despatchAtom } from "@/rpc/despatch";

export const Route = createFileRoute("/_staff/despatches/$despatchNo")({
  validateSearch: searchParams(recordTab),
  component: DespatchNotePage,
});

const lineColumns: ReadonlyArray<Column<DespatchLine>> = [
  { header: "Customer PO", cell: (l) => text(l.customerPo) },
  {
    header: "Order / line",
    cell: (l) => <OrderLink orderNo={l.orderNo}>{orderNumber(l)}</OrderLink>,
  },
  { header: "Job", cell: (l) => (l.woNo === null ? "—" : <JobLink woNo={l.woNo} />) },
  {
    header: "Item",
    cell: (l) => (
      <span className="inline-flex items-center gap-1.5">
        <ItemLink specNo={l.specNo} versionNo={l.versionNo} partId={l.partId}>
          {l.partNo}
        </ItemLink>
        <ItemFlags ids={l.flagIds} />
      </span>
    ),
  },
  { header: "Description", cell: (l) => text(l.description), className: "max-w-xs truncate" },
  { header: "Due", cell: (l) => date(l.dueOn) },
  { header: "Delivery ref", cell: (l) => text(l.deliveryRef) },
  { header: "Quantity", cell: (l) => qty(l.quantity), numeric: true },
  { header: "Shipped before", cell: (l) => qty(l.shippedBefore), numeric: true },
  { header: "To follow", cell: (l) => qty(l.toFollow), numeric: true },
  { header: "Closed line", cell: (l) => (l.completeLine ? "Yes" : "No") },
  {
    header: "Pallets",
    cell: (l) => l.pallets.map((p) => `${p.palletId}×${qty(p.quantity)}`).join(", ") || "—",
    className: "font-mono text-xs",
  },
];

/**
 * Pallets this BOL took only part of: the rest stays in stock on the same pallet, which then
 * needs a new load tag with what is left (docs/departures.md, "Board is tracked by the sheet,
 * by PO": finished pallets keep their load tags).
 */
function PartPallets({ lines }: { readonly lines: ReadonlyArray<DespatchLine> }) {
  const part = lines.flatMap((l) =>
    l.pallets
      .filter((p) => (p.leftOnPallet ?? 0) > 0)
      .map((p) => ({ ...p, woNo: l.woNo, partNo: l.partNo })),
  );
  if (part.length === 0) return null;
  return (
    <div className="mt-3 space-y-1 rounded-md border px-3 py-2 text-sm">
      <p className="font-medium">Part pallets shipped</p>
      {part.map((p) => (
        <p key={p.palletId} className="text-muted-foreground">
          Pallet <span className="font-mono">#{p.palletId}</span> ({p.partNo}): {qty(p.quantity)}{" "}
          shipped, {qty(p.leftOnPallet ?? 0)} still on it in stock.{" "}
          {p.woNo !== null && (
            <Link
              to="/production/$woNo/labels"
              params={{ woNo: String(p.woNo) }}
              search={{ pallets: String(p.palletId) }}
              className="text-primary underline-offset-4 hover:underline"
            >
              Print its new load tag
            </Link>
          )}
        </p>
      ))}
    </div>
  );
}

function DespatchNotePage() {
  const { despatchNo } = Route.useParams();
  const no = Number(despatchNo);
  if (!Number.isInteger(no) || no <= 0) {
    return (
      <Page title="BOL">
        <ErrorMessage message={`"${despatchNo}" is not a BOL number.`} />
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
  const mayChangeFreight = canCall("setDespatchFreight") && prices;
  const [changingFreight, setChangingFreight] = useState(false);
  const seesReturns = canCall("listCustomerReturns");
  const mayReturn = canCall("recordCustomerReturn") && seesReturns;
  const [returning, setReturning] = useState(false);
  const returnsResult = useAtomValue(customerReturnsAtom({ despatchNo }));
  const returns = AsyncResult.getOrElse(returnsResult, () => []);
  const atom = despatchAtom(despatchNo);
  return (
    <QueryView
      atom={atom}
      loading={
        <DetailPageSkeleton
          title={
            <span className="flex flex-wrap items-center gap-2">
              BOL <span className="font-mono">{despatchNo}</span>
            </span>
          }
        />
      }
    >
      {(d) => {
        const address = d.deliveryAddress;
        // Freight can change until accounting issues the invoice (docs/transport.md).
        const freightEditable =
          mayChangeFreight && d.status === "confirmed" && d.invoiceStatus === "pending";
        return (
          <Page
            title={
              <span className="flex flex-wrap items-center gap-2">
                BOL <span className="font-mono">{d.despatchNo}</span>
                <StatusBadge kind="despatch" status={d.status} />
                {d.crossBorder && <CrossBorderBadge />}
              </span>
            }
            actions={
              <div className="flex flex-wrap gap-2">
                {d.status === "confirmed" && (
                  <>
                    {mayReturn && (
                      <Button variant="outline" onClick={() => setReturning(true)}>
                        <Undo2Icon />
                        Record return
                      </Button>
                    )}
                    {/* While a delivery problem is open, its panel below raises it. */}
                    {(d.deliveryProblem === null || d.deliveryProblem.handled !== null) && (
                      <RaiseComplaintButton
                        about={{
                          customerCode: d.customerCode,
                          customerName: d.customerName,
                          despatchNo: d.despatchNo,
                        }}
                      />
                    )}
                    {freightEditable && (
                      <Button variant="outline" onClick={() => setChangingFreight(true)}>
                        <ReceiptIcon />
                        Change freight
                      </Button>
                    )}
                    {mayChangeDelivery && (
                      <Button variant="outline" onClick={() => setChangingDelivery(true)}>
                        <TruckIcon />
                        Change delivery
                      </Button>
                    )}
                    {mayCancel && (
                      <Button variant="outline" onClick={() => setCancelling(true)}>
                        <CircleSlashIcon />
                        Cancel BOL
                      </Button>
                    )}
                    <Button asChild>
                      <Link
                        to="/despatches/$despatchNo/print"
                        params={{ despatchNo: String(d.despatchNo) }}
                      >
                        <PrinterIcon />
                        Print BOL
                      </Link>
                    </Button>
                  </>
                )}
              </div>
            }
          >
            {mayChangeDelivery && (
              <DespatchDeliveryDialog
                despatch={d}
                open={changingDelivery}
                onOpenChange={setChangingDelivery}
              />
            )}
            {freightEditable && (
              <DespatchFreightDialog
                despatch={d}
                open={changingFreight}
                onOpenChange={setChangingFreight}
              />
            )}
            {mayReturn && d.status === "confirmed" && (
              <RecordReturnDialog
                despatch={d}
                returns={returns}
                open={returning}
                onOpenChange={setReturning}
              />
            )}
            {mayCancel && (
              <CancelDespatchDialog despatch={d} open={cancelling} onOpenChange={setCancelling} />
            )}
            <DeliveryProblemPanel despatch={d} />
            <ReadyForPickup despatch={d} />
            <RecordTabs
              kind="despatch"
              recordKey={d.despatchNo}
              tabs={[
                {
                  value: "details",
                  label: "Details",
                  content: (
                    <>
                      <Section title="BOL">
                        <DetailList
                          items={[
                            [
                              "Customer",
                              <span key="c">
                                <CustomerLink code={d.customerCode} /> {d.customerName}
                              </span>,
                            ],
                            ["Ship date", date(d.despatchDate)],
                            ["Delivery", deliveryMethodText(d.deliveryMethod, d.haulier)],
                            [
                              "Trip",
                              d.tripNo === null ? (
                                "Not on a trip"
                              ) : (
                                <TripLink key="t" tripNo={d.tripNo} tripDate={d.tripDate} />
                              ),
                            ],
                            ["Delivery window", deliveryWindowLabel(d.deliveryWindow)],
                            ["Freight terms", FREIGHT_TERMS_LABELS[d.freightTerms]],
                            ...(d.deliveryMethod === "carrier"
                              ? ([
                                  ["PRO number", text(d.proNumber)],
                                  ["Bill freight to", text(d.freightBillTo)],
                                  ["Freight class", text(d.freightClass)],
                                  [
                                    "Declared value",
                                    d.declaredValue === null ? "—" : formatMoney(d.declaredValue),
                                  ],
                                ] as const)
                              : []),
                            ["Call ahead", d.callAhead ? d.callAheadNote || "Yes" : "No"],
                            [
                              "Deliver to",
                              address
                                ? [
                                    address.number
                                      ? `${address.number}. ${address.name}`
                                      : address.name,
                                    ...address.addressLines,
                                    ...formatPlace(address),
                                    address.contactName,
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
                                  {d.invoiceStatus && (
                                    <StatusBadge kind="invoice" status={d.invoiceStatus} />
                                  )}
                                </span>
                              ) : (
                                "—"
                              ),
                            ],
                            ...(prices
                              ? [
                                  [
                                    "Invoice total",
                                    formatMoneyIn(d.invoiceTotal, d.invoiceCurrencyCode),
                                  ] as const,
                                ]
                              : []),
                            [
                              "Freight",
                              d.freight
                                ? `${d.freight.description}${d.freight.amount === null ? "" : ` · ${formatMoneyIn(d.freight.amount, d.invoiceCurrencyCode)}`}${d.freight.method === "manual" ? " (typed)" : ""}`
                                : "None",
                            ],
                            ["Lines", d.lineCount],
                            ["Total quantity", qty(d.totalQuantity)],
                            ...(d.orderInstructions.length > 0
                              ? [
                                  [
                                    "Special instructions",
                                    <OrderInstructionsText
                                      key="oi"
                                      instructions={d.orderInstructions}
                                    />,
                                  ] as const,
                                ]
                              : []),
                            ["Narrative", text(d.narrative)],
                            ["BOL", d.blind ? "Blind (no RL Packaging details)" : "Standard"],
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
                        {d.status !== "cancelled" && <PartPallets lines={d.lines} />}
                      </Section>
                      {seesReturns && returns.length > 0 && (
                        <Section
                          title="Returns"
                          description="Goods the customer sent back against this BOL."
                        >
                          <CustomerReturnList
                            returns={returns}
                            showCosts={can("costs.view")}
                            empty="Nothing has come back."
                          />
                        </Section>
                      )}
                      <ComplaintsSection filter={{ despatchNo: d.despatchNo }} />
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
