import { type Customer, telHref } from "@rl-one/domain";
import { Fragment, type ReactNode } from "react";
import { Panel } from "@/components/app/page";
import { useDeliveryCodeOptions, useTaxCodeOptions } from "@/components/customers/code-choices";
import { pipelineStageMeta } from "@/components/customers/customer-meta";
import { restrictionLabels } from "@/components/customers/delivery-address-dialog";
import { OnboardingPanel, showOnboarding } from "@/components/customers/onboarding";
import { RepLabel } from "@/components/customers/rep-label";
import { taxProblemText, useShipToTax } from "@/components/customers/tax-warning";
import { deliveryTermsText } from "@/components/delivery/delivery-terms";
import { StatusLinksPanel } from "@/components/status-links/status-links-panel";
import { formatDate, formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";

export function CustomerDetails({ customer }: { readonly customer: Customer }) {
  return (
    <div className="@container">
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-6 @2xl:grid-cols-2 @5xl:grid-cols-3">
        <AccountPanel customer={customer} />
        <DeliveryPanel customer={customer} />
        <BillingPanel customer={customer} />
        <SalesPanel customer={customer} />
        {showOnboarding(customer) && <OnboardingPanel customer={customer} />}
        <StatusLinksPanel scope={{ customerCode: customer.code }} />
      </div>
    </div>
  );
}

function DeliveryCodeLabel({ code }: { readonly code: string }) {
  const options = useDeliveryCodeOptions(code);
  return <>{options.find((o) => o.value === code)?.label ?? code}</>;
}

type FactRow = readonly [label: string, value: ReactNode, mono?: "mono"] | false | null | "";

function Facts({ title, rows }: { readonly title: string; readonly rows: ReadonlyArray<FactRow> }) {
  return (
    <Panel title={title}>
      <dl className="divide-border/70 -my-1 divide-y">
        {rows.map((row) => {
          if (!row) return null;
          const [label, value, mono] = row;
          const empty = value === "" || value === null || value === undefined;
          return (
            <div
              key={label}
              className="grid grid-cols-[7.5rem_minmax(0,1fr)] items-baseline gap-3 py-2 text-[13px] compact:py-1"
            >
              <dt className="text-muted-foreground">{label}</dt>
              <dd
                className={cn(
                  "min-w-0 break-words",
                  empty ? "text-muted-foreground/60" : "text-foreground",
                  mono && "font-mono text-xs",
                )}
              >
                {empty ? "—" : value}
              </dd>
            </div>
          );
        })}
      </dl>
    </Panel>
  );
}

const inLines = (text: string) => <span className="whitespace-pre-line">{text}</span>;

function AccountPanel({ customer: c }: { readonly customer: Customer }) {
  const segment = [
    c.areaCode,
    c.classificationCode,
    c.sectorCode,
    c.marketCode,
    c.enquirySourceCode,
  ].filter(Boolean);
  return (
    <Facts
      title="Account"
      rows={[
        [
          "Phone",
          c.phone && (
            <a href={telHref(c.phone)} className="tabular hover:underline">
              {c.phone}
            </a>
          ),
        ],
        [
          "Email",
          c.email && (
            <a href={`mailto:${c.email}`} className="hover:underline">
              {c.email}
            </a>
          ),
        ],
        c.fax && ["Fax", c.fax],
        ["Rep", c.repCode && <RepLabel code={c.repCode} />],
        ["Home or export", c.homeOrExport === "export" ? "Export" : "Home"],
        ["Item letters", c.itemPrefix, "mono"],
        c.altCode && ["Alt. code", c.altCode, "mono"],
        segment.length > 0 && ["Segment", segment.join(" · ")],
      ]}
    />
  );
}

function DeliveryPanel({ customer: c }: { readonly customer: Customer }) {
  const beforeShipping = [
    c.notifyBeforeShipping && "Tell the customer",
    c.invoiceBeforeShipping && "Send the invoice",
  ].filter(Boolean);
  return (
    <Facts
      title="Delivery"
      rows={[
        ["Terms", deliveryTermsText(c)],
        c.callAhead && ["Call ahead", c.callAheadNote || "Phone before arriving"],
        [
          "Proof of delivery",
          c.emailProofOfDelivery ? "Emailed when our driver delivers" : "Not emailed",
        ],
        c.signedBolRequired && ["Signed BOL", "Required before invoicing"],
        beforeShipping.length > 0 && ["Before shipping", beforeShipping.join(", ")],
        c.driverNote && ["Driver only", inLines(c.driverNote)],
        c.carrierName && ["Usual carrier", c.carrierName],
        c.freightBillTo && ["Bill freight to", inLines(c.freightBillTo)],
        c.freightClass && ["Freight class", c.freightClass],
        ["Delivery charge", c.applyDeliveryCharge ? "Applies" : "No"],
        c.deliveryCode && ["Delivery code", <DeliveryCodeLabel key="code" code={c.deliveryCode} />],
        c.zoneCode && ["Zone", c.zoneCode, "mono"],
        c.deliveryRestrictions.length > 0 && [
          "Restrictions",
          c.deliveryRestrictions.map((r) => restrictionLabels[r]).join(", "),
        ],
      ]}
    />
  );
}

function BillingPanel({ customer: c }: { readonly customer: Customer }) {
  const taxed = useShipToTax(c.code, null);
  const taxCodes = useTaxCodeOptions(c.taxCode);
  return (
    <Facts
      title="Billing"
      rows={[
        [
          "Payment terms",
          c.paymentTerms.trim() === "" ? (
            <span className="text-warning-ink">
              None set: invoices print no terms and no due date
            </span>
          ) : (
            c.paymentTerms
          ),
        ],
        [
          "Credit limit",
          c.creditLimit > 0 ? (
            <span className="tabular">
              {formatMoney(c.creditLimit)}{" "}
              <span className="text-muted-foreground text-xs">{c.currencyCode}</span>
            </span>
          ) : null,
        ],
        c.creditStatus === "pro_forma" && [
          "Pays before shipping",
          c.prepayOrders === null
            ? "Every order"
            : c.prepayOrders === 1
              ? "First order"
              : `First ${c.prepayOrders} orders`,
        ],
        ["Cash account", c.cashAccount ? "Yes" : "No"],
        [
          "Tax code",
          <Fragment key="tax">
            {c.taxCode ?? (
              <span className="text-warning-ink font-sans">Not set: invoices can't be issued</span>
            )}
            {taxed?.tax.problem === "no_pst" && c.taxNumber.trim() === "" && (
              <span className="text-muted-foreground block font-sans">
                {taxProblemText(
                  { ...taxed.tax, problem: "no_pst", taxCode: c.taxCode, place: c },
                  taxCodes.options,
                )}
              </span>
            )}
          </Fragment>,
          "mono",
        ],
        ["Tax number", c.taxNumber, "mono"],
        ["Currency", c.currencyCode, "mono"],
        ["PO number", c.poRequired ? "Required on every order" : "Optional"],
        ["Invoices by email", c.emailInvoices ? "Yes" : "No"],
      ]}
    />
  );
}

function SalesPanel({ customer: c }: { readonly customer: Customer }) {
  const { lastContactOn, lastQuoteOn, lastOrderOn, potentialValue, ...sales } = c.sales;
  const lapsed = sales.lapsedReasonCode;
  return (
    <Facts
      title="Sales"
      rows={[
        c.pipelineStage && ["Stage", pipelineStageMeta[c.pipelineStage].label],
        [
          "Last contact",
          sales.noFurtherContact ? (
            <span className="text-muted-foreground">
              No further contact
              {lapsed && ` · ${lapsed}`}
            </span>
          ) : (
            lastContactOn && formatDate(lastContactOn)
          ),
        ],
        ["Last quote", lastQuoteOn && formatDate(lastQuoteOn)],
        ["Last order", lastOrderOn && formatDate(lastOrderOn)],
        ["Potential / yr", potentialValue > 0 ? formatMoney(potentialValue) : null],
        !sales.noFurtherContact && lapsed && ["Lapsed", lapsed, "mono"],
      ]}
    />
  );
}
