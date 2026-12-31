import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  type CompanySettings,
  emailedInvoicesName,
  type InvoiceDetail,
  type InvoiceSummary,
  MAX_EMAILED_TOGETHER,
} from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { MailIcon } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { DocumentEmailDialog } from "@/components/email/document-email-dialog";
import { useMayEmail } from "@/components/email/email-access";
import { EmailLog, useDocumentEmails } from "@/components/email/email-log";
import { type EmailStep, EmailSteps, emailsByAccount } from "@/components/email/email-steps";
import { signOff } from "@/components/email/sign-off";
import { Section } from "@/components/page";
import { usePdf } from "@/components/pdf/document-view";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { useAccess } from "@/lib/access";
import { formatDate } from "@/lib/format";
import { endOn } from "@/lib/sentence";
import { queryIf } from "@/rpc/allowed";
import { customerProofsAtom } from "@/rpc/despatch";
import {
  documentEmailingAtom,
  documentEmailKeys,
  emailInvoicesMutation,
} from "@/rpc/document-emails";
import { companySettingsAtom, invoiceAtom } from "@/rpc/invoices";
import { documentTitle, invoicesFileName } from "./invoice-wording";
import { type InvoicePrintInput, makeInvoicePdf } from "./pdf/make-invoice-pdf";

/** What an email of invoices needs of each: a row of the register, or the invoice itself. */
type EmailedInvoice = Pick<
  InvoiceSummary,
  | "type"
  | "invoiceNo"
  | "invoiceDate"
  | "customerCode"
  | "customerName"
  | "customerPo"
  | "despatchNo"
  | "status"
> & { readonly signedBol: InvoiceSummary["signedBol"] | InvoiceDetail["signedBol"] };

/** Whether it may go to its customer: a draft is not final, and a void one is not payable. */
export const isEmailable = (invoice: Pick<InvoiceSummary, "status">) =>
  invoice.status === "issued" || invoice.status === "posted";

const subjectOf = (invoices: ReadonlyArray<EmailedInvoice>) =>
  invoices.length === 0
    ? ""
    : emailedInvoicesName(
        invoices.map((i) => ({ invoiceNo: i.invoiceNo, isCredit: i.type === "credit_note" })),
      );

const poOf = (invoice: EmailedInvoice) => invoice.customerPo.trim();

/** What the email says: the documents, their POs, and the signed BOLs when they go too. */
export const invoiceEmailText = (
  invoices: ReadonlyArray<EmailedInvoice>,
  withSignedBol: ReadonlyArray<EmailedInvoice>,
  senderName: string,
  company: CompanySettings | null,
): string => {
  const what = (i: EmailedInvoice) =>
    `${documentTitle(i.type).toLowerCase()} ${i.invoiceNo}, dated ${formatDate(i.invoiceDate)}`;
  const [only] = invoices;
  return [
    "Hello,",
    "",
    ...(invoices.length === 1 && only
      ? [
          `Attached is ${what(only)}${poOf(only) === "" ? "" : `, for your PO ${poOf(only)}`}.`,
          ...(withSignedBol.length > 0
            ? [`The signed BOL ${only.despatchNo} follows it in the same PDF.`]
            : []),
        ]
      : [
          "Attached in one PDF:",
          ...invoices.map((i) => `- ${what(i)}${poOf(i) === "" ? "" : `, PO ${poOf(i)}`}`),
          ...(withSignedBol.length === 0
            ? []
            : [
                "",
                withSignedBol.length === invoices.length
                  ? "Each one's signed BOL follows it."
                  : `The signed BOL follows ${withSignedBol.map((i) => i.invoiceNo).join(", ")}.`,
              ]),
        ]),
    "",
    signOff(senderName, company),
  ].join("\n");
};

/** Email an issued invoice or credit note to the customer from its page. */
export function EmailInvoiceButton({ invoice }: { readonly invoice: InvoiceDetail }) {
  const mayEmail = useMayEmail("invoice");
  const [open, setOpen] = useState(false);
  if (!mayEmail || !isEmailable(invoice)) return null;
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <MailIcon />
        Email {documentTitle(invoice.type).toLowerCase()}
      </Button>
      {open && <EmailInvoices invoices={[invoice]} onClose={() => setOpen(false)} />}
    </>
  );
}

/**
 * Email the invoices picked in the register: one email for each customer, with theirs, each
 * looked over and sent (or skipped) in turn.
 */
export function EmailInvoiceBatch({
  invoices,
  onClose,
}: {
  readonly invoices: ReadonlyArray<EmailedInvoice>;
  readonly onClose: (finished: boolean) => void;
}) {
  return (
    <EmailSteps
      items={emailsByAccount(invoices, (i) => i.customerCode, MAX_EMAILED_TOGETHER)}
      onClose={onClose}
    >
      {(group, step, stop) => (
        <EmailInvoices key={step.at} invoices={group} step={step} onClose={stop} />
      )}
    </EmailSteps>
  );
}

const NO_PROOFS: InvoicePrintInput["proofs"] = new Map();

/** One email of a customer's invoices, in one PDF, each signed BOL after its invoice. */
function EmailInvoices({
  invoices: given,
  step,
  onClose,
}: {
  readonly invoices: ReadonlyArray<EmailedInvoice>;
  readonly step?: EmailStep;
  readonly onClose: () => void;
}) {
  const id = useId();
  const { user, canCall } = useAccess();
  const send = useAtomSet(emailInvoicesMutation, { mode: "promiseExit" });
  const numbers = given.map((i) => i.invoiceNo);
  const key = numbers.join(",");
  const several = given.length > 1;
  const emailing = useAtomValue(documentEmailingAtom("invoice", numbers));
  const required = AsyncResult.isSuccess(emailing) ? emailing.value.signedBolRequired : [];
  const hasBol = (i: EmailedInvoice) => i.signedBol === "kept" && canCall("getProofOfDelivery");
  const needsBol = (i: EmailedInvoice) => required.includes(i.invoiceNo);
  /** Its customer wants the signed BOL with it, and there is none to send. */
  const waits = (i: EmailedInvoice) => needsBol(i) && !hasBol(i);
  const [unticked, setUnticked] = useState<ReadonlySet<number>>(new Set());
  // Offered whenever there is one; a customer who requires it always gets it.
  const [bolsTicked, setBolsTicked] = useState(false);
  const going = given.filter((i) => !unticked.has(i.invoiceNo) && !(several && waits(i)));
  const wantsBol = (i: EmailedInvoice) => needsBol(i) || (bolsTicked && hasBol(i));
  const withBol = going.filter(wantsBol);
  const bolNos = [...new Set(withBol.filter(hasBol).map((i) => i.despatchNo))].join(",");
  const proofsResult = useAtomValue(queryIf(bolNos !== "", () => customerProofsAtom(bolNos)));
  const proofs = bolNos === "" ? NO_PROOFS : AsyncResult.getOrElse(proofsResult, () => null);
  const withoutBol =
    proofs === null && !AsyncResult.isFailure(proofsResult)
      ? []
      : withBol.filter((i) => i.despatchNo === null || !proofs?.has(i.despatchNo));

  const detailsAtom = useMemo(
    () =>
      Atom.readable((get) => key.split(",").map((no) => ({ no, result: get(invoiceAtom(+no)) }))),
    [key],
  );
  const details = useAtomValue(detailsAtom);
  const notLoaded = details.find((d) => AsyncResult.isFailure(d.result))?.no;
  const companyResult = useAtomValue(companySettingsAtom);
  const companyLoaded = !AsyncResult.isInitial(companyResult);
  const company = AsyncResult.getOrElse(companyResult, () => null);
  const goingKey = going.map((i) => i.invoiceNo).join(",");
  const ready = companyLoaded && !AsyncResult.isInitial(emailing) && withoutBol.length === 0;
  const input = useMemo<InvoicePrintInput | null>(() => {
    if (!ready || proofs === null || goingKey === "") return null;
    const chosen = goingKey
      .split(",")
      .map((no) => details.find((d) => d.no === no)?.result)
      .flatMap((r) => (r && AsyncResult.isSuccess(r) ? [r.value as InvoiceDetail] : []));
    return chosen.length === goingKey.split(",").length
      ? { invoices: chosen, company, copy: false, proofs }
      : null;
  }, [ready, proofs, goingKey, details, company]);
  const pdf = usePdf(input, makeInvoicePdf);
  const leftOut = pdf.status === "ready" ? (pdf.leftOut ?? []) : [];

  // Its download's name, which needs the lines; nothing can be sent before the PDF is made.
  const pdfName = input === null ? subjectOf(going) : invoicesFileName(input.invoices);
  const [only] = given;
  const title = several ? "Invoices" : documentTitle(only?.type ?? "invoice");
  const name = several
    ? `${going.length} of ${given.length} documents`
    : `${title.toLowerCase()} ${only?.invoiceNo}`;
  const subject = subjectOf(going);
  const po = going.length === 1 && going[0] ? poOf(going[0]) : "";
  const optional = given.some((i) => hasBol(i) && !needsBol(i));
  return (
    <DocumentEmailDialog
      open
      onOpenChange={(next) => !next && onClose()}
      title={several ? `Email ${only?.customerName}` : `Email ${name}`}
      description={`To ${endOn(only?.customerName)} Look it over: nothing goes until you press Send email.`}
      document="invoice"
      numbers={numbers}
      name={several ? subject.toLowerCase() : name}
      subject={`${subject}${po === "" ? "" : `, PO ${po}`}`}
      body={invoiceEmailText(going, withBol, user.name, company)}
      pdf={pdf}
      pdfName={pdfName}
      blocked={
        going.length === 0
          ? "None of these is ticked to go."
          : notLoaded !== undefined
            ? `Invoice ${notLoaded} couldn't be loaded. Reload the page to try again.`
            : withoutBol.length > 0
              ? `There is no signed BOL to send with ${several ? withoutBol.map((i) => i.invoiceNo).join(", ") : "it"}. Upload the proof of delivery on BOL ${withoutBol.map((i) => i.despatchNo).join(", ")} first.`
              : leftOut.length > 0
                ? leftOut.join(" ")
                : null
      }
      options={
        <>
          {several && (
            <fieldset className="grid gap-1.5">
              <legend className="mb-1.5 text-sm font-medium">Documents in it</legend>
              <div className="grid max-h-48 gap-1.5 overflow-y-auto">
                {given.map((i) => (
                  <div key={i.invoiceNo} className="flex items-start gap-2">
                    <Checkbox
                      id={`${id}-${i.invoiceNo}`}
                      checked={going.includes(i)}
                      disabled={waits(i)}
                      onCheckedChange={(checked) => {
                        const next = new Set(unticked);
                        if (checked === true) next.delete(i.invoiceNo);
                        else next.add(i.invoiceNo);
                        setUnticked(next);
                      }}
                    />
                    <Label htmlFor={`${id}-${i.invoiceNo}`} className="text-sm font-normal">
                      {documentTitle(i.type)} {i.invoiceNo}
                      {waits(i) && (
                        <span className="text-warning-ink text-xs">
                          Left out: this customer wants the signed BOL, and BOL {i.despatchNo} has
                          none yet
                        </span>
                      )}
                    </Label>
                  </div>
                ))}
              </div>
            </fieldset>
          )}
          {(optional || required.length > 0) && (
            <div className="flex items-start gap-2">
              <Checkbox
                id={`${id}-bol`}
                checked={bolsTicked || (required.length > 0 && !optional)}
                disabled={!optional}
                onCheckedChange={(checked) => setBolsTicked(checked === true)}
              />
              <Label htmlFor={`${id}-bol`} className="text-sm font-normal">
                {several ? "With signed BOLs" : "With signed BOL"}
                {!optional && ", which this customer requires"}
              </Label>
            </div>
          )}
        </>
      }
      {...(step ? { step } : {})}
      send={(message) =>
        send({
          payload: {
            ...message,
            pdfName,
            invoiceNos: going.map((i) => i.invoiceNo),
            withSignedBol: withBol.map((i) => i.invoiceNo),
          },
          reactivityKeys: documentEmailKeys(
            "invoice",
            going.map((i) => i.invoiceNo),
          ),
        })
      }
    />
  );
}

/** Who the invoice was emailed to. Hidden until someone has tried. */
export function InvoiceEmails({ invoiceNo }: { readonly invoiceNo: number }) {
  const emails = useDocumentEmails("invoice", invoiceNo);
  if (emails.length === 0) return null;
  return (
    <Section title="Emails">
      <EmailLog emails={emails} />
    </Section>
  );
}
