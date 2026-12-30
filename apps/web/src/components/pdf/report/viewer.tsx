import { PrinterIcon } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import {
  DownloadPdf,
  type MadePdf,
  PdfFrame,
  printFrame,
  useMadePdf,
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
 * A report's or list's Print button: opens the PDF of what the screen shows in a dialog, with
 * Download PDF and Print (the PDF, not the page), the PDF in the browser's own viewer. Built
 * from the parts of pdf-view.tsx, which a list with a print page of its own uses whole
 * (`PdfPrintPage`).
 *
 * `make` makes the document; the caller keeps it behind `import()` so react-pdf stays out of
 * every page's bundle until a PDF is asked for.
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

/** `useMadePdf`'s maker: the dialog hands it the function to call. */
const callMake = (make: () => Promise<MadePdf>) => make();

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
  const pdf = useMadePdf(once, callMake);
  const frame = useRef<HTMLIFrameElement>(null);
  // The URL the frame has finished loading: Print waits for the viewer, or it prints a blank.
  const [shown, setShown] = useState<string | null>(null);
  const url = pdf.status === "ready" ? pdf.url : null;
  return (
    <DialogContent className="flex h-[calc(100dvh-2rem)] flex-col sm:max-w-[min(72rem,calc(100%-2rem))]">
      <DialogHeader className="pr-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <DialogTitle>{title}</DialogTitle>
          <div className="flex flex-wrap items-center gap-2">
            <DownloadPdf url={url} fileName={fileName} />
            <Button
              onClick={() => url !== null && printFrame(frame.current, url)}
              disabled={url === null || shown !== url}
            >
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
          frame={frame}
          title={`${title} PDF`}
          onLoad={() => {
            if (url !== null) setShown(url);
          }}
          className="h-full min-h-[20rem]"
        />
      </div>
    </DialogContent>
  );
}
