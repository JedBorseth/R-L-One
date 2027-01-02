import { useAtomValue } from "@effect/atom-react";
import type { InvoiceDetail } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { ArrowLeftIcon } from "lucide-react";
import { type ReactNode, useMemo } from "react";
import { PdfView, useMadePdf } from "@/components/pdf/pdf-view";
import { PrintNotice } from "@/components/print/print-page";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { useAccess } from "@/lib/access";
import { queryIf } from "@/rpc/allowed";
import { customerProofsAtom } from "@/rpc/despatch";
import { companySettingsAtom, invoiceAtom } from "@/rpc/invoices";
import { documentTitle, invoicesFileName } from "./invoice-wording";
import { type InvoicePrintInput, makeInvoicePdf } from "./pdf/make-invoice-pdf";

/**
 * The print page for one invoice or credit note (`/invoices/$invoiceNo/print`) or several
 * (`/invoices/print?nos=…`, or a number range, a date range or a customer's): one PDF, made in
 * the browser, each document from a new page, to print or download.
 * Printing records nothing and leaves every status as it is: accounting issues invoices as a
 * separate step.
 * `copy` marks every page "Copy", for reprints.
 */

const NO_PROOFS: InvoicePrintInput["proofs"] = new Map();

/** At most this many documents in one print run. */
export const MAX_INVOICES = 100;

/** "500001,500002" → [500001, 500002]: positive whole numbers, no repeats. */
export const parseInvoiceNos = (raw: unknown): ReadonlyArray<number> => {
  const parts = Array.isArray(raw) ? raw.map(String) : String(raw ?? "").split(/[\s,]+/);
  const out: Array<number> = [];
  for (const p of parts) {
    const n = Number(p);
    if (Number.isInteger(n) && n > 0 && !out.includes(n)) out.push(n);
  }
  return out.slice(0, MAX_INVOICES);
};

export function BackToInvoices({ invoiceNo }: { readonly invoiceNo: number | null }) {
  const className =
    "text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-sm";
  return invoiceNo === null ? (
    <Link to="/invoices" className={className}>
      <ArrowLeftIcon className="size-3.5" />
      Invoices
    </Link>
  ) : (
    <Link to="/invoices/$invoiceNo" params={{ invoiceNo: String(invoiceNo) }} className={className}>
      <ArrowLeftIcon className="size-3.5" />
      Invoice {invoiceNo}
    </Link>
  );
}

/** The toolbar switch that marks every page "Copy". */
export function CopyToggle({
  copy,
  onCopyChange,
  disabled = false,
}: {
  readonly copy: boolean;
  readonly onCopyChange: (copy: boolean) => void;
  /** Until the documents have loaded: the PDF is made only then. */
  readonly disabled?: boolean;
}) {
  return (
    <div className="flex items-center gap-2">
      <Checkbox
        id="print-copy"
        checked={copy}
        disabled={disabled}
        onCheckedChange={(checked) => onCopyChange(checked === true)}
      />
      <Label htmlFor="print-copy" className="text-sm font-normal">
        Mark as copy
      </Label>
    </div>
  );
}

/** The toolbar switch that puts each shipment's signed BOL after its invoice, in one PDF. */
function SignedBolToggle({
  several,
  on,
  onChange,
  disabled,
}: {
  readonly several: boolean;
  readonly on: boolean;
  readonly onChange: (on: boolean) => void;
  readonly disabled: boolean;
}) {
  return (
    <div className="flex items-center gap-2">
      <Checkbox
        id="print-signed-bol"
        checked={on}
        disabled={disabled}
        onCheckedChange={(checked) => onChange(checked === true)}
      />
      <Label htmlFor="print-signed-bol" className="text-sm font-normal">
        {several ? "With signed BOLs" : "With signed BOL"}
      </Label>
    </div>
  );
}

export function InvoicesPrint({
  invoiceNos,
  copy = false,
  onCopyChange,
  signedBol = false,
  onSignedBolChange,
  title: titleOverride,
  before,
  instead,
}: {
  /** Null while they are still being looked up. */
  readonly invoiceNos: ReadonlyArray<number> | null;
  readonly copy?: boolean;
  readonly onCopyChange?: (copy: boolean) => void;
  /** Each invoice's signed BOL after it, when its shipment has one. */
  readonly signedBol?: boolean;
  readonly onSignedBolChange?: (signedBol: boolean) => void;
  readonly title?: string;
  /** Shown above the documents on screen (the range form). */
  readonly before?: ReactNode;
  /** Why there is nothing to print, in place of the documents. */
  readonly instead?: ReactNode;
}) {
  const companyResult = useAtomValue(companySettingsAtom);
  const single = invoiceNos?.length === 1 ? (invoiceNos[0] ?? null) : null;
  const key = invoiceNos?.join(",") ?? "";
  const atom = useMemo(() => {
    const list = key === "" ? [] : key.split(",").map(Number);
    return Atom.readable((get) => list.map((n) => ({ no: n, result: get(invoiceAtom(n)) })));
  }, [key]);
  const results = useAtomValue(atom);
  const back = <BackToInvoices invoiceNo={single} />;
  const loaded = useMemo(
    () =>
      results.flatMap((r) =>
        AsyncResult.isSuccess(r.result) ? [r.result.value as InvoiceDetail] : [],
      ),
    [results],
  );
  // Setup › Company prints as it loaded; one that failed to load prints the logo and name.
  const companyLoaded = !AsyncResult.isInitial(companyResult);
  const company = AsyncResult.getOrElse(companyResult, () => null);
  // The proof shows the consignee's address: the server sends it only with contacts.view.
  const { can, canCall } = useAccess();
  const maySee = can("contacts.view") && canCall("getProofOfDelivery");
  const ready = loaded.length === results.length && loaded.length > 0;
  const bolNos = useMemo(
    () => [
      ...new Set(
        maySee && ready
          ? loaded.flatMap((i) =>
              i.signedBol === "kept" && i.despatchNo !== null ? [i.despatchNo] : [],
            )
          : [],
      ),
    ],
    [loaded, ready, maySee],
  );
  const wantsProofs = signedBol && bolNos.length > 0;
  const proofsResult = useAtomValue(
    queryIf(wantsProofs, () => customerProofsAtom(bolNos.join(","))),
  );
  const found = wantsProofs ? AsyncResult.getOrElse(proofsResult, () => null) : NO_PROOFS;
  const proofsFailed = wantsProofs && found === null && AsyncResult.isFailure(proofsResult);
  const proofs = proofsFailed ? NO_PROOFS : found;
  const input = useMemo<InvoicePrintInput | null>(
    () =>
      ready && companyLoaded && proofs !== null
        ? { invoices: loaded, company, copy, proofs }
        : null,
    [loaded, ready, company, companyLoaded, copy, proofs],
  );
  // The shipments' invoices that go without a signed BOL, to be named rather than missed.
  const without =
    signedBol && maySee && input !== null && !proofsFailed
      ? loaded.filter((i) => i.despatchNo !== null && !input.proofs.has(i.despatchNo))
      : [];
  const pdf = useMadePdf(input, makeInvoicePdf);
  const title =
    titleOverride ??
    (single !== null
      ? `${loaded[0] ? documentTitle(loaded[0].type) : "Invoice"} ${single}`
      : `${invoiceNos?.length ?? 0} invoices and credit notes`);

  const failed = results.find((r) => AsyncResult.isFailure(r.result));
  const notice =
    instead ??
    (invoiceNos?.length === 0 ? (
      <PrintNotice title="Nothing to print" reasons={["No invoice numbers were given."]} />
    ) : failed ? (
      <PrintNotice
        title="Can't print"
        reasons={[`Invoice ${failed.no} was not found, or couldn't be loaded.`]}
      />
    ) : undefined);
  // Still loading, nothing to print and a failure are the same view with no PDF, not pages of
  // their own: swapping one for another would rebuild `before` and lose what was typed in it.
  const drafts = loaded.filter((i) => i.status === "pending").length;
  return (
    <PdfView
      pdf={pdf}
      fileName={notice || input === null ? title : invoicesFileName(loaded)}
      frameTitle={single !== null ? `${title} PDF` : "Invoices PDF"}
      title={title}
      back={back}
      instead={notice}
      actions={
        <>
          {onSignedBolChange && bolNos.length > 0 && (
            <SignedBolToggle
              several={single === null}
              on={signedBol}
              onChange={onSignedBolChange}
              disabled={input === null}
            />
          )}
          {onCopyChange && (
            <CopyToggle copy={copy} onCopyChange={onCopyChange} disabled={input === null} />
          )}
        </>
      }
    >
      {before}
      {proofsFailed && (
        <p role="alert" className="text-critical-ink text-sm">
          The signed BOLs couldn't be loaded, so none are here. Reload the page to try again.
        </p>
      )}
      {without.length > 0 &&
        (single !== null ? (
          <p role="alert" className="text-critical-ink text-sm">
            There is no signed BOL to send with it, so this is the invoice alone. A delivery from an
            older driver's phone has only our own receipt, with the photo: upload the signed BOL on
            the BOL's page to print it here.
          </p>
        ) : (
          <p role="alert" className="text-critical-ink text-sm">
            No signed BOL to send with {without.length === 1 ? "invoice" : "invoices"}{" "}
            {without.map((i) => i.invoiceNo).join(", ")}: upload it on the BOL's page to print it
            here.
          </p>
        ))}
      {pdf.status === "ready" &&
        pdf.leftOut?.map((text) => (
          <p key={text} role="alert" className="text-critical-ink text-sm">
            {text}
          </p>
        ))}
      {drafts > 0 && (
        <p className="text-muted-foreground text-sm">
          {drafts === 1 && single !== null
            ? "Not issued yet: it prints marked as a draft. Issue it from the invoice to make it final."
            : `${drafts} of these are not issued yet and print marked as drafts.`}
        </p>
      )}
    </PdfView>
  );
}
