import {
  type InvoiceAmendment,
  type InvoiceDetail,
  type InvoiceLine,
  type InvoiceSend,
  type InvoiceSummary,
  type PriceCurrency,
  unitChoice,
  unitPer,
} from "@rl-one/domain";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { PrinterIcon } from "lucide-react";
import { LinePrice } from "@/components/app/line-price";
import { RecordNotFound } from "@/components/app/page";
import { RecordTabs } from "@/components/app/record-tabs";
import { type Column, DataTable } from "@/components/data-table";
import { CustomerReturnList } from "@/components/despatch/customer-returns";
import { DetailList } from "@/components/detail-list";
import { SetupGaps } from "@/components/finance/setup-gaps";
import { ChangedSinceExportNote } from "@/components/invoices/changed-since-export";
import { DepositsNotIssued } from "@/components/invoices/deposit-not-issued";
import { EmailInvoiceButton, InvoiceEmails } from "@/components/invoices/email-invoice";
import { IncomeAccount } from "@/components/invoices/income-account";
import { InvoiceActions, WhoCorrectsInvoice } from "@/components/invoices/invoice-actions";
import { HandOffButton } from "@/components/invoices/invoice-batch";
import { InvoiceChecks } from "@/components/invoices/invoice-checks";
import { InvoiceDeliveryWarning } from "@/components/invoices/invoice-delivery-warning";
import {
  goodsBackLabel,
  invoiceTaxLabel,
  lineAdjustments,
  linePallets,
  shipmentFacts,
  taxedGoods,
} from "@/components/invoices/invoice-meta";
import { InvoiceTaxReasons } from "@/components/invoices/invoice-tax-reasons";
import { InvoiceTaxWarning } from "@/components/invoices/invoice-tax-warning";
import { InvoiceTermsNote } from "@/components/invoices/invoice-terms-note";
import { printedTaxes } from "@/components/invoices/invoice-wording";
import { sendText } from "@/components/invoices/mark-sent";
import { NotDeliveredNote } from "@/components/invoices/not-delivered-note";
import { SignedBolNote } from "@/components/invoices/signed-bol";
import { CustomerLink, DespatchLink, InvoiceLink, ItemLink, OrderLink } from "@/components/links";
import { fillColumn, OneLine } from "@/components/one-line";
import { Page, Section } from "@/components/page";
import { DetailPageSkeleton, QueryView } from "@/components/query-view";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { date, dateTime, formatMoneyIn, formatRate, label, money, qty, text } from "@/lib/format";
import { recordNo } from "@/lib/record-no";
import { recordTab, searchParams } from "@/lib/search-params";
import { queryIf } from "@/rpc/allowed";
import { customerReturnsAtom } from "@/rpc/customer-returns";
import { invoiceAmendmentsAtom, periodLabel } from "@/rpc/finance";
import { invoiceAtom } from "@/rpc/invoices";

export const Route = createFileRoute("/_staff/invoices/$invoiceNo")({
  validateSearch: searchParams(recordTab),
  component: InvoicePage,
});

/** An amount of the invoice; in Canadian dollars too when it is in another currency. */
const inBoth = (value: number | null, currency: PriceCurrency) =>
  formatMoneyIn(value, currency, money);

const lineColumns = (inv: PriceCurrency): ReadonlyArray<Column<InvoiceLine>> => [
  { header: "Line", cell: (l) => l.lineNo, numeric: true },
  {
    header: "Part",
    cell: (l) =>
      l.partNo ? (
        <ItemLink specNo={l.specNo} versionNo={l.versionNo} partId={l.partId}>
          {l.partNo}
        </ItemLink>
      ) : (
        "—"
      ),
  },
  {
    header: "Description",
    cell: (l) => {
      const notes = [
        l.isCharge && "charge",
        lineAdjustments(l),
        linePallets(l),
        l.deliveryRef && `delivery ref ${l.deliveryRef}`,
      ]
        .filter(Boolean)
        .map((note) => ` (${note})`)
        .join("");
      return (
        <OneLine fill className="min-w-48" text={`${text(l.description)}${notes}`}>
          {text(l.description)}
          <span className="text-muted-foreground text-xs">{notes}</span>
        </OneLine>
      );
    },
    className: fillColumn,
  },
  { header: "Customer PO", cell: (l) => text(l.customerPo) },
  {
    header: "Order",
    cell: (l) => (l.orderNo !== null ? <OrderLink orderNo={l.orderNo} /> : "—"),
  },
  { header: "Quantity", cell: (l) => (l.taxCredit ? "" : qty(l.quantity)), numeric: true },
  {
    header: "Price",
    cell: (l) =>
      l.taxCredit ? (
        ""
      ) : (
        <>
          <LinePrice
            price={l.price}
            unitCode={l.priceUnitCode}
            charge={l.isCharge}
            currency={inv}
          />{" "}
          {unitPer(l.priceUnitCode)}
        </>
      ),
    numeric: true,
  },
  { header: "Goods", cell: (l) => inBoth(l.goodsValue, inv), numeric: true },
  {
    header: "Tax code",
    cell: (l) => (l.taxCode ? `${l.taxCode} (${formatRate(l.taxRatePct)}%)` : "—"),
  },
  { header: "Tax", cell: (l) => inBoth(l.taxValue, inv), numeric: true },
  {
    header: "Income account",
    cell: (l) => <IncomeAccount code={l.incomeAccount} name={l.incomeAccountName} />,
  },
];

const creditColumns: ReadonlyArray<Column<InvoiceSummary>> = [
  { header: "Credit note", cell: (c) => <InvoiceLink invoiceNo={c.invoiceNo} /> },
  { header: "Date", cell: (c) => date(c.invoiceDate) },
  { header: "Goods", cell: (c) => inBoth(c.goodsTotal, c), numeric: true },
  { header: "Tax", cell: (c) => inBoth(c.taxTotal, c), numeric: true },
  { header: "Total", cell: (c) => inBoth(c.total, c), numeric: true },
  { header: "Status", cell: (c) => <StatusBadge kind="invoice" status={c.status} /> },
];

const sendColumns: ReadonlyArray<Column<InvoiceSend>> = [
  { header: "When", cell: (s) => dateTime(s.sentAt) },
  { header: "Who", cell: (s) => text(s.sentBy) },
  { header: "How", cell: sendText },
];

const Numbers = ({ of }: { readonly of: ReadonlyArray<number> }) => (
  <span className="flex flex-wrap gap-x-2">
    {of.map((no) => (
      <InvoiceLink key={no} invoiceNo={no} />
    ))}
  </span>
);

/** A deposit: the order whose invoices take it off, those that did, and what is left. */
const depositFacts = (inv: InvoiceDetail) =>
  inv.deposit === null || inv.depositOrderNo === null
    ? []
    : ([
        ["Deposit for", <OrderLink key="do" orderNo={inv.depositOrderNo} />],
        [
          "Deposit taken off on",
          inv.deposit.usedOn.length === 0 ? "—" : <Numbers key="du" of={inv.deposit.usedOn} />,
        ],
        ["Deposit left", inBoth(inv.deposit.left, inv)],
      ] as const);

const amendmentFields: Record<InvoiceAmendment["field"], string> = {
  customerPo: "Customer PO",
  narrative: "Notes",
  invoiceDate: "Invoice date",
  quantity: "Quantity",
  price: "Price",
  priceUnit: "Per",
  taxCode: "Tax code",
  costPrice: "Cost",
  incomeAccount: "Income account",
  billTo: "Bill to",
  shipTo: "Delivery address",
  paymentTerms: "Payment terms",
  customerTaxNumber: "Customer's tax number",
  status: "Status",
};

/** A value as it reads: a unit is kept by its code. */
const amended = (a: InvoiceAmendment, value: string) =>
  a.field === "priceUnit" && value !== "" ? unitChoice(value) : value;

const amendmentColumns: ReadonlyArray<Column<InvoiceAmendment>> = [
  { header: "When", cell: (a) => dateTime(a.amendedAt) },
  { header: "Who", cell: (a) => text(a.amendedBy) },
  {
    header: "What",
    cell: (a) => `${amendmentFields[a.field]}${a.lineNo === null ? "" : `, line ${a.lineNo}`}`,
  },
  { header: "Was", cell: (a) => text(amended(a, a.oldValue)) },
  { header: "Now", cell: (a) => text(amended(a, a.newValue)) },
  { header: "Reason", cell: (a) => <OneLine fill>{a.reason}</OneLine>, className: fillColumn },
];

/** PCKs025: what was amended on an issued invoice, by whom and why. Hidden when nothing was. */
function AmendmentHistory({ invoiceNo }: { readonly invoiceNo: number }) {
  return (
    <QueryView atom={invoiceAmendmentsAtom(invoiceNo)} loading={null}>
      {(rows) =>
        rows.length === 0 ? null : (
          <Section title="Amendments">
            <DataTable rows={rows} columns={amendmentColumns} rowKey={(a) => a.id} />
          </Section>
        )
      }
    </QueryView>
  );
}

/**
 * The customer returns a credit note credits, or that came back against an invoice's BOL.
 * Hidden when there are none, or for staff who may not see returns.
 */
function InvoiceReturns({
  filter,
  title,
}: {
  readonly filter: { creditNoteNo: number } | { despatchNo: number };
  readonly title: string;
}) {
  const { can, canCall } = useAccess();
  return (
    <QueryView
      atom={queryIf(canCall("listCustomerReturns"), () => customerReturnsAtom(filter))}
      loading={null}
    >
      {(rows) =>
        rows === null || rows.length === 0 ? null : (
          <Section title={title}>
            <CustomerReturnList
              returns={rows}
              showDespatch
              showCosts={can("costs.view")}
              empty="None."
            />
          </Section>
        )
      }
    </QueryView>
  );
}

/** The money columns, left out for staff without `prices.view` (the server sends none). */
const MONEY = new Set(["Price", "Goods", "Tax", "Total"]);
const withoutMoney = <T,>(columns: ReadonlyArray<Column<T>>) =>
  columns.filter((c) => typeof c.header !== "string" || !MONEY.has(c.header));

/** For a number that is nobody's: what it is and where to look. */
const missing = (no: string | number) => ({
  kind: "Invoice",
  id: String(no),
  back: { to: "/invoices", label: "All invoices" } as const,
});

function InvoicePage() {
  const { invoiceNo } = Route.useParams();
  const no = recordNo(invoiceNo);
  if (!Number.isInteger(no) || no <= 0) {
    return <RecordNotFound {...missing(invoiceNo)} />;
  }
  return <InvoiceDetailView invoiceNo={no} />;
}

function InvoiceDetailView({ invoiceNo }: { invoiceNo: number }) {
  const atom = invoiceAtom(invoiceNo);
  const navigate = useNavigate();
  const { can } = useAccess();
  const prices = can("prices.view");
  return (
    <QueryView
      atom={atom}
      notFound={missing(invoiceNo)}
      loading={
        <DetailPageSkeleton
          title={
            <span className="flex flex-wrap items-center gap-2">
              Invoice <span className="font-mono">{invoiceNo}</span>
            </span>
          }
          fields={9}
        />
      }
    >
      {(inv) => (
        <Page
          title={
            <span className="flex flex-wrap items-center gap-2">
              {label(inv.type)} <span className="font-mono">{inv.invoiceNo}</span>
              <StatusBadge kind="invoice" status={inv.status} />
            </span>
          }
          description={inv.customerName}
          actions={
            <div className="flex flex-wrap gap-2">
              <HandOffButton invoice={inv} />
              <InvoiceActions
                invoice={inv}
                onCredited={(no) =>
                  navigate({ to: "/invoices/$invoiceNo", params: { invoiceNo: String(no) } })
                }
              />
              <EmailInvoiceButton invoice={inv} />
              {prices && (
                <Button variant={inv.status === "pending" ? "outline" : "default"} asChild>
                  <Link
                    to="/invoices/$invoiceNo/print"
                    params={{ invoiceNo: String(inv.invoiceNo) }}
                  >
                    <PrinterIcon />
                    Print {label(inv.type).toLowerCase()}
                  </Link>
                </Button>
              )}
            </div>
          }
        >
          <ChangedSinceExportNote invoice={inv} />
          <SetupGaps
            show={[
              ...(inv.taxes.some((t) => t.ratePct > 0) ? (["gst"] as const) : []),
              ...(inv.type === "credit_note" ? [] : (["postcode", "howToPay"] as const)),
            ]}
            gstPrinted={inv.taxes.some((t) => t.registrationNo !== "")}
          />
          <InvoiceChecks invoice={inv} />
          <SignedBolNote invoice={inv} />
          <InvoiceTaxWarning invoice={inv} />
          <InvoiceTermsNote invoice={inv} />
          <DepositsNotIssued rows={[inv]} />
          <WhoCorrectsInvoice invoice={inv} />
          <InvoiceDeliveryWarning invoice={inv} />
          <NotDeliveredNote rows={[inv]} supplierOnly />
          <RecordTabs
            kind="invoice"
            recordKey={inv.invoiceNo}
            tabs={[
              {
                value: "details",
                label: "Details",
                content: (
                  <>
                    {prices && (
                      <Section title="Totals">
                        <DetailList
                          items={[
                            ["Goods", inBoth(inv.goodsTotal, inv)],
                            // Each tax on its own line (GST and PST apart), as the invoice prints it.
                            ...printedTaxes(inv.taxes).map(
                              (t) =>
                                [
                                  `${invoiceTaxLabel(t)}${t.taxCodes.length > 0 ? ` (${t.taxCodes.join(", ")})` : ""}`,
                                  `${inBoth(t.taxValue, inv)}${taxedGoods(t) === null ? "" : ` on ${inBoth(t.goodsValue, inv)}`}`,
                                ] as const,
                            ),
                            ...(printedTaxes(inv.taxes).length === 1
                              ? []
                              : [["Total tax", inBoth(inv.taxTotal, inv)] as const]),
                            [
                              "Total",
                              inv.currencyCode === "CAD"
                                ? `${money(inv.total)} CAD`
                                : inBoth(inv.total, inv),
                            ],
                          ]}
                        />
                        <InvoiceTaxReasons invoice={inv} />
                      </Section>
                    )}
                    <Section title="Details">
                      <DetailList
                        items={[
                          [
                            "Customer",
                            <span key="c">
                              <CustomerLink code={inv.customerCode} /> {inv.customerName}
                            </span>,
                          ],
                          ["Date", date(inv.invoiceDate)],
                          [
                            "BOL",
                            inv.despatchNo ? (
                              <DespatchLink key="d" despatchNo={inv.despatchNo} />
                            ) : (
                              "—"
                            ),
                          ],
                          ["Customer PO", text(inv.customerPo)],
                          [
                            "Sales order",
                            inv.salesOrderNo ? (
                              <OrderLink key="o" orderNo={inv.salesOrderNo} />
                            ) : inv.lines.some((l) => l.orderNo !== null) ? (
                              "Several: see the lines"
                            ) : (
                              "—"
                            ),
                          ],
                          ["Rep", text(inv.rep?.name)],
                          ["Terms", text(inv.paymentTerms)],
                          ...(inv.dueOn !== null ? ([["Due", date(inv.dueOn)]] as const) : []),
                          [
                            "Credits invoice",
                            inv.creditedInvoiceNo ? (
                              <InvoiceLink key="ci" invoiceNo={inv.creditedInvoiceNo} />
                            ) : inv.onAccount ? (
                              `On account, not checked against an invoice${inv.oldInvoiceNo ? `: old invoice ${inv.oldInvoiceNo}` : ""}`
                            ) : (
                              "—"
                            ),
                          ],
                          ...(inv.replacementInvoiceNo !== null
                            ? ([
                                [
                                  "Replaced by",
                                  <InvoiceLink key="ri" invoiceNo={inv.replacementInvoiceNo} />,
                                ],
                              ] as const)
                            : []),
                          ...(inv.replacesCreditNos.length > 0
                            ? ([
                                [
                                  "Raised after credit",
                                  <Numbers key="rc" of={inv.replacesCreditNos} />,
                                ],
                              ] as const)
                            : []),
                          ...depositFacts(inv),
                          ["Issued", dateTime(inv.issuedAt)],
                          [
                            "Sent",
                            inv.lastSent === null
                              ? "—"
                              : `${dateTime(inv.lastSent.sentAt)}, ${sendText(inv.lastSent)}`,
                          ],
                          ["Posted", dateTime(inv.postedAt)],
                          [
                            "Accounting period",
                            inv.periodYearNo !== null && inv.periodNo !== null
                              ? periodLabel(inv.periodYearNo, inv.periodNo)
                              : inv.issuedAt === null
                                ? "—"
                                : "None yet",
                          ],
                          ["Posting reference", text(inv.postingRef)],
                          ["Narrative", text(inv.narrative)],
                          ...shipmentFacts(inv),
                          ...(inv.goodsBack !== null
                            ? ([["Goods back", goodsBackLabel[inv.goodsBack]]] as const)
                            : []),
                          ...(inv.type === "manual_invoice"
                            ? ([
                                [
                                  "Invoice only",
                                  inv.invoiceOnly ? "Yes" : "No: stock issued from pallets",
                                ],
                              ] as const)
                            : []),
                          ["Created", dateTime(inv.createdAt)],
                        ]}
                      />
                    </Section>
                    <Section title="Lines">
                      <DataTable
                        rows={inv.lines}
                        columns={prices ? lineColumns(inv) : withoutMoney(lineColumns(inv))}
                        rowKey={(l) => l.id}
                        empty="No lines."
                      />
                    </Section>
                    <InvoiceEmails invoiceNo={inv.invoiceNo} />
                    {inv.sends.length > 1 && (
                      <Section title="Sent to the customer">
                        <DataTable
                          rows={inv.sends}
                          columns={sendColumns}
                          rowKey={(s) => s.sentAt.toISOString()}
                        />
                      </Section>
                    )}
                    <AmendmentHistory invoiceNo={inv.invoiceNo} />
                    {inv.type === "credit_note" ? (
                      <InvoiceReturns
                        filter={{ creditNoteNo: inv.invoiceNo }}
                        title="Returns it credits"
                      />
                    ) : (
                      inv.despatchNo !== null && (
                        <InvoiceReturns
                          filter={{ despatchNo: inv.despatchNo }}
                          title="Goods returned against its BOL"
                        />
                      )
                    )}
                    {inv.creditNotes.length > 0 && (
                      <Section title="Credit notes against this invoice">
                        <DataTable
                          rows={inv.creditNotes}
                          columns={prices ? creditColumns : withoutMoney(creditColumns)}
                          rowKey={(c) => c.invoiceNo}
                        />
                      </Section>
                    )}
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
