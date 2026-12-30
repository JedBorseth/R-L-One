import { DownloadIcon } from "lucide-react";
import { type RefObject, useEffect, useRef, useState } from "react";
import { DocumentSkeleton } from "@/components/print/print-page";
import { Button } from "@/components/ui/button";

/**
 * Showing a PDF made in the browser on a print page: the PDF made again whenever what it
 * prints changes (`usePdf`), shown in the browser's own PDF viewer (`PdfFrame`), with Print
 * (the PDF, not the page: `usePdfFrame`) and Download (`DownloadPdf`). The quote's view
 * (components/quotes/pdf/quote-pdf-view.tsx) works the same way.
 *
 * This module holds no react-pdf: a page passes `make`, which `import()`s the renderer, so
 * react-pdf loads only when a PDF is made.
 */

/** A made PDF: its bytes and how many pages it took. */
export interface PdfMade {
  readonly blob: Blob;
  readonly pageCount: number;
}

export type PdfState =
  | { readonly status: "making" }
  | ({ readonly status: "ready"; readonly url: string } & PdfMade)
  | { readonly status: "failed"; readonly message: string };

/** How long `usePdf` waits for what the PDF prints to stop changing before it makes one. */
const MAKE_DELAY_MS = 150;

/**
 * The PDF `make` makes, made again whenever `make` changes (memoise it on what it prints),
 * with a `blob:` URL to show, print and download it; the URL is let go when a newer PDF
 * replaces it or the page closes. Null `make`: not ready to make one yet.
 */
export function usePdf(make: (() => Promise<PdfMade>) | null): PdfState {
  const [state, setState] = useState<PdfState>({ status: "making" });
  useEffect(() => {
    if (make === null) return;
    let live = true;
    let url: string | null = null;
    setState({ status: "making" });
    const run = () =>
      make().then(
        (made) => {
          if (!live) return;
          url = URL.createObjectURL(made.blob);
          setState({ status: "ready", url, ...made });
        },
        (error: unknown) => {
          if (live) {
            setState({
              status: "failed",
              message: error instanceof Error ? error.message : String(error),
            });
          }
        },
      );
    // A moment's pause first: typing a number into a box makes one PDF, not one a keystroke.
    const timer = setTimeout(() => void run(), MAKE_DELAY_MS);
    return () => {
      live = false;
      clearTimeout(timer);
      if (url !== null) URL.revokeObjectURL(url);
    };
  }, [make]);
  return make === null ? { status: "making" } : state;
}

/** How long a frame may take to show a made PDF before Print stops waiting for it. */
const FRAME_WAIT_MS = 3000;

/**
 * The frame a PDF is shown in, and printing it. `ready` once the frame has loaded the PDF now
 * made (Print waits for the viewer, or it prints a blank), or once it has had a few seconds
 * to: a browser with no PDF viewer never says it loaded, and Print then opens the PDF in a tab
 * of its own.
 */
export function usePdfFrame(pdf: PdfState) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [shown, setShown] = useState<string | null>(null);
  const [waited, setWaited] = useState<string | null>(null);
  const url = pdf.status === "ready" ? pdf.url : null;
  useEffect(() => {
    if (url === null) return;
    const timer = setTimeout(() => setWaited(url), FRAME_WAIT_MS);
    return () => clearTimeout(timer);
  }, [url]);
  return {
    frame,
    url,
    ready: url !== null && (shown === url || waited === url),
    onLoad: () => {
      if (url !== null) setShown(url);
    },
    print: () => {
      if (url === null) return;
      if (shown === url) printPdfFrame(frame.current, url);
      else window.open(url, "_blank", "noopener");
    },
  };
}

/**
 * Prints the PDF in `frame` through the browser's PDF viewer; where the browser won't print a
 * frame (or shows no viewer), the PDF opens in a tab of its own to print from there.
 */
export const printPdfFrame = (frame: HTMLIFrameElement | null, url: string) => {
  try {
    const view = frame?.contentWindow;
    if (!view) throw new Error("No PDF viewer");
    view.focus();
    view.print();
  } catch {
    window.open(url, "_blank", "noopener");
  }
};

/** Download PDF: a link to the made PDF, off until it is made. */
export function DownloadPdf({
  url,
  fileName,
}: {
  readonly url: string | null;
  /** Without `.pdf`. */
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

/** The PDF in the browser's viewer; a skeleton while it is made, the reason if it failed. */
export function PdfFrame({
  pdf,
  frame,
  onLoad,
  title,
}: {
  readonly pdf: PdfState;
  readonly frame: RefObject<HTMLIFrameElement | null>;
  readonly onLoad: () => void;
  /** What the frame is, for screen readers ("Job sheet PDF"). */
  readonly title: string;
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
      className="bg-card shadow-card h-[calc(100dvh-14rem)] min-h-[32rem] w-full rounded-xl"
    />
  );
}
