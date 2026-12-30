import { useAtomValue } from "@effect/atom-react";
import type { InvoiceDetail } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { ArrowLeftIcon } from "lucide-react";
import { type ReactNode, useMemo } from "react";
import { PdfView, usePdf } from "@/components/pdf/document-view";
import { PrintNotice, PrintShell } from "@/components/print/print-page";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { companySettingsAtom, invoiceAtom } from "@/rpc/invoices";
import { documentTitle, invoicesTitle } from "./invoice-wording";
import type { InvoicePdfInput } from "./pdf/invoice-pdf-file";
import { makeInvoicePdf } from "./pdf/make-invoice-pdf";

/**
 * The print page for one invoice or credit note (`/invoices/$invoiceNo/print`) or several
 * (`/invoices/print?nos=…`, or a number range, a date range or a customer's): one PDF, made in
 * the browser, each document from a new page, to print or download.
 * Printing records nothing and leaves every status as it is: accounting issues invoices as a
 * separate step.
 * `copy` marks every page "Copy", for reprints.
 */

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

export function InvoicesPrint({
  invoiceNos,
  copy = false,
  onCopyChange,
  title: titleOverride,
  before,
}: {
  readonly invoiceNos: ReadonlyArray<number>;
  readonly copy?: boolean;
  readonly onCopyChange?: (copy: boolean) => void;
  readonly title?: string;
  /** Shown above the documents on screen (the range form). */
  readonly before?: ReactNode;
}) {
  const companyResult = useAtomValue(companySettingsAtom);
  const single = invoiceNos.length === 1 ? (invoiceNos[0] ?? null) : null;
  const key = invoiceNos.join(",");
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
  const input = useMemo<InvoicePdfInput | null>(
    () =>
      loaded.length === results.length && loaded.length > 0 && companyLoaded
        ? { invoices: loaded, company, copy }
        : null,
    [loaded, results.length, company, companyLoaded, copy],
  );
  const pdf = usePdf(input, makeInvoicePdf);
  const title =
    titleOverride ??
    (single !== null
      ? `${loaded[0] ? documentTitle(loaded[0].type) : "Invoice"} ${single}`
      : `${invoiceNos.length} invoices and credit notes`);

  if (invoiceNos.length === 0) {
    return (
      <PrintShell title={titleOverride ?? "Invoices"} back={back}>
        {before}
        <PrintNotice title="Nothing to print" reasons={["No invoice numbers were given."]} />
      </PrintShell>
    );
  }
  const failed = results.find((r) => AsyncResult.isFailure(r.result));
  if (failed) {
    return (
      <PrintShell title={title} back={back}>
        {before}
        <PrintNotice
          title="Can't print"
          reasons={[`Invoice ${failed.no} was not found, or couldn't be loaded.`]}
        />
      </PrintShell>
    );
  }
  // Still loading is the same view with no PDF yet, not a page of its own: swapping one for the
  // other would rebuild `before` and lose what was typed in it.
  const drafts = loaded.filter((i) => i.status === "pending").length;
  return (
    <PdfView
      pdf={pdf}
      fileName={loaded.length < results.length ? title : invoicesTitle(loaded)}
      frameTitle={single !== null ? `${title} PDF` : "Invoices PDF"}
      title={title}
      back={back}
      actions={
        onCopyChange && (
          <CopyToggle copy={copy} onCopyChange={onCopyChange} disabled={input === null} />
        )
      }
    >
      {before}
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
