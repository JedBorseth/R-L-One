import { DownloadIcon } from "lucide-react";
import { type ReactNode, type RefObject, useEffect, useRef, useState } from "react";
import { DocumentSkeleton, PrintButton, PrintShell } from "@/components/print/print-page";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * A document's print page when the document is a PDF made in the browser (kit/README.md):
 * the PDF in the browser's own viewer, with Download PDF and Print (the PDF, not the page)
 * beside the page's other actions. `useMadePdf` makes the PDF; `PdfPrintPage` shows it. The
 * quote has its own (quotes/pdf/quote-pdf-view.tsx); the transport paperwork and the printed
 * lists use this one, and a report's Print dialog (pdf/report/viewer.tsx) its parts.
 */

/** A made PDF: its bytes and how many pages it took. */
export interface MadePdf {
  readonly blob: Blob;
  readonly pageCount: number;
}

export type PdfState =
  | { readonly status: "making" }
  | ({ readonly status: "ready"; readonly url: string } & MadePdf)
  | { readonly status: "failed"; readonly message: string };

/**
 * The PDF `make` makes of `input`, made again whenever `input` changes (null: still loading),
 * with a `blob:` URL to show, print and download it; the URL is let go when a newer PDF
 * replaces it or the page closes. Until the PDF of the current `input` is made the state is
 * "making", never the last input's PDF, so Download never hands over an out-of-date file.
 * `make` must not change between renders (a module-level function).
 */
export function useMadePdf<I>(input: I | null, make: (input: I) => Promise<MadePdf>): PdfState {
  const [made, setMade] = useState<{ readonly input: I; readonly state: PdfState } | null>(null);
  useEffect(() => {
    if (input === null) return;
    let live = true;
    let url: string | null = null;
    make(input).then(
      (pdf) => {
        if (!live) return;
        url = URL.createObjectURL(pdf.blob);
        setMade({ input, state: { status: "ready", url, ...pdf } });
      },
      (error: unknown) => {
        if (live) {
          const message = error instanceof Error ? error.message : String(error);
          setMade({ input, state: { status: "failed", message } });
        }
      },
    );
    return () => {
      live = false;
      if (url !== null) URL.revokeObjectURL(url);
    };
  }, [input, make]);
  return input !== null && made?.input === input ? made.state : { status: "making" };
}

/** How long Print waits for the frame to say it loaded the PDF before turning on anyway. */
const FRAME_WAIT_MS = 3000;

/**
 * Whether Print may print the PDF at `url`: once the frame has loaded it (Print waits for the
 * viewer, or it prints a blank), or once it has had a few seconds to, since a browser with no
 * PDF viewer never says it loaded. `print` prints the frame when it loaded, else opens the PDF
 * in a tab of its own.
 */
export function useFramePrint(frame: RefObject<HTMLIFrameElement | null>, url: string | null) {
  const [shown, setShown] = useState<string | null>(null);
  const [waited, setWaited] = useState<string | null>(null);
  useEffect(() => {
    if (url === null) return;
    const timer = setTimeout(() => setWaited(url), FRAME_WAIT_MS);
    return () => clearTimeout(timer);
  }, [url]);
  return {
    ready: url !== null && (shown === url || waited === url),
    onLoad: () => {
      if (url !== null) setShown(url);
    },
    print: () => {
      if (url === null) return;
      if (shown === url) printFrame(frame.current, url);
      else window.open(url, "_blank", "noopener");
    },
  };
}

/** A print page that shows a PDF and prints or downloads it. */
export function PdfPrintPage({
  pdf,
  title,
  back,
  fileName,
  frameTitle,
  actions,
  children,
}: {
  readonly pdf: PdfState;
  readonly title: ReactNode;
  readonly back: ReactNode;
  /** The download's name, without `.pdf`. */
  readonly fileName: string;
  /** What the PDF frame is called, for screen readers. */
  readonly frameTitle: string;
  /** Actions before Download and Print. */
  readonly actions?: ReactNode;
  /** Shown above the PDF. */
  readonly children?: ReactNode;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const url = pdf.status === "ready" ? pdf.url : null;
  const printing = useFramePrint(frame, url);
  return (
    <PrintShell
      fileName={fileName}
      title={title}
      back={back}
      actions={
        <>
          {actions}
          <DownloadPdf url={url} fileName={fileName} />
          <PrintButton disabled={!printing.ready} print={printing.print} />
        </>
      }
    >
      {children}
      <PdfFrame pdf={pdf} frame={frame} title={frameTitle} onLoad={printing.onLoad} />
    </PrintShell>
  );
}

/**
 * Prints the PDF in `frame` through the browser's PDF viewer; where the browser won't print a
 * frame (or shows no viewer), the PDF opens in a tab of its own to print from there.
 */
export const printFrame = (frame: HTMLIFrameElement | null, url: string) => {
  try {
    const view = frame?.contentWindow;
    if (!view) throw new Error("No PDF viewer");
    view.focus();
    view.print();
  } catch {
    window.open(url, "_blank", "noopener");
  }
};

export function DownloadPdf({
  url,
  fileName,
}: {
  readonly url: string | null;
  readonly fileName: string;
}) {
  const label = (
    <>
      <DownloadIcon />
      Download PDF
    </>
  );
  return url === null ? (
    <Button variant="outline" disabled>
      {label}
    </Button>
  ) : (
    <Button variant="outline" asChild>
      <a href={url} download={`${fileName}.pdf`}>
        {label}
      </a>
    </Button>
  );
}

export function PdfFrame({
  pdf,
  frame,
  title,
  onLoad,
  className = "h-[calc(100dvh-14rem)] min-h-[32rem]",
}: {
  readonly pdf: PdfState;
  readonly frame: RefObject<HTMLIFrameElement | null>;
  readonly title: string;
  readonly onLoad: () => void;
  /** The frame's height. */
  readonly className?: string;
}) {
  if (pdf.status === "failed") {
    return (
      <div className="bg-card shadow-card rounded-xl p-5">
        <h2 className="text-sm font-semibold">Couldn't make the PDF</h2>
        <p className="text-critical-ink bg-critical-soft mt-3 rounded-md px-3 py-2 text-sm">
          {pdf.message}. Reload the page to try again.
        </p>
      </div>
    );
  }
  if (pdf.status === "making") {
    return (
      <div role="status" aria-busy="true" aria-label="Making the PDF">
        <DocumentSkeleton />
      </div>
    );
  }
  return (
    <iframe
      ref={frame}
      key={pdf.url}
      src={pdf.url}
      title={title}
      onLoad={onLoad}
      className={cn("bg-card shadow-card w-full rounded-xl", className)}
    />
  );
}
