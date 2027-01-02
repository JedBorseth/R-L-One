import { PrinterIcon } from "lucide-react";
import { type ReactNode, useState } from "react";
import {
  DownloadPdf,
  type MadePdf,
  PdfFrame,
  usePdf,
  usePdfFrame,
} from "@/components/pdf/pdf-view";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

/**
 * A report's or list's Print button: opens the PDF of what the screen shows in a dialog, to
 * download or print. `make` stays behind `import()`, so react-pdf loads only when it is asked for.
 */
export function PrintPdfDialog({
  title,
  fileName,
  make,
  disabled = false,
  label = "Print",
  description,
}: {
  /** The dialog's heading: the report's name. */
  readonly title: string;
  /** Without `.pdf`. */
  readonly fileName: string;
  /** Makes the PDF; null (or `disabled`) while the screen's data loads. */
  readonly make: (() => Promise<MadePdf>) | null;
  readonly disabled?: boolean;
  readonly label?: string;
  readonly description?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button onClick={() => setOpen(true)} disabled={disabled || make === null}>
        <PrinterIcon />
        {label}
      </Button>
      {open && make !== null && (
        <PdfDialogBody title={title} fileName={fileName} make={make} description={description} />
      )}
    </Dialog>
  );
}

function PdfDialogBody({
  title,
  fileName,
  make,
  description,
}: {
  readonly title: string;
  readonly fileName: string;
  readonly make: () => Promise<MadePdf>;
  readonly description?: ReactNode;
}) {
  // Made once, when the dialog opens: the screen may load more while it is open.
  const [once] = useState(() => make);
  const pdf = usePdf(once, 0);
  const view = usePdfFrame(pdf);
  return (
    <DialogContent className="flex h-[calc(100dvh-2rem)] flex-col sm:max-w-[min(72rem,calc(100%-2rem))]">
      <DialogHeader className="pr-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <DialogTitle>{title}</DialogTitle>
          <div className="flex flex-wrap items-center gap-2">
            <DownloadPdf url={view.url} fileName={fileName} />
            <Button onClick={view.print} disabled={!view.ready}>
              <PrinterIcon />
              Print
            </Button>
          </div>
        </div>
        <DialogDescription className={description ? undefined : "sr-only"}>
          {description ??
            (pdf.status === "ready"
              ? `${pdf.pageCount} ${pdf.pageCount === 1 ? "page" : "pages"}`
              : "The PDF to print or download")}
        </DialogDescription>
      </DialogHeader>
      <div className="min-h-0 flex-1">
        <PdfFrame
          pdf={pdf}
          frame={view.frame}
          title={`${title} PDF`}
          onLoad={view.onLoad}
          className="h-full min-h-[20rem]"
        />
      </div>
    </DialogContent>
  );
}
