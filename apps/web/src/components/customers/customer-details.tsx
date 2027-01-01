import { type Customer, telHref } from "@rl-one/domain";
import type { ReactNode } from "react";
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

/**
 * The customer record's Details tab: everything set on the account's Edit sheet, where it
 * stands with sales, its opening checks and its status links, in as many columns as fit.
 */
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

/** A delivery code with its description from Setup > Codes: "ZZA · ZZ north run". */
function DeliveryCodeLabel({ code }: { readonly code: string }) {
  const options = useDeliveryCodeOptions(code);
  return <>{options.find((o) => o.value === code)?.label ?? code}</>;
}

function Facts({ children }: { readonly children: ReactNode }) {
  return <dl className="divide-border/70 -my-1 divide-y">{children}</dl>;
}

function Fact({
  label,
  children,
  mono,
}: {
  readonly label: string;
  readonly children: ReactNode;
  readonly mono?: boolean;
}) {
  const empty = children === "" || children === null || children === undefined;
  return (
    <div className="grid grid-cols-[7.5rem_minmax(0,1fr)] items-baseline gap-3 py-2 text-[13px] compact:py-1">
      <dt className="text-muted-foreground">{label}</dt>
      <dd
        className={cn(
          "min-w-0 break-words",
          empty ? "text-muted-foreground/60" : "text-foreground",
          mono && "font-mono text-xs",
        )}
      >
        {empty ? "—" : children}
      </dd>
    </div>
  );
}

function AccountPanel({ customer: c }: { readonly customer: Customer }) {
  const segment = [
    c.areaCode,
    c.classificationCode,
    c.sectorCode,
    c.marketCode,
    c.enquirySourceCode,
  ].filter(Boolean);
  return (
    <Panel title="Account">
      <Facts>
        <Fact label="Phone">
          {c.phone ? (
            <a href={telHref(c.phone)} className="tabular hover:underline">
              {c.phone}
            </a>
          ) : null}
        </Fact>
        <Fact label="Email">
          {c.email ? (
            <a href={`mailto:${c.email}`} className="hover:underline">
              {c.email}
            </a>
          ) : null}
        </Fact>
        {c.fax && <Fact label="Fax">{c.fax}</Fact>}
        <Fact label="Rep">{c.repCode ? <RepLabel code={c.repCode} /> : null}</Fact>
        <Fact label="Home or export">{c.homeOrExport === "export" ? "Export" : "Home"}</Fact>
        <Fact label="Item letters" mono>
          {c.itemPrefix}
        </Fact>
        {c.altCode && (
          <Fact label="Alt. code" mono>
            {c.altCode}
          </Fact>
        )}
        {segment.length > 0 && <Fact label="Segment">{segment.join(" · ")}</Fact>}
      </Facts>
    </Panel>
  );
}

function DeliveryPanel({ customer: c }: { readonly customer: Customer }) {
  return (
    <Panel title="Delivery">
      <Facts>
        <Fact label="Terms">{deliveryTermsText(c)}</Fact>
        {c.callAhead && (
          <Fact label="Call ahead">{c.callAheadNote || "Phone before arriving"}</Fact>
        )}
        <Fact label="Proof of delivery">
          {c.emailProofOfDelivery ? "Emailed when our driver delivers" : "Not emailed"}
        </Fact>
        {c.signedBolRequired && <Fact label="Signed BOL">Required before invoicing</Fact>}
        {(c.notifyBeforeShipping || c.invoiceBeforeShipping) && (
          <Fact label="Before shipping">
            {[
              c.notifyBeforeShipping && "Tell the customer",
              c.invoiceBeforeShipping && "Send the invoice",
            ]
              .filter(Boolean)
              .join(", ")}
          </Fact>
        )}
        {c.driverNote && (
          <Fact label="Driver only">
            <span className="whitespace-pre-line">{c.driverNote}</span>
          </Fact>
        )}
        {c.carrierName && <Fact label="Usual carrier">{c.carrierName}</Fact>}
        {c.freightBillTo && (
          <Fact label="Bill freight to">
            <span className="whitespace-pre-line">{c.freightBillTo}</span>
          </Fact>
        )}
        {c.freightClass && <Fact label="Freight class">{c.freightClass}</Fact>}
        <Fact label="Delivery charge">{c.applyDeliveryCharge ? "Applies" : "No"}</Fact>
        {c.deliveryCode && (
          <Fact label="Delivery code">
            <DeliveryCodeLabel code={c.deliveryCode} />
          </Fact>
        )}
        {c.zoneCode && (
          <Fact label="Zone" mono>
            {c.zoneCode}
          </Fact>
        )}
        {c.deliveryRestrictions.length > 0 && (
          <Fact label="Restrictions">
            {c.deliveryRestrictions.map((r) => restrictionLabels[r]).join(", ")}
          </Fact>
        )}
      </Facts>
    </Panel>
  );
}

function BillingPanel({ customer: c }: { readonly customer: Customer }) {
  const taxed = useShipToTax(c.code, null);
  const taxCodes = useTaxCodeOptions(c.taxCode);
  return (
    <Panel title="Billing">
      <Facts>
        <Fact label="Payment terms">
          {c.paymentTerms.trim() === "" ? (
            <span className="text-warning-ink">
              None set: invoices print no terms and no due date
            </span>
          ) : (
            c.paymentTerms
          )}
        </Fact>
        <Fact label="Credit limit">
          {c.creditLimit > 0 ? (
            <span className="tabular">
              {formatMoney(c.creditLimit)}{" "}
              <span className="text-muted-foreground text-xs">{c.currencyCode}</span>
            </span>
          ) : null}
        </Fact>
        {c.creditStatus === "pro_forma" && (
          <Fact label="Pays before shipping">
            {c.prepayOrders === null
              ? "Every order"
              : c.prepayOrders === 1
                ? "First order"
                : `First ${c.prepayOrders} orders`}
          </Fact>
        )}
        <Fact label="Cash account">{c.cashAccount ? "Yes" : "No"}</Fact>
        <Fact label="Tax code" mono>
          {c.taxCode ?? (
            <span className="text-warning-ink font-sans">Not set: invoices can't be issued</span>
          )}
          {taxed?.tax.problem === "no_pst" && c.taxNumber.trim() === "" && (
            <span className="text-muted-foreground block font-sans">
              {taxProblemText(
                {
                  problem: "no_pst",
                  taxCode: c.taxCode,
                  placeTaxCode: taxed.tax.placeTaxCode,
                  place: c,
                },
                taxCodes.options,
              )}
            </span>
          )}
        </Fact>
        <Fact label="Tax number" mono>
          {c.taxNumber}
        </Fact>
        <Fact label="Currency" mono>
          {c.currencyCode}
        </Fact>
        <Fact label="PO number">{c.poRequired ? "Required on every order" : "Optional"}</Fact>
        <Fact label="Invoices by email">{c.emailInvoices ? "Yes" : "No"}</Fact>
      </Facts>
    </Panel>
  );
}

/** Where the account stands with sales: dates worked out from the contact log, specs and orders. */
function SalesPanel({ customer: c }: { readonly customer: Customer }) {
  const sales = c.sales;
  return (
    <Panel title="Sales">
      <Facts>
        {c.pipelineStage && <Fact label="Stage">{pipelineStageMeta[c.pipelineStage].label}</Fact>}
        <Fact label="Last contact">
          {sales.noFurtherContact ? (
            <span className="text-muted-foreground">
              No further contact
              {sales.lapsedReasonCode && ` · ${sales.lapsedReasonCode}`}
            </span>
          ) : sales.lastContactOn ? (
            formatDate(sales.lastContactOn)
          ) : null}
        </Fact>
        <Fact label="Last quote">{sales.lastQuoteOn ? formatDate(sales.lastQuoteOn) : null}</Fact>
        <Fact label="Last order">{sales.lastOrderOn ? formatDate(sales.lastOrderOn) : null}</Fact>
        <Fact label="Potential / yr">
          {sales.potentialValue > 0 ? formatMoney(sales.potentialValue) : null}
        </Fact>
        {sales.lapsedReasonCode && !sales.noFurtherContact && (
          <Fact label="Lapsed" mono>
            {sales.lapsedReasonCode}
          </Fact>
        )}
      </Facts>
    </Panel>
  );
}
