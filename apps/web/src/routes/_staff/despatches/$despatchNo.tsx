import { useAtomValue } from "@effect/atom-react";
import type { DespatchDetail, DespatchLine } from "@rl-one/domain";
import { deliveryTimeText, FREIGHT_TERMS_LABELS } from "@rl-one/domain";
import { createFileRoute, Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  CircleSlashIcon,
  PencilIcon,
  PrinterIcon,
  ReceiptIcon,
  TruckIcon,
  Undo2Icon,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { RecordNotFound } from "@/components/app/page";
import { RecordTabs } from "@/components/app/record-tabs";
import { ComplaintsSection, RaiseComplaintButton } from "@/components/complaints/complaints";
import { type Column, DataTable } from "@/components/data-table";
import { deliveryMethodText } from "@/components/delivery/delivery-terms";
import { OrderInstructionsText } from "@/components/delivery/order-instructions";
import { palletBreakdown, palletCount } from "@/components/despatch/bol-copy";
import { BolJobsLeftOpen } from "@/components/despatch/bol-jobs-left-open";
import { CancelDespatchDialog } from "@/components/despatch/cancel-despatch-dialog";

import { CustomerReturnList } from "@/components/despatch/customer-returns";
import { DeliveryProblemPanel } from "@/components/despatch/delivery-problem";

import { invoiceIn } from "@/components/despatch/model";
import { ProofOfDeliveryPanel } from "@/components/despatch/proof-of-delivery";
import { ReadyForPickup } from "@/components/despatch/ready-for-pickup";
import { DetailList } from "@/components/detail-list";

import { ItemFlags } from "@/components/item-flags";
import { KeepOpen } from "@/components/keep-open";
import {
  CustomerLink,
  InvoiceLink,
  ItemLink,
  JobLink,
  OrderLink,
  PurchaseOrderLink,
  TripLink,
} from "@/components/links";
import { CrossBorderBadge } from "@/components/orders/cross-border";
import { Page, Section } from "@/components/page";
import { ReceiveButton } from "@/components/purchasing/expected/receive-button";
import { DetailPageSkeleton, QueryView } from "@/components/query-view";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { customsGaps, hasCustomsPage } from "@/lib/customs";
import { date, dateTime, formatMoney, formatMoneyIn, formatPlace, qty, text } from "@/lib/format";
import { orderNumber } from "@/lib/order-ref";
import { openedLater } from "@/lib/preloadable";
import { recordNo } from "@/lib/record-no";
import { recordTab, searchParams } from "@/lib/search-params";
import { customerReturnsAtom } from "@/rpc/customer-returns";
import { despatchAtom } from "@/rpc/despatch";

const CorrectDespatchDialog = openedLater(() =>
  import("@/components/despatch/correct-despatch-dialog").then((m) => m.CorrectDespatchDialog),
);
const RecordReturnDialog = openedLater(() =>
  import("@/components/despatch/customer-return-dialogs").then((m) => m.RecordReturnDialog),
);
const DespatchDeliveryDialog = openedLater(() =>
  import("@/components/despatch/despatch-delivery-dialog").then((m) => m.DespatchDeliveryDialog),
);
const DespatchFreightDialog = openedLater(() =>
  import("@/components/freight/despatch-freight").then((m) => m.DespatchFreightDialog),
);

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
  { header: "On the pallets", cell: (l) => palletBreakdown(l) || "—" },
];

const loadTag = (palletId: number) => ({
  search: { pallets: String(palletId) },
  className: "text-primary underline-offset-4 hover:underline",
  children: "Print its new load tag",
});

/**
 * Pallets this BOL took only part of: the rest stays in stock on the same pallet, which then
 * needs a new load tag with what is left (docs/departures.md, "Board is tracked by the sheet,
 * by PO": finished pallets keep their load tags).
 */
function PartPallets({ lines }: { readonly lines: ReadonlyArray<DespatchLine> }) {
  const part = lines.flatMap((l) =>
    l.pallets.filter((p) => (p.leftOnPallet ?? 0) > 0).map((p) => ({ ...p, partNo: l.partNo })),
  );
  if (part.length === 0) return null;
  return (
    <div className="mt-3 space-y-1 rounded-md border px-3 py-2 text-sm">
      <p className="font-medium">Part pallets shipped</p>
      {part.map((p) => (
        <p key={p.palletId} className="text-muted-foreground">
          Pallet <span className="font-mono">#{p.palletId}</span> ({p.partNo}): {qty(p.quantity)}{" "}
          shipped, {qty(p.leftOnPallet ?? 0)} still on it in stock.{" "}
          {/* A job's labels are only of the pallets it booked in; any other has a tag of its own. */}
          {p.madeByWoNo ? (
            <Link
              to="/production/$woNo/labels"
              params={{ woNo: String(p.madeByWoNo) }}
              {...loadTag(p.palletId)}
            />
          ) : (
            <Link to="/stock/load-tags" {...loadTag(p.palletId)} />
          )}
        </p>
      ))}
    </div>
  );
}

/** How much of a drop-ship the customer is known to have from the supplier on this PO. */
const arrivedFrom = (d: DespatchDetail, poNo: number): "none" | "some" | "all" => {
  const received = d.delivery !== null && d.delivery.outcome !== "refused";
  if (received || d.proofOfDelivery !== null || d.proofOnFile !== null) return "all";
  const lines = d.lines.filter((l) => l.openSupplierPoNo === poNo);
  if (lines.every((l) => (l.supplierArrived ?? 0) >= l.quantity)) return "all";
  return lines.some((l) => (l.supplierArrived ?? 0) > 0) ? "some" : "none";
};

const supplierDeliveryText = (d: DespatchDetail, poNo: number) =>
  ({
    none: "The supplier delivers these goods straight to the customer.",
    some: "The supplier delivered some of these goods straight to the customer.",
    all: "The supplier delivered these goods straight to the customer.",
  })[arrivedFrom(d, poNo)];

/**
 * Goods a supplier shipped straight to the customer, on a PO still open: without a receipt it
 * stays on the buyer's late list, and the supplier's invoice has nothing to match.
 */
function DirectFromSupplier({ despatch }: { readonly despatch: DespatchDetail }) {
  const { lines } = despatch;
  const mayReceive = useAccess().canCall("receiveGoods");
  const poNos = [...new Set(lines.flatMap((l) => l.openSupplierPoNo ?? []))];
  if (poNos.length === 0) return null;
  return (
    <section
      aria-label="Shipped by the supplier"
      className="bg-warning-soft text-warning-ink space-y-2 rounded-lg px-4 py-3 text-sm"
    >
      {poNos.map((poNo) => (
        <div key={poNo} className="flex flex-wrap items-center justify-between gap-3">
          <p>
            {supplierDeliveryText(despatch, poNo)}{" "}
            <PurchaseOrderLink poNo={poNo}>PO {poNo}</PurchaseOrderLink> is still open: receive it{" "}
            {arrivedFrom(despatch, poNo) === "none" && "once they arrive, "}to close it and to match
            the supplier's invoice. It adds no stock.
          </p>
          {mayReceive && <ReceiveButton poNo={poNo} size="sm" label={`Receive PO ${poNo}`} />}
        </div>
      ))}
    </section>
  );
}

/** What its commercial invoice for customs will print blank, said before anyone prints it. */
function CustomsGaps({ despatch }: { readonly despatch: DespatchDetail }) {
  const gaps = customsGaps(despatch);
  if (gaps === null) return null;
  return (
    <p
      role="note"
      className="bg-warning-soft text-warning-ink rounded-lg px-3.5 py-2.5 text-sm"
      data-testid="customs-gaps"
    >
      This ships outside Canada, and its commercial invoice for customs is not complete. {gaps}
    </p>
  );
}

/** For a number that is nobody's: what it is and where to look. */
const missing = (no: string | number) => ({
  kind: "BOL",
  id: String(no),
  back: { to: "/despatches", label: "All BOLs" } as const,
});

function DespatchNotePage() {
  const { despatchNo } = Route.useParams();
  const no = recordNo(despatchNo);
  if (!Number.isInteger(no) || no <= 0) {
    return <RecordNotFound {...missing(despatchNo)} />;
  }
  return <DespatchDetailView despatchNo={no} />;
}

/** What the BOL's buttons open. */
type BolDialog = "return" | "freight" | "correct" | "delivery" | "cancel";

function DespatchDetailView({ despatchNo }: { despatchNo: number }) {
  const { can, canCall } = useAccess();
  const prices = can("prices.view");
  const mayCancel = canCall("cancelDespatch");
  const mayChangeDelivery = canCall("setDespatchDelivery");
  const mayCorrect = canCall("correctDespatch");
  const mayChangeFreight = canCall("setDespatchFreight") && prices;
  const seesReturns = canCall("listCustomerReturns");
  const mayReturn = canCall("recordCustomerReturn") && seesReturns;
  const returns = AsyncResult.getOrElse(
    useAtomValue(customerReturnsAtom({ despatchNo })),
    () => [],
  );
  const [dialog, setDialog] = useState<BolDialog | null>(null);
  const opens = (name: BolDialog, icon: ReactNode, label: string) => (
    <Button variant="outline" onClick={() => setDialog(name)}>
      {icon}
      {label}
    </Button>
  );
  const shown = (name: BolDialog) => ({
    open: dialog === name,
    onOpenChange: (open: boolean) => setDialog(open ? name : null),
  });
  return (
    <QueryView
      atom={despatchAtom(despatchNo)}
      notFound={missing(despatchNo)}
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
        const confirmed = d.status === "confirmed";
        const freightEditable = mayChangeFreight && confirmed && d.invoiceStatus === "pending";
        const weight = (lb: number | null) => (lb === null ? "—" : `${qty(lb)} lb`);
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
                {confirmed && (
                  <>
                    {mayReturn && opens("return", <Undo2Icon />, "Record return")}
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
                    {freightEditable && opens("freight", <ReceiptIcon />, "Change freight")}
                    {mayCorrect && opens("correct", <PencilIcon />, "Correct BOL")}
                    {mayChangeDelivery && opens("delivery", <TruckIcon />, "Change delivery")}
                    {mayCancel && opens("cancel", <CircleSlashIcon />, "Cancel BOL")}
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
            <KeepOpen when={mayCorrect && confirmed} open={dialog === "correct"}>
              <CorrectDespatchDialog despatch={d} {...shown("correct")} />
            </KeepOpen>
            <KeepOpen when={mayChangeDelivery} open={dialog === "delivery"}>
              <DespatchDeliveryDialog despatch={d} {...shown("delivery")} />
            </KeepOpen>
            <KeepOpen when={freightEditable} open={dialog === "freight"}>
              <DespatchFreightDialog despatch={d} {...shown("freight")} />
            </KeepOpen>
            <KeepOpen when={mayReturn && confirmed} open={dialog === "return"}>
              <RecordReturnDialog despatch={d} returns={returns} {...shown("return")} />
            </KeepOpen>
            <KeepOpen when={mayCancel} open={dialog === "cancel"}>
              <CancelDespatchDialog despatch={d} {...shown("cancel")} />
            </KeepOpen>
            <BolJobsLeftOpen despatch={d} />
            <DeliveryProblemPanel despatch={d} />
            <ReadyForPickup despatch={d} />
            {confirmed && <DirectFromSupplier despatch={d} />}
            {confirmed && hasCustomsPage(d) && <CustomsGaps despatch={d} />}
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
                            [
                              "Delivery",
                              deliveryMethodText(d.deliveryMethod, d.haulier, d.supplierDelivers),
                            ],
                            [
                              "Trip",
                              d.tripNo !== null ? (
                                <TripLink key="t" tripNo={d.tripNo} tripDate={d.tripDate} />
                              ) : d.supplierDelivers ? (
                                "None: the supplier delivers it"
                              ) : (
                                "Not on a trip"
                              ),
                            ],
                            ["Delivery window", deliveryTimeText(d) ?? "Any time"],
                            d.boardTags.length > 0 && ["Tags", d.boardTags.join(", ")],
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
                                    `${address.number ? `${address.number}. ` : ""}${address.name}`,
                                    ...address.addressLines,
                                    ...formatPlace(address),
                                    address.contactName,
                                    address.phone,
                                  ]
                                    .filter(Boolean)
                                    .join("\n")
                                : "Account address",
                            ],
                            d.addressChangedSince && [
                              "Address",
                              "Changed since this went: the BOL keeps where it was sent",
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
                            prices && [
                              "Invoice total",
                              formatMoneyIn(d.invoiceTotal, invoiceIn(d)),
                            ],
                            [
                              "Freight",
                              d.freight
                                ? `${d.freight.description}${d.freight.amount === null ? "" : ` · ${formatMoneyIn(d.freight.amount, invoiceIn(d))}`}${d.freight.method === "manual" ? " (typed)" : ""}`
                                : "None",
                            ],
                            !!d.freightReason && ["Why freight is billed", d.freightReason],
                            ["Lines", d.lineCount],
                            ["Total quantity", qty(d.totalQuantity)],
                            [
                              "Pallets",
                              palletCount(d) === 0
                                ? "—"
                                : `${qty(palletCount(d))}${
                                    d.palletGroups.length > 0
                                      ? ` (${d.palletGroups
                                          .map((g) => `${g.pallets} × ${qty(g.quantity)}`)
                                          .join(", ")})`
                                      : ""
                                  }`,
                            ],
                            ["Gross weight", weight(d.grossWeight)],
                            ["Net weight", weight(d.netWeight)],
                            ["Volume", d.volume === null ? "—" : `${qty(d.volume)} ft³`],
                            d.orderInstructions.length > 0 && [
                              "Special instructions",
                              <OrderInstructionsText key="oi" instructions={d.orderInstructions} />,
                            ],
                            ["Narrative", text(d.narrative)],
                            !!d.driverNote && ["Driver only (not printed)", d.driverNote],
                            (d.customerNotified || d.invoiceSentFirst) && [
                              "Before it shipped",
                              [
                                d.customerNotified && "Customer told",
                                d.invoiceSentFirst && "Invoice sent",
                              ]
                                .filter(Boolean)
                                .join(", "),
                            ],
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
