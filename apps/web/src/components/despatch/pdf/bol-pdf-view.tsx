import { useAtomValue } from "@effect/atom-react";
import type { CompanySettings, DespatchDetail, DraftDespatch } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { type ReactNode, useMemo } from "react";
import {
  DownloadPdfButton,
  PdfFrame,
  type PdfState,
  usePdf,
  usePdfPrint,
} from "@/components/pdf/kit/viewer";
import { PrintButton, PrintShell } from "@/components/print/print-page";
import { companySettingsAtom } from "@/rpc/invoices";

/**
 * A print page's BOL, BOLs or draft BOL: the PDF, made in the browser, in the browser's own PDF
 * viewer, with Download PDF and Print (the PDF, not the page) beside the page's other actions.
 * react-pdf loads only when a PDF is made (render-bol-pdf.ts).
 */

/** What the BOL PDF is made of; keep it the same object until the data changes. */
export interface BolsPdfInput {
  readonly despatches: ReadonlyArray<DespatchDetail>;
  /** RL Packaging's details (Setup > Company), or null when they couldn't be loaded. */
  readonly company: CompanySettings | null;
  /** Print the commercial invoice for customs, or not; undefined for the usual (lib/customs.ts). */
  readonly customs: boolean | undefined;
}

/**
 * The BOL PDF's input once Setup › Company has loaded too (it prints "Shipped from"); null
 * until then, and while `despatches` is null. Settings that fail to load print the bare name.
 * Keep `despatches` the same array until they change.
 */
export function useBolsPdfInput(
  despatches: ReadonlyArray<DespatchDetail> | null,
  customs?: boolean,
): BolsPdfInput | null {
  const result = useAtomValue(companySettingsAtom);
  // The settings themselves, not the result: refreshing them must not make the PDF again.
  const loaded = !AsyncResult.isInitial(result);
  const company = AsyncResult.isSuccess(result) ? result.value : null;
  return useMemo(
    () => (despatches === null || !loaded ? null : { despatches, company, customs }),
    [despatches, loaded, company, customs],
  );
}

const makeBols = async (input: BolsPdfInput) =>
  (await import("./render-bol-pdf")).renderBolPdf(input.despatches, input.company, input.customs);

const makeDraft = async (draft: DraftDespatch) =>
  (await import("./render-bol-pdf")).renderDraftBolPdf(draft);

interface ShellProps {
  /** The page's heading. */
  readonly title: ReactNode;
  readonly back: ReactNode;
  /** What the PDF is saved as, without `.pdf`; also the tab's title. */
  readonly fileName: string;
  /** Actions before Download and Print (the blind tick). */
  readonly actions?: ReactNode;
  /** Shown above the PDF. */
  readonly children?: ReactNode;
  /** Print's label ("Print 2 BOLs"). */
  readonly printLabel?: string;
}

/** One or more BOLs (each from a new page), once `input` has loaded (null until then). */
export function BolsPdfView({
  input,
  ...shell
}: ShellProps & { readonly input: BolsPdfInput | null }) {
  return <PdfPrintView pdf={usePdf(input, makeBols)} {...shell} />;
}

/** A draft BOL on its one page; `onPrint` before printing, `onPrinted` once the dialog closes. */
export function DraftBolPdfView({
  draft,
  onPrint,
  onPrinted,
  ...shell
}: ShellProps & {
  readonly draft: DraftDespatch;
  readonly onPrint?: () => void | Promise<void>;
  readonly onPrinted?: (() => void) | undefined;
}) {
  return (
    <PdfPrintView
      pdf={usePdf(draft, makeDraft)}
      onPrint={onPrint}
      onPrinted={onPrinted}
      {...shell}
    />
  );
}

function PdfPrintView({
  pdf,
  title,
  back,
  fileName,
  actions,
  children,
  printLabel,
  onPrint,
  onPrinted,
}: ShellProps & {
  readonly pdf: PdfState;
  readonly onPrint?: (() => void | Promise<void>) | undefined;
  readonly onPrinted?: (() => void) | undefined;
}) {
  const url = pdf.status === "ready" ? pdf.url : null;
  const printing = usePdfPrint(url);
  return (
    <PrintShell
      title={title}
      back={back}
      fileName={fileName}
      actions={
        <>
          {actions}
          <DownloadPdfButton url={url} fileName={fileName} />
          <PrintButton
            disabled={!printing.ready}
            print={printing.print}
            {...(printLabel === undefined ? {} : { label: printLabel })}
            {...(onPrint === undefined ? {} : { onPrint })}
            onPrinted={onPrinted}
          />
        </>
      }
    >
      {children}
      <PdfFrame
        pdf={pdf}
        title={`${fileName} PDF`}
        frame={printing.frame}
        onLoad={printing.onLoad}
      />
    </PrintShell>
  );
}
