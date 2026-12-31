import { useAtomValue } from "@effect/atom-react";
import type { InvoiceDetail, InvoiceLine, InvoiceSummary, PriceCurrency } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  BookCheckIcon,
  CircleAlertIcon,
  CircleSlashIcon,
  ExternalLinkIcon,
  FilePlus2Icon,
  LockIcon,
  MailCheckIcon,
  PrinterIcon,
  SendIcon,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { LinePrice } from "@/components/app/line-price";
import { Code, EmptyMessage } from "@/components/app/page";
import { condensedTable } from "@/components/data-table/condensed";
import { palletBreakdown } from "@/components/despatch/bol-copy";
import { DespatchLink, ItemLink, OrderLink } from "@/components/links";
import { OneLine } from "@/components/one-line";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccess } from "@/lib/access";
import { dateTime, formatDate, formatMoneyIn, formatNumber, formatRate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { invoiceAtom } from "@/rpc/invoices";
import { ChangedSinceExportNote } from "./changed-since-export";
import { DepositsNotIssued } from "./deposit-not-issued";
import { InvoiceActions } from "./invoice-actions";
import { ConfirmBatchDialog } from "./invoice-batch";
import { InvoiceChecks } from "./invoice-checks";
import { InvoiceDeliveryWarning } from "./invoice-delivery-warning";
import {
  goodsBackLabel,
  InvoiceStatusBadge,
  InvoiceTypeBadge,
  invoiceTaxLabel,
  lineAdjustments,
  linePallets,
  SignedMoney,
  shipmentFacts,
  taxedGoods,
  typeMeta,
} from "./invoice-meta";
import { InvoiceTaxWarning } from "./invoice-tax-warning";
import { TermsMissing } from "./invoice-terms-note";
import { invoiceOriginMarks } from "./invoice-wording";
import { sendText } from "./mark-sent";
import { SignedBolNote, waitsForSignedBol } from "./signed-bol";

/**
 * One invoice or credit note in a side sheet: header, bill-to, lines, tax summary,
 * totals, the issue → post hand-off, credit notes and voiding. "Mark sent" only records that it
 * went: invoices never go to customers from RL One itself (company policy).
 */
export function InvoiceSheet({
  invoiceNo,
  onOpenInvoice,
  onClose,
}: {
  readonly invoiceNo: number | undefined;
  readonly onOpenInvoice: (invoiceNo: number) => void;
  readonly onClose: () => void;
}) {
  return (
    <Sheet open={invoiceNo !== undefined} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="w-full gap-0 overflow-y-auto p-0 sm:max-w-[760px]">
        {invoiceNo !== undefined && (
          <InvoiceSheetBody invoiceNo={invoiceNo} onOpenInvoice={onOpenInvoice} />
        )}
      </SheetContent>
    </Sheet>
  );
}

function InvoiceSheetBody({
  invoiceNo,
  onOpenInvoice,
}: {
  readonly invoiceNo: number;
  readonly onOpenInvoice: (invoiceNo: number) => void;
}) {
  const result = useAtomValue(invoiceAtom(invoiceNo));
  return AsyncResult.builder(result)
    .onInitial(() => <SheetSkeleton invoiceNo={invoiceNo} />)
    .onErrorTag("NotFound", () => (
      <>
        <SheetTitle className="sr-only">Invoice {invoiceNo}</SheetTitle>
        <EmptyMessage
          icon={CircleAlertIcon}
          title={`No invoice ${invoiceNo}`}
          description="It may have been voided and removed. Close this panel and refresh the list."
        />
      </>
    ))
    .onFailure(() => (
      <>
        <SheetTitle className="sr-only">Invoice {invoiceNo}</SheetTitle>
        <EmptyMessage
          icon={CircleAlertIcon}
          title="Couldn't load this invoice"
          description="The server didn't answer. Check your connection and try again."
        />
      </>
    ))
    .onSuccess((invoice) => <InvoiceView invoice={invoice} onOpenInvoice={onOpenInvoice} />)
    .render();
}

function InvoiceView({
  invoice,
  onOpenInvoice,
}: {
  readonly invoice: InvoiceDetail;
  readonly onOpenInvoice: (invoiceNo: number) => void;
}) {
  const [action, setAction] = useState<"issue" | "post" | null>(null);
  const { can, canCall } = useAccess();
  const credit = invoice.type === "credit_note";
  const originMarks = invoiceOriginMarks(invoice);
  const docLabel = typeMeta[invoice.type].label;

  return (
    <div className="flex min-h-full flex-col">
      {/* Header */}
      <div className="border-b px-6 pt-6 pb-5">
        <div className="flex items-center gap-2 pr-8">
          <InvoiceTypeBadge type={invoice.type} />
          <InvoiceStatusBadge status={invoice.status} />
        </div>
        <SheetTitle className="mt-3 flex items-baseline gap-2 text-xl font-semibold tracking-[-0.02em]">
          {docLabel} <span className="font-mono text-lg font-medium">{invoice.invoiceNo}</span>
        </SheetTitle>
        <SheetDescription className="mt-0.5">
          {invoice.customerName} · {formatDate(invoice.invoiceDate)}
        </SheetDescription>
        <div className="mt-5 flex items-end justify-between gap-4">
          <div>
            <div className="text-muted-foreground text-xs font-medium">
              {credit ? "Credit total" : "Invoice total"}
            </div>
            <div className="mt-1 text-[1.75rem] leading-none font-semibold tracking-[-0.03em]">
              <SignedMoney
                value={invoice.total}
                credit={credit}
                currency={invoice}
                className="text-foreground"
              />
              <span className="text-muted-foreground ml-1.5 text-sm font-medium tracking-normal">
                {invoice.currencyCode}
              </span>
            </div>
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            <Button size="sm" variant="outline" asChild>
              <Link to="/invoices/$invoiceNo" params={{ invoiceNo: String(invoice.invoiceNo) }}>
                <ExternalLinkIcon />
                Open full page
              </Link>
            </Button>
            {can("prices.view") && (
              <Button size="sm" variant="outline" asChild>
                <Link
                  to="/invoices/$invoiceNo/print"
                  params={{ invoiceNo: String(invoice.invoiceNo) }}
                >
                  <PrinterIcon />
                  Print
                </Link>
              </Button>
            )}
            {invoice.status === "pending" &&
              !waitsForSignedBol(invoice) &&
              canCall("issueInvoices") && (
                <Button size="sm" variant="outline" onClick={() => setAction("issue")}>
                  <SendIcon />
                  Issue
                </Button>
              )}
            {invoice.status === "issued" && canCall("markInvoicesPosted") && (
              <Button size="sm" variant="outline" onClick={() => setAction("post")}>
                <BookCheckIcon />
                Mark posted
              </Button>
            )}
            <InvoiceActions invoice={invoice} size="sm" onCredited={onOpenInvoice} />
          </div>
        </div>
      </div>

      <div className="flex flex-1 flex-col gap-7 px-6 py-6">
        <ChangedSinceExportNote invoice={invoice} />
        <InvoiceChecks invoice={invoice} />
        <SignedBolNote invoice={invoice} />
        <InvoiceTaxWarning invoice={invoice} />
        <TermsMissing rows={[invoice]} />
        <DepositsNotIssued rows={[invoice]} />
        <InvoiceDeliveryWarning invoice={invoice} />

        {/* Facts + bill to */}
        <div className="grid gap-6 sm:grid-cols-[1fr_1fr]">
          <BillTo invoice={invoice} />
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
            <Fact label={credit ? "Credit date" : "Invoice date"}>
              {formatDate(invoice.invoiceDate)}
            </Fact>
            {credit && invoice.creditedInvoiceNo !== null && (
              <Fact label="Credits">
                <OpenInvoice invoiceNo={invoice.creditedInvoiceNo} onOpen={onOpenInvoice} />
              </Fact>
            )}
            {invoice.onAccount && (
              <>
                <Fact label="Credits">On account, not checked against an invoice</Fact>
                <Fact label="Old invoice">{invoice.oldInvoiceNo || <Muted>None given</Muted>}</Fact>
              </>
            )}
            <Fact label="Customer PO">{invoice.customerPo || <Muted>None</Muted>}</Fact>
            <Fact label="Sales order">
              {invoice.salesOrderNo !== null ? (
                <OrderLink orderNo={invoice.salesOrderNo} />
              ) : (
                <Muted>—</Muted>
              )}
            </Fact>
            <Fact label="BOL">
              {invoice.despatchNo !== null ? (
                <DespatchLink despatchNo={invoice.despatchNo} />
              ) : (
                <Muted>—</Muted>
              )}
            </Fact>
            <Fact label="Rep">{invoice.rep?.name ?? <Muted>None</Muted>}</Fact>
            {invoice.goodsBack !== null && (
              <Fact label="Goods back">{goodsBackLabel[invoice.goodsBack]}</Fact>
            )}
            {invoice.replacementInvoiceNo !== null && (
              <Fact label="Replaced by">
                <OpenInvoice invoiceNo={invoice.replacementInvoiceNo} onOpen={onOpenInvoice} />
              </Fact>
            )}
            {invoice.replacesCreditNos.length > 0 && (
              <Fact label="Raised after credit">
                {invoice.replacesCreditNos.map((no) => (
                  <OpenInvoice key={no} invoiceNo={no} onOpen={onOpenInvoice} />
                ))}
              </Fact>
            )}
            {invoice.deposit !== null && invoice.depositOrderNo !== null && (
              <Fact label="Deposit">
                {formatMoneyIn(invoice.deposit.left, invoice)} left for{" "}
                <OrderLink orderNo={invoice.depositOrderNo}>
                  order {invoice.depositOrderNo}
                </OrderLink>
              </Fact>
            )}
            {shipmentFacts(invoice).map(([label, value]) => (
              <Fact key={label} label={label}>
                {value}
              </Fact>
            ))}
          </dl>
        </div>

        {invoice.narrative && (
          <div className="bg-muted/40 rounded-lg border px-4 py-3 text-sm whitespace-pre-line">
            {invoice.narrative}
          </div>
        )}

        {originMarks.length > 0 && (
          <p className="text-muted-foreground text-sm">
            Prints on this invoice to the United States: {originMarks.join(" · ")}
          </p>
        )}

        <Lines lines={invoice.lines} credit={credit} currency={invoice} />

        <div className="grid gap-6 sm:grid-cols-2">
          <Timeline invoice={invoice} />
          <Totals invoice={invoice} />
        </div>

        {invoice.creditNotes.length > 0 && (
          <CreditNotes creditNotes={invoice.creditNotes} onOpenInvoice={onOpenInvoice} />
        )}

        <p className="text-muted-foreground mt-auto flex items-start gap-2 border-t pt-4 text-xs">
          <LockIcon className="mt-px size-3.5 shrink-0" />
          Accounting prints and sends invoices, then posts them to QuickBooks.
        </p>
      </div>

      <ConfirmBatchDialog
        action={action}
        rows={action ? [invoice] : []}
        onClose={() => setAction(null)}
        onDone={() => undefined}
      />
    </div>
  );
}

/** Another document's number, opened in this sheet. */
const OpenInvoice = ({
  invoiceNo,
  onOpen,
}: {
  readonly invoiceNo: number;
  readonly onOpen: (invoiceNo: number) => void;
}) => (
  <button
    type="button"
    className="hover:text-brand mr-1.5 underline-offset-4 hover:underline"
    onClick={() => onOpen(invoiceNo)}
  >
    <Code>{invoiceNo}</Code>
  </button>
);

function Fact({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 truncate text-right sm:text-left">{children}</dd>
    </>
  );
}

const Muted = ({ children }: { readonly children: ReactNode }) => (
  <span className="text-muted-foreground/70">{children}</span>
);

function SectionTitle({
  children,
  aside,
}: {
  readonly children: ReactNode;
  readonly aside?: ReactNode;
}) {
  return (
    <div className="mb-2.5 flex items-baseline justify-between">
      <h3 className="text-[13px] font-semibold tracking-[-0.01em]">{children}</h3>
      {aside && <span className="text-muted-foreground text-xs">{aside}</span>}
    </div>
  );
}

/** Who it is billed to: the account's address, as it was at issue once it is issued. */
function BillTo({ invoice }: { readonly invoice: InvoiceDetail }) {
  const { name, lines, city, region, postcode } = invoice.invoiceAddress;
  return (
    <div className="text-sm">
      <div className="text-muted-foreground mb-1.5 text-xs font-medium">Bill to</div>
      <div className="font-medium">{name}</div>
      <Code className="text-muted-foreground text-[11.5px]">{invoice.customerCode}</Code>
      <address className="text-muted-foreground mt-1.5 not-italic leading-relaxed">
        {lines.filter(Boolean).map((line) => (
          <div key={line}>{line}</div>
        ))}
        {(city || region || postcode) && (
          <div>
            {[[city, region].filter(Boolean).join(" "), postcode].filter(Boolean).join("  ")}
          </div>
        )}
      </address>
    </div>
  );
}

function Lines({
  lines,
  credit,
  currency,
}: {
  readonly lines: ReadonlyArray<InvoiceLine>;
  readonly credit: boolean;
  readonly currency: PriceCurrency;
}) {
  const accounts = lines.some((line) => line.incomeAccount !== null);
  return (
    <section>
      <SectionTitle aside={`${lines.length} ${lines.length === 1 ? "line" : "lines"}`}>
        Lines
      </SectionTitle>
      <div className="overflow-x-auto rounded-lg border">
        <table className={cn("w-full text-sm whitespace-nowrap", condensedTable)}>
          <thead>
            <tr className="bg-muted/40 text-muted-foreground text-xs">
              <th className="h-8 px-3 text-left font-medium">Item</th>
              <th className="h-8 w-1/2 px-3 text-left font-medium">Description</th>
              <th className="h-8 px-3 text-right font-medium">Qty</th>
              <th className="h-8 px-3 text-right font-medium">Price</th>
              <th className="h-8 px-3 text-right font-medium">Tax</th>
              <th className="h-8 px-3 text-right font-medium">Amount</th>
              {accounts && (
                <th className="h-8 px-3 text-left font-medium" title="Not printed">
                  Account
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {lines.map((line) => (
              <tr key={line.id} className="border-t">
                <td className="px-3 py-2.5">
                  {line.partNo ? (
                    <ItemLink specNo={line.specNo} versionNo={line.versionNo} partId={line.partId}>
                      {line.partNo}
                    </ItemLink>
                  ) : (
                    <span className="text-muted-foreground">{line.isCharge ? "Charge" : "—"}</span>
                  )}
                </td>
                <td className="px-3 py-2.5">
                  <LineDescription line={line} />
                </td>
                <td className="px-3 py-2.5 text-right tabular">
                  {line.taxCredit ? "" : formatNumber(line.quantity)}
                </td>
                <td className="px-3 py-2.5 text-right tabular">
                  {!line.taxCredit && (
                    <>
                      <LinePrice
                        price={line.price}
                        unitCode={line.priceUnitCode}
                        charge={line.isCharge}
                        currency={currency}
                      />
                      <span className="text-muted-foreground ml-1 text-xs">
                        /{line.priceUnitCode}
                      </span>
                    </>
                  )}
                </td>
                <td className="text-muted-foreground px-3 py-2.5 text-right text-xs tabular">
                  {taxLabel(line.taxCode, line.taxRatePct)}
                </td>
                <td className="px-3 py-2.5 text-right font-medium">
                  <SignedMoney value={line.goodsValue} credit={credit} currency={currency} />
                </td>
                {accounts && (
                  <td className="px-3 py-2.5">
                    <OneLine fill className="min-w-24">
                      {[line.incomeAccount, line.incomeAccountName].filter(Boolean).join(" ")}
                    </OneLine>
                  </td>
                )}
              </tr>
            ))}
            {lines.length === 0 && (
              <tr>
                <td colSpan={6} className="text-muted-foreground h-16 text-center">
                  No lines.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** What a line is for, with what adjusted its price and the pallets it came off beside it. */
function LineDescription({ line }: { readonly line: InvoiceLine }) {
  const notes = [
    line.isCharge && line.partNo ? "Charge" : null,
    lineAdjustments(line),
    linePallets(line),
    line.deliveryRef ? `delivery ref ${line.deliveryRef}` : null,
    line.palletGroups.length > 0 ? `Pallets: ${palletBreakdown(line)}` : null,
  ].filter((note) => note !== null);
  const description = line.description || "—";
  return (
    <div
      className="min-w-32 truncate [contain:inline-size]"
      title={[description, ...notes].join(" · ")}
    >
      <span className="font-medium">{description}</span>
      {notes.length > 0 && (
        <span className="text-muted-foreground ml-2 text-xs">{notes.join(" · ")}</span>
      )}
    </div>
  );
}

const taxLabel = (code: string | null, rate: number) =>
  (code === null || code === "—") && rate === 0
    ? "No tax"
    : `${code ?? ""} ${formatRate(rate)}%`.trim();

function Totals({ invoice }: { readonly invoice: InvoiceDetail }) {
  const credit = invoice.type === "credit_note";
  // Staff without prices.view get no amounts: the tax lines would only be dashes. Each tax
  // reads as the printed invoice does: GST and PST apart, with what it was charged on.
  const taxes = invoice.taxTotal === null ? [] : invoice.taxes;
  return (
    <section>
      <SectionTitle>Summary</SectionTitle>
      <dl className="space-y-2 text-sm">
        <Row label="Goods">
          <SignedMoney value={invoice.goodsTotal} credit={credit} currency={invoice} />
        </Row>
        {taxes.map((t) => (
          <Row
            key={`${t.taxCode}-${t.name}-${t.ratePct}`}
            label={
              <span>
                {invoiceTaxLabel(t)}
                {t.taxCode && (
                  <span className="text-muted-foreground/70 ml-1.5 text-xs">{t.taxCode}</span>
                )}
                {taxedGoods(t) !== null && (
                  <span className="text-muted-foreground/70 ml-1.5 text-xs">
                    on {formatMoneyIn(t.goodsValue, invoice)}
                  </span>
                )}
              </span>
            }
          >
            <SignedMoney value={t.taxValue} credit={credit} currency={invoice} />
          </Row>
        ))}
        {taxes.length > 1 && (
          <Row label="Total tax">
            <SignedMoney value={invoice.taxTotal} credit={credit} currency={invoice} />
          </Row>
        )}
        <div className="border-t pt-2">
          <Row label={<span className="text-foreground font-medium">Total</span>}>
            <SignedMoney
              value={invoice.total}
              credit={credit}
              currency={invoice}
              className="text-foreground font-semibold"
            />
          </Row>
        </div>
      </dl>
    </section>
  );
}

function Row({ label, children }: { readonly label: ReactNode; readonly children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="tabular">{children}</dd>
    </div>
  );
}

function Timeline({ invoice }: { readonly invoice: InvoiceDetail }) {
  const voided = invoice.status === "void";
  const steps: Array<{
    key: string;
    label: string;
    icon: typeof FilePlus2Icon;
    at: Date | null;
    detail?: string | undefined;
    state: "done" | "current" | "todo";
  }> = [
    { key: "raised", label: "Raised", icon: FilePlus2Icon, at: invoice.createdAt, state: "done" },
    ...(voided && invoice.issuedAt
      ? [
          {
            key: "issued",
            label: "Issued",
            icon: SendIcon,
            at: invoice.issuedAt,
            state: "done" as const,
          },
        ]
      : []),
    voided
      ? { key: "void", label: "Voided", icon: CircleSlashIcon, at: null, state: "done" }
      : {
          key: "issued",
          label: "Issued",
          icon: SendIcon,
          at: invoice.issuedAt,
          state: invoice.issuedAt ? "done" : "current",
        },
    ...invoice.sends.slice(0, 1).map((send) => ({
      key: "sent",
      label: invoice.sends.length > 1 ? `Sent (${invoice.sends.length} times)` : "Sent",
      icon: MailCheckIcon,
      at: send.sentAt,
      detail: [sendText(send), send.sentBy].filter(Boolean).join(" · "),
      state: "done" as const,
    })),
    ...(voided
      ? []
      : [
          {
            key: "posted",
            label: "Posted to QuickBooks",
            icon: BookCheckIcon,
            at: invoice.postedAt,
            detail: invoice.postingRef ? `Ref ${invoice.postingRef}` : undefined,
            state: invoice.postedAt
              ? ("done" as const)
              : invoice.issuedAt
                ? ("current" as const)
                : ("todo" as const),
          },
        ]),
  ];
  return (
    <section>
      <SectionTitle>Accounting</SectionTitle>
      <ol className="relative">
        {steps.map((step, i) => {
          const Icon = step.icon;
          return (
            <li key={step.key} className="relative flex gap-3 pb-4 last:pb-0">
              {i < steps.length - 1 && (
                <span
                  className={cn(
                    "absolute top-6 bottom-0 left-[11px] w-px",
                    step.state === "done" ? "bg-border" : "bg-border/50 border-dashed",
                  )}
                  aria-hidden
                />
              )}
              <span
                className={cn(
                  "relative z-10 flex size-6 shrink-0 items-center justify-center rounded-full ring-1",
                  step.state === "done" && "bg-foreground text-background ring-foreground",
                  step.state === "current" && "bg-warning-soft text-warning-ink ring-warning/40",
                  step.state === "todo" && "bg-card text-muted-foreground ring-border",
                )}
              >
                <Icon className="size-3.5" />
              </span>
              <div className="min-w-0 pt-0.5 text-sm">
                <div
                  className={cn("font-medium", step.state === "todo" && "text-muted-foreground")}
                >
                  {step.label}
                </div>
                <div className="text-muted-foreground text-xs">
                  {step.at
                    ? dateTime(step.at)
                    : step.state === "current"
                      ? "Waiting on accounting"
                      : step.key === "void"
                        ? "Cancelled"
                        : "Not yet"}
                  {step.detail && ` · ${step.detail}`}
                </div>
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function CreditNotes({
  creditNotes,
  onOpenInvoice,
}: {
  readonly creditNotes: ReadonlyArray<InvoiceSummary>;
  readonly onOpenInvoice: (invoiceNo: number) => void;
}) {
  return (
    <section>
      <SectionTitle>Credit notes against this invoice</SectionTitle>
      <div className="divide-y rounded-lg border">
        {creditNotes.map((c) => (
          <button
            key={c.invoiceNo}
            type="button"
            onClick={() => onOpenInvoice(c.invoiceNo)}
            className="hover:bg-muted/50 flex w-full items-center gap-3 px-3 py-2.5 text-left text-sm transition-colors"
          >
            <Code>{c.invoiceNo}</Code>
            <span className="text-muted-foreground">{formatDate(c.invoiceDate)}</span>
            <span className="ml-auto">
              <SignedMoney value={c.total} credit currency={c} />
            </span>
            <InvoiceStatusBadge status={c.status} />
          </button>
        ))}
      </div>
    </section>
  );
}

function SheetSkeleton({ invoiceNo }: { readonly invoiceNo: number }) {
  return (
    <div className="space-y-6 p-6">
      <SheetTitle className="sr-only">Invoice {invoiceNo}</SheetTitle>
      <div className="flex gap-2">
        <Skeleton className="h-[22px] w-20" />
        <Skeleton className="h-[22px] w-24" />
      </div>
      <Skeleton className="h-6 w-48" />
      <Skeleton className="h-9 w-40" />
      <div className="grid grid-cols-2 gap-6">
        <Skeleton className="h-24" />
        <Skeleton className="h-24" />
      </div>
      <Skeleton className="h-40" />
    </div>
  );
}
