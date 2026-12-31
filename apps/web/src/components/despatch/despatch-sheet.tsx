import { useAtomValue } from "@effect/atom-react";
import type { DespatchDetail } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  ExternalLinkIcon,
  MapPinIcon,
  PrinterIcon,
  ReceiptTextIcon,
  TruckIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { Code, StatusBadge } from "@/components/app/page";
import { condensedTable } from "@/components/data-table/condensed";
import { ItemFlags } from "@/components/item-flags";
import { InvoiceLink, OrderLink } from "@/components/links";
import { OneLine } from "@/components/one-line";
import { CrossBorderBadge } from "@/components/orders/cross-border";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccess } from "@/lib/access";
import { formatDate, formatMoneyIn, formatNumber } from "@/lib/format";
import { orderNumber } from "@/lib/order-ref";
import { currentPlace, rememberPlanningScroll } from "@/lib/planning-back";
import { cn } from "@/lib/utils";
import { despatchAtom } from "@/rpc/despatch";
import { palletBreakdown, palletCount } from "./bol-copy";
import { BolJobsLeftOpen } from "./bol-jobs-left-open";
import {
  despatchStatusLabels,
  despatchStatusTones,
  invoiceIn,
  invoiceStatusLabels,
  invoiceStatusTones,
} from "./model";
import { ProofOfDeliveryPanel } from "./proof-of-delivery";

/** A despatch note: its lines, delivery address and the invoice it raised. */
export function DespatchSheet({
  despatchNo,
  onOpenChange,
  onShipAnother,
  backToPlanning = false,
}: {
  readonly despatchNo: number | null;
  readonly onOpenChange: (open: boolean) => void;
  /** Offers "Ship another", on the BOL just created. */
  readonly onShipAnother?: (() => void) | undefined;
  /**
   * Opened over a planning view (a Ship button: Trello card 83): Print BOL comes back to it, at
   * the same scroll position.
   */
  readonly backToPlanning?: boolean;
}) {
  return (
    <Sheet open={despatchNo !== null} onOpenChange={onOpenChange}>
      <SheetContent
        className="w-full gap-0 p-0 sm:max-w-2xl"
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        {despatchNo !== null && (
          <DespatchSheetBody
            despatchNo={despatchNo}
            onShipAnother={onShipAnother}
            backToPlanning={backToPlanning}
          />
        )}
      </SheetContent>
    </Sheet>
  );
}

interface ShipAnother {
  readonly onShipAnother: (() => void) | undefined;
  readonly backToPlanning: boolean;
}

function DespatchSheetBody({
  despatchNo,
  onShipAnother,
  backToPlanning,
}: { readonly despatchNo: number } & ShipAnother) {
  const result = useAtomValue(despatchAtom(despatchNo));
  return AsyncResult.builder(result)
    .onInitial(() => (
      <>
        <SheetHeader className="border-b px-6 pt-6 pb-5">
          <SheetTitle className="font-mono text-lg">BOL {despatchNo}</SheetTitle>
          <SheetDescription>Loading…</SheetDescription>
        </SheetHeader>
        <div className="space-y-3 px-6 py-5">
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full opacity-60" />
        </div>
      </>
    ))
    .onFailure(() => (
      <SheetHeader className="px-6 pt-6">
        <SheetTitle className="font-mono text-lg">BOL {despatchNo}</SheetTitle>
        <SheetDescription className="text-critical-ink">Couldn't load this BOL.</SheetDescription>
      </SheetHeader>
    ))
    .onSuccess((d) => (
      <DespatchDetailView
        despatch={d}
        onShipAnother={onShipAnother}
        backToPlanning={backToPlanning}
      />
    ))
    .render();
}

function DespatchDetailView({
  despatch: d,
  onShipAnother,
  backToPlanning,
}: { readonly despatch: DespatchDetail } & ShipAnother) {
  const { can, canCall } = useAccess();
  const prices = can("prices.view");
  const calledOff = d.lines.some((l) => l.callOff !== null);
  return (
    <>
      <SheetHeader className="gap-3 border-b px-6 pt-6 pb-5">
        <div className="flex flex-wrap items-center gap-2 pr-8">
          <StatusBadge tone={despatchStatusTones[d.status]}>
            {despatchStatusLabels[d.status]}
          </StatusBadge>
          {d.invoiceStatus && (
            <StatusBadge tone={invoiceStatusTones[d.invoiceStatus]}>
              Invoice {invoiceStatusLabels[d.invoiceStatus].toLowerCase()}
            </StatusBadge>
          )}
          {d.status === "confirmed" &&
            (d.proofOfDelivery ? (
              <StatusBadge tone="success">Proof of delivery</StatusBadge>
            ) : d.proofStatus === "missing" ? (
              <StatusBadge tone="warning">No proof of delivery</StatusBadge>
            ) : d.proofStatus === "on_file" ? (
              <StatusBadge tone="success">Signed copy on paper</StatusBadge>
            ) : null)}
          {d.blind && <StatusBadge tone="neutral">Blind note</StatusBadge>}
          {d.crossBorder && <CrossBorderBadge />}
        </div>
        <div className="space-y-1">
          <SheetTitle className="font-mono text-lg tracking-tight">BOL {d.despatchNo}</SheetTitle>
          <SheetDescription>
            <span className="text-foreground">{d.customerName}</span>
            {" · "}
            <span className="font-mono text-xs">{d.customerCode}</span>
            {" · "}
            {formatDate(d.despatchDate)}
          </SheetDescription>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" asChild>
            <Link to="/despatches/$despatchNo" params={{ despatchNo: String(d.despatchNo) }}>
              <ExternalLinkIcon />
              Open full page
            </Link>
          </Button>
          {d.status === "confirmed" && (
            <Button size="sm" variant="outline" asChild>
              <Link
                to="/despatches/$despatchNo/print"
                params={{ despatchNo: String(d.despatchNo) }}
                {...(backToPlanning
                  ? { search: { back: currentPlace() }, onClick: rememberPlanningScroll }
                  : {})}
              >
                <PrinterIcon />
                Print BOL
              </Link>
            </Button>
          )}
          {onShipAnother && (
            <Button size="sm" variant="outline" onClick={onShipAnother}>
              <TruckIcon />
              Ship another
            </Button>
          )}
        </div>
      </SheetHeader>
      <ScrollArea className="min-h-0 flex-1">
        <div className="space-y-7 px-6 py-5">
          <BolJobsLeftOpen despatch={d} />
          <dl
            className={cn(
              "bg-border grid gap-px overflow-hidden rounded-lg border",
              prices ? "grid-cols-3" : "grid-cols-2",
            )}
          >
            <Figure label="Lines" value={formatNumber(d.lineCount)} />
            <Figure label="Quantity" value={formatNumber(d.totalQuantity)} />
            {prices && (
              <Figure label="Invoice total" value={formatMoneyIn(d.invoiceTotal, invoiceIn(d))} />
            )}
          </dl>

          <div className="grid gap-4 sm:grid-cols-2">
            <InfoBlock icon={MapPinIcon} title="Deliver to">
              {d.deliveryAddress ? (
                <>
                  <p className="text-foreground font-medium">{d.deliveryAddress.name}</p>
                  {d.deliveryAddress.addressLines.map((line) => (
                    <p key={line}>{line}</p>
                  ))}
                  {(d.deliveryAddress.city || d.deliveryAddress.postcode) && (
                    <p>
                      {[
                        d.deliveryAddress.city,
                        d.deliveryAddress.region,
                        d.deliveryAddress.postcode,
                      ]
                        .filter(Boolean)
                        .join(" ")}
                    </p>
                  )}
                </>
              ) : (
                <p>Customer's main address</p>
              )}
            </InfoBlock>
            <InfoBlock icon={ReceiptTextIcon} title="Invoice">
              {d.invoiceNo ? (
                <p>
                  {canCall("getInvoice") ? (
                    <InvoiceLink invoiceNo={d.invoiceNo} />
                  ) : (
                    <Code>{d.invoiceNo}</Code>
                  )}
                </p>
              ) : (
                <p>No invoice raised</p>
              )}
            </InfoBlock>
            {palletCount(d) > 0 && (
              <InfoBlock icon={TruckIcon} title="Pallets" className="sm:col-span-2">
                <p className="text-foreground">
                  {formatNumber(palletCount(d))} {palletCount(d) === 1 ? "pallet" : "pallets"}
                  {d.palletGroups.length > 0 && (
                    <span className="text-muted-foreground"> · {palletBreakdown(d)}</span>
                  )}
                </p>
              </InfoBlock>
            )}
            {(d.haulier || d.narrative || d.driverNote) && (
              <InfoBlock icon={TruckIcon} title="Carrier and notes" className="sm:col-span-2">
                {d.haulier && <p className="text-foreground">{d.haulier}</p>}
                {d.narrative && <p className="whitespace-pre-line">{d.narrative}</p>}
                {d.driverNote && (
                  <p className="whitespace-pre-line">Driver only (not printed): {d.driverNote}</p>
                )}
              </InfoBlock>
            )}
          </div>

          {d.status !== "cancelled" && (
            <section aria-label="Proof of delivery">
              <h3 className="mb-2.5 text-sm font-semibold tracking-[-0.01em]">Proof of delivery</h3>
              <ProofOfDeliveryPanel despatch={d} />
            </section>
          )}

          <section>
            <h3 className="mb-2.5 text-sm font-semibold tracking-[-0.01em]">Lines</h3>
            <div className="overflow-x-auto rounded-lg border">
              <table className={cn("w-full text-sm whitespace-nowrap", condensedTable)}>
                <thead className="bg-muted/40 text-muted-foreground text-xs">
                  <tr className="[&>th]:h-8 [&>th]:px-3 [&>th]:font-medium">
                    <th className="text-left">Customer PO</th>
                    <th className="text-left">Order / line</th>
                    {calledOff && <th className="text-left">Call-off</th>}
                    <th className="text-left">Item</th>
                    <th className="w-1/3 text-left">Description</th>
                    <th className="text-right">Qty</th>
                    <th className="text-left">Line</th>
                  </tr>
                </thead>
                <tbody>
                  {d.lines.map((l) => (
                    <tr key={l.id} className="border-t [&>td]:px-3 [&>td]:py-2.5">
                      <td>
                        <span className="block max-w-24 truncate" title={l.customerPo}>
                          {l.customerPo || "—"}
                        </span>
                      </td>
                      <td>
                        <OrderLink orderNo={l.orderNo}>{orderNumber(l)}</OrderLink>
                      </td>
                      {calledOff && (
                        <td>
                          <OneLine fill className="min-w-16">
                            {l.callOff
                              ? `${l.callOff.seq}${l.callOff.reference ? ` · ${l.callOff.reference}` : ""}`
                              : ""}
                          </OneLine>
                        </td>
                      )}
                      <td>
                        <span className="flex items-center gap-1.5">
                          <Code>{l.partNo}</Code>
                          <ItemFlags ids={l.flagIds} />
                        </span>
                      </td>
                      <td className="text-muted-foreground">
                        <OneLine fill className="min-w-24">
                          {l.description}
                        </OneLine>
                      </td>
                      <td className="text-right font-medium tabular">{formatNumber(l.quantity)}</td>
                      <td className="text-muted-foreground">{l.completeLine ? "Complete" : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      </ScrollArea>
    </>
  );
}

function Figure({ label, value }: { readonly label: string; readonly value: ReactNode }) {
  return (
    <div className="bg-card px-3.5 py-3">
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="mt-1 text-[15px] font-semibold tabular">{value}</dd>
    </div>
  );
}

function InfoBlock({
  icon: Icon,
  title,
  children,
  className,
}: {
  readonly icon: typeof MapPinIcon;
  readonly title: string;
  readonly children: ReactNode;
  readonly className?: string;
}) {
  return (
    <div className={className}>
      <div className="text-muted-foreground mb-1.5 flex items-center gap-1.5 text-xs font-medium">
        <Icon className="size-3.5" />
        {title}
      </div>
      <div className="text-muted-foreground space-y-0.5 text-sm">{children}</div>
    </div>
  );
}
