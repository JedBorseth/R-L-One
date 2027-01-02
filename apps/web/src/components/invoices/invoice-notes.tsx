import {
  type InvoiceDetail,
  type InvoiceSummary,
  invoiceDeliveryWarning,
  invoiceTaxWarning,
  type NotDeliveredYet,
  notDeliveredText,
  othersPayFreightText,
  provinceLabel,
  waitsOnSupplier,
} from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import { ClockIcon, HandCoinsIcon, TriangleAlertIcon } from "lucide-react";
import { type ComponentProps, Fragment, type ReactNode } from "react";
import { NeedsRole } from "@/components/app/needs-role";
import { ClearHoldButton, PriceHoldNotice } from "@/components/app/price-hold";
import { invoiceProblemText, invoiceTaxText, TaxNote } from "@/components/customers/tax-warning";
import { SetupGaps } from "@/components/finance/setup-gaps";
import {
  CustomerReturnLink,
  DespatchLink,
  OrderLink,
  PurchaseOrderLink,
  TripLink,
} from "@/components/links";
import { ReportWarning } from "@/components/report/valuation-notes";
import { useAccess } from "@/lib/access";
import { dateTime } from "@/lib/format";
import { fullStop } from "@/lib/sentence";
import { cn } from "@/lib/utils";
import { ChangedSinceExportNote } from "./changed-since-export";
import { useSetHold } from "./invoice-hold";
import { canCredit } from "./invoice-meta";

/**
 * What to look at on an invoice before it is issued or posted. Most only tell; a price hold and a
 * signed BOL stop it. Those that take `rows` are also on the Issue and Post dialogs, about a batch.
 */

interface Rows {
  readonly rows: ReadonlyArray<InvoiceSummary>;
}
interface One {
  readonly invoice: InvoiceSummary;
}

const WARNING = "bg-warning-soft text-warning-ink";

function Note({
  label,
  icon: Icon = TriangleAlertIcon,
  className = WARNING,
  children,
}: {
  readonly label?: string;
  readonly icon?: typeof ClockIcon;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  return (
    <div
      role="note"
      aria-label={label}
      className={cn("flex gap-2 rounded-lg px-3 py-2.5 text-sm", className)}
    >
      <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
      {children}
    </div>
  );
}

/** What a note says, in several paragraphs. */
const Lines = ({ children }: { readonly children: ReactNode }) => (
  <div className="grid min-w-0 gap-1">{children}</div>
);

const Strong = ({ children }: { readonly children: ReactNode }) => (
  <strong className="font-semibold">{children}</strong>
);
const numbers = (rows: ReadonlyArray<Pick<InvoiceSummary, "invoiceNo">>) =>
  rows.map((r) => r.invoiceNo).join(", ");

/** Every note on one invoice; its own `page` also has what is missing from Setup and who can correct it. */
export function InvoiceNotes({
  invoice,
  page = false,
}: {
  readonly invoice: InvoiceDetail;
  readonly page?: boolean;
}) {
  return (
    <>
      <ChangedSinceExportNote invoice={invoice} />
      {page && (
        <SetupGaps
          show={[
            ...(invoice.taxes.some((t) => t.ratePct > 0) ? (["gst"] as const) : []),
            ...(invoice.type === "credit_note" ? [] : (["postcode", "howToPay"] as const)),
          ]}
          gstPrinted={invoice.taxes.some((t) => t.registrationNo !== "")}
        />
      )}
      <IssueStops invoice={invoice} />
      <SignedBolNote invoice={invoice} />
      <TaxToCheckNote invoice={invoice} />
      <TermsMissing rows={[invoice]} />
      {page && <NoDueDateNote invoice={invoice} />}
      <DepositsNotIssued rows={[invoice]} />
      {page && <WhoCorrectsInvoice invoice={invoice} />}
      <DeliveryWarning rows={[invoice]} />
      <NotDeliveredNote rows={[invoice]} supplierOnly />
    </>
  );
}

/** For somebody who may not correct an issued invoice: who can, where the buttons would be. */
function WhoCorrectsInvoice({ invoice }: One) {
  const { canCall } = useAccess();
  if (!canCredit(invoice) || canCall("createCreditNote")) return null;
  return <NeedsRole what="Crediting an issued invoice" permission="invoices.credit" />;
}

const STOP = `${WARNING} items-start gap-3`;

/**
 * What stops an invoice being issued: a price dispute, its own or its order's, and a PO its
 * customer asks for that it has not got (which a reason gets past). Or why it went out without one.
 */
function IssueStops({ invoice }: One) {
  const { canCall } = useAccess();
  const setHold = useSetHold(invoice.invoiceNo);
  const { priceHold, heldOrderNos, poMissing, poWaived } = invoice;
  return (
    <>
      {priceHold !== null && (
        <PriceHoldNotice
          hold={priceHold}
          action={canCall("setInvoicePriceHold") && <ClearHoldButton clear={() => setHold(null)} />}
        >
          It can't be issued until the hold is cleared.
        </PriceHoldNotice>
      )}
      {heldOrderNos.length > 0 && (
        <Note icon={HandCoinsIcon} className={STOP}>
          <p>
            Order{" "}
            {heldOrderNos.map((orderNo, i) => (
              <Fragment key={orderNo}>
                {i > 0 && ", "}
                <OrderLink orderNo={orderNo} />
              </Fragment>
            ))}{" "}
            is on hold for a price dispute. This invoice can't be issued until that hold is cleared
            on the order.
          </p>
        </Note>
      )}
      {poMissing && (
        <Note className={STOP}>
          <p>
            {invoice.customerName} asks for a PO number on every order, and this invoice has goods
            without one. Add it with Edit, or give a reason when you issue it.
          </p>
        </Note>
      )}
      {poWaived !== null && (
        <p className="text-muted-foreground text-sm">
          Issued without the customer's PO by {poWaived.waivedBy ?? "someone"} on{" "}
          {dateTime(poWaived.waivedAt)}: {poWaived.reason}
        </p>
      )}
    </>
  );
}

/** A warning in one paragraph, with no icon. */
export const WarningText = (props: ComponentProps<"p">) => (
  <p className={cn(WARNING, "rounded-md px-3 py-2 text-sm")} {...props} />
);

/**
 * It can't be issued yet: its customer wants the signed BOL with it (`Customer.signedBolRequired`),
 * which isn't in. The server refuses it until then.
 */
export const waitsForSignedBol = (invoice: InvoiceSummary) => invoice.signedBol === "required";

function SignedBolNote({ invoice }: One) {
  if (!waitsForSignedBol(invoice) || invoice.despatchNo === null) return null;
  return (
    <WarningText>
      This customer wants the signed BOL with the invoice, so it can't be issued yet. Upload the
      proof of delivery on BOL <DespatchLink despatchNo={invoice.despatchNo} />.
    </WarningText>
  );
}

/** On the Issue dialog: the selected invoices left out of the batch because they wait. */
export const LeftOutForSignedBol = ({ rows }: Rows) =>
  rows.length > 0 && (
    <WarningText>
      Left out, waiting for the signed BOL: <Strong>{numbers(rows)}</Strong>.
    </WarningText>
  );

/** What to check about a pending invoice's tax before it is issued; null when nothing. */
const taxToCheck = ({ taxCheck, taxProblem }: InvoiceSummary): string | null => {
  const warning = invoiceTaxWarning(taxCheck);
  if (taxCheck !== null && warning !== null) return invoiceTaxText(taxCheck, warning);
  return taxProblem === null ? null : invoiceProblemText(taxProblem);
};

/**
 * On a pending invoice: its goods went to another province but are taxed at the customer's code,
 * or its tax code has no rate or does not fit the province or country it is charged in.
 */
function TaxToCheckNote({ invoice }: One) {
  const text = taxToCheck(invoice);
  return text === null ? null : (
    <TaxNote>
      <p>{text}</p>
    </TaxNote>
  );
}

/** On the Issue dialog: which of the invoices about to be issued need their tax looked at. */
export function BatchTaxWarning({ rows }: Rows) {
  const [only] = rows;
  if (rows.length === 1 && only) return <TaxToCheckNote invoice={only} />;
  const warned = rows.filter((r) => taxToCheck(r) !== null);
  if (warned.length === 0) return null;
  // PST the delivery province adds is right unless the customer is exempt: that is the question.
  const pst = warned.filter((r) => invoiceTaxWarning(r.taxCheck) === "pst_added");
  const other = warned.filter((r) => !pst.includes(r));
  const one = other.length === 1;
  return (
    <TaxNote>
      {pst.map((r) => (
        <p key={r.invoiceNo}>
          PST was added to <Strong>{r.invoiceNo}</Strong> because its goods went to{" "}
          {r.taxCheck ? provinceLabel(r.taxCheck.address) : "another province"}. Is {r.customerName}{" "}
          PST exempt? If so, open it and change the tax code before issuing.
        </p>
      ))}
      {other.length > 0 && (
        <p>
          The tax code on {one ? "one of these" : `${other.length} of these`} may be wrong for where
          the goods went: <Strong>{numbers(other)}</Strong>. Open {one ? "it" : "them"} and check
          the tax before issuing.
        </p>
      )}
    </TaxNote>
  );
}

/** Which of the invoices will print no payment terms and no due date: their customers have none. */
export function TermsMissing({ rows }: Rows) {
  const missing = rows.filter((r) => r.termsMissing);
  const customers = [...new Map(missing.map((r) => [r.customerCode, r.customerName]))];
  if (customers.length === 0) return null;
  return (
    <ReportWarning>
      No payment terms, so {rows.length === 1 ? "this prints" : "their invoices print"} no terms and
      no due date. Set them on{" "}
      {customers.slice(0, 3).map(([code, name], i) => (
        <span key={code}>
          {i > 0 && ", "}
          <Link
            to="/customers/$code"
            params={{ code }}
            search={{ tab: "details" }}
            className="font-medium underline underline-offset-2"
          >
            {name}
          </Link>
        </span>
      ))}
      {customers.length > 3
        ? ` and ${customers.length - 3} more.`
        : fullStop(customers.at(-1)?.[1])}
    </ReportWarning>
  );
}

/** On an invoice still to issue: it will print no due date, as its terms name none. */
const NoDueDateNote = ({ invoice }: { readonly invoice: InvoiceDetail }) =>
  !invoice.termsMissing &&
  invoice.status === "pending" &&
  invoice.type !== "credit_note" &&
  invoice.dueOn === null && (
    <ReportWarning>
      The terms, {invoice.paymentTerms}, name no number of days, so this prints no due date.
    </ReportWarning>
  );

/**
 * Warns that an invoice takes off a deposit whose own invoice is still to issue: the customer
 * would be credited with money nobody has billed them for.
 */
export function DepositNotIssuedNote({
  deposits,
  invoices,
}: {
  /** The deposit invoices still to issue. */
  readonly deposits: ReadonlyArray<number>;
  /** The invoices that take them off, when more than one is being issued. */
  readonly invoices?: ReadonlyArray<number> | undefined;
}) {
  const one = deposits.length === 1;
  return (
    <Note label="Deposit warning">
      <p>
        {invoices === undefined
          ? "This invoice takes"
          : `${invoices.length === 1 ? "Invoice" : "Invoices"} ${invoices.join(", ")} ${invoices.length === 1 ? "takes" : "take"}`}{" "}
        off {one ? "deposit invoice" : "deposit invoices"} {deposits.join(", ")}, still to issue:
        the customer hasn't been billed for {one ? "it" : "them"} yet. Issue the{" "}
        {one ? "deposit" : "deposits"} first, or together with this.
      </p>
    </Note>
  );
}

/** The deposits the invoices take off that are not issued and are not being issued with them. */
export function DepositsNotIssued({ rows }: Rows) {
  const issuing = new Set(rows.map((r) => r.invoiceNo));
  const waiting = (r: InvoiceSummary) => r.depositsNotIssued.filter((no) => !issuing.has(no));
  const early = rows.filter((r) => waiting(r).length > 0);
  if (early.length === 0) return null;
  return (
    <DepositNotIssuedNote
      deposits={[...new Set(early.flatMap(waiting))]}
      invoices={rows.length === 1 ? undefined : early.map((r) => r.invoiceNo)}
    />
  );
}

/**
 * Warns that the goods invoices bill did not all arrive in order (docs/transport.md, "Deliveries
 * with a problem"), came back, or are billed a second time, until a credit note or a decision deals
 * with it. It never stops one being issued or posted.
 */
export function DeliveryWarning({ rows }: Rows) {
  const [only] = rows;
  if (rows.length === 1 && only) return <OneDeliveryWarning invoice={only} />;
  const returned = rows.filter((r) => r.returnsToCredit.length > 0);
  const problems = rows.filter((r) => r.deliveryProblem !== null && !returned.includes(r));
  if (problems.length === 0 && returned.length === 0) return null;
  return (
    <Note label="Delivery warning">
      <Lines>
        {problems.length > 0 && (
          <>
            <p>
              {problems.length === 1 ? "One bills" : `${problems.length} bill`} a delivery that went
              wrong, with nothing returned or credited yet:
            </p>
            <ul className="list-disc pl-4">
              {problems.map((r) => (
                <li key={r.invoiceNo}>
                  <Strong>{r.invoiceNo}</Strong>: {invoiceDeliveryWarning(r)}
                </li>
              ))}
            </ul>
          </>
        )}
        {returned.length > 0 && (
          <p>
            {returned.length === 1 ? "One bills" : `${returned.length} bill`} goods that came back
            or shipped a second time, with the return not credited yet:{" "}
            <Strong>{numbers(returned)}</Strong>.
          </p>
        )}
      </Lines>
    </Note>
  );
}

function ReturnLinks({ returns }: { readonly returns: InvoiceSummary["returnsToCredit"] }) {
  return (
    <>
      {returns.length === 1 ? "return" : "returns"}{" "}
      {returns.map((r, i) => (
        <Fragment key={r.returnNo}>
          {i > 0 && ", "}
          <CustomerReturnLink returnNo={r.returnNo} />
        </Fragment>
      ))}
    </>
  );
}

function OneDeliveryWarning({ invoice }: One) {
  const warning = invoiceDeliveryWarning(invoice);
  const problem = invoice.deliveryProblem;
  const back = invoice.returnsToCredit.filter((r) => !r.billedAgain);
  const again = invoice.returnsToCredit.filter((r) => r.billedAgain);
  if (warning === null && back.length === 0 && again.length === 0) return null;
  return (
    <Note label="Delivery warning">
      <Lines>
        {warning !== null && (
          <p>
            {warning}.{" "}
            {back.length === 0 && problem !== null && (
              <>
                {problem.goesAgain
                  ? "The customer hasn't had these goods yet."
                  : "Nothing has been returned or credited yet."}{" "}
                Open{" "}
                <DespatchLink despatchNo={problem.despatchNo}>
                  BOL {problem.despatchNo}
                </DespatchLink>{" "}
                to deal with it.
              </>
            )}
          </p>
        )}
        {back.length > 0 && (
          <p>
            Goods this invoice bills came back on <ReturnLinks returns={back} />, not credited yet.
          </p>
        )}
        {again.length > 0 && (
          <p>
            It bills goods a second time: they were shipped and billed before, came back on{" "}
            <ReturnLinks returns={again} /> and shipped again, and the first bill is not credited
            yet.
          </p>
        )}
      </Lines>
    </Note>
  );
}

/** Where to look, for one invoice: the PO or trip named in the text, else its BOL. */
function Where({ of }: { readonly of: NotDeliveredYet }) {
  if (waitsOnSupplier(of) && of.poNo !== null)
    return <PurchaseOrderLink poNo={of.poNo}>PO {of.poNo}</PurchaseOrderLink>;
  if (of.tripNo !== null) return <TripLink tripNo={of.tripNo} tripDate={null} />;
  return <DespatchLink despatchNo={of.despatchNo}>BOL {of.despatchNo}</DespatchLink>;
}

/**
 * Says which of the invoices bill goods the customer is not known to have yet, and why
 * (docs/transport.md, "Not delivered yet"). Invoicing at shipping is the usual way, so it only
 * tells; a supplier who has not delivered is a warning, as the quantity may still turn out wrong.
 */
export function NotDeliveredNote({
  rows,
  supplierOnly = false,
}: Rows & {
  /** Off the Issue window: only what may bill a wrong quantity. */
  readonly supplierOnly?: boolean;
}) {
  const waiting = rows.flatMap(({ invoiceNo, notDelivered: of }) =>
    of == null || (supplierOnly && !waitsOnSupplier(of)) ? [] : [{ invoiceNo, of }],
  );
  const [only] = waiting;
  if (!only) return null;
  const warns = waiting.some(({ of }) => waitsOnSupplier(of));
  return (
    <Note
      label="Not delivered yet"
      icon={warns ? TriangleAlertIcon : ClockIcon}
      className={warns ? WARNING : "bg-muted/50"}
    >
      <Lines>
        {rows.length === 1 ? (
          <p>
            {notDeliveredText(only.of)}. See <Where of={only.of} />.
          </p>
        ) : (
          [...new Map(waiting.map((w) => [w.of.kind, w.of]))].map(([kind, of]) => (
            <p key={kind}>
              <Strong>{numbers(waiting.filter((w) => w.of.kind === kind))}</Strong>:{" "}
              {notDeliveredText(of, true)}.
            </p>
          ))
        )}
        {warns && (
          <p>
            It bills the quantity on the BOL. If the PO closes with less received, a pending invoice
            is lowered by itself; an issued one needs a credit note.
          </p>
        )}
      </Lines>
    </Note>
  );
}

/**
 * Says which of the invoices bill freight on a Collect or Third party load, and why when somebody
 * gave a reason (docs/transport.md, "Freight"): an invoice may be older than that question, or its load's terms
 * may have been wrong all along. A reason is asked for where the freight is set.
 */
export function FreightOthersPayNote({ rows }: Rows) {
  const billed = rows.filter((r) => r.freightOthersPay != null);
  if (billed.length === 0) return null;
  return (
    <Note label="Freight somebody else pays">
      <Lines>
        {billed.map(({ invoiceNo, freightOthersPay }) => {
          const of = freightOthersPay!;
          return (
            <p key={invoiceNo}>
              {rows.length > 1 && (
                <>
                  <Strong>{invoiceNo}</Strong>:{" "}
                </>
              )}
              {othersPayFreightText(of.freightTerms)}.{" "}
              {of.reason === "" ? "Nobody said why it is billed." : `Billed because: ${of.reason}.`}{" "}
              See <DespatchLink despatchNo={of.despatchNo}>BOL {of.despatchNo}</DespatchLink>.
            </p>
          );
        })}
      </Lines>
    </Note>
  );
}
