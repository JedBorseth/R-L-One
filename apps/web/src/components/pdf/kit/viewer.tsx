import { DownloadIcon } from "lucide-react";
import { type RefObject, useEffect, useRef, useState } from "react";
import { DocumentSkeleton } from "@/components/print/print-page";
import { Button } from "@/components/ui/button";

/**
 * A PDF on a print page, in the browser: made from the page's data (`usePdf`), shown in the
 * browser's own PDF viewer (`PdfFrame`), saved (`DownloadPdfButton`) and printed (`usePdfPrint`
 * with the page's `PrintButton`). The quote's copy (components/quotes/pdf/quote-pdf-view.tsx)
 * works the same way. React only: react-pdf itself stays behind the `make` the page passes,
 * which should `import()` it.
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

/**
 * The PDF `make` makes of `input`, made again whenever `input` changes (keep it the same object
 * until the data changes: `useMemo`), with a `blob:` URL to show, print and download it. The URL
 * is let go when a newer PDF replaces it or the page closes. Null input (still loading) is
 * "making". The PDF of an earlier input is never handed back as ready, so nothing prints or
 * downloads a PDF the page has moved on from. `make` must not change between renders.
 */
export function usePdf<I>(input: I | null, make: (input: I) => Promise<PdfMade>): PdfState {
  const [made, setMade] = useState<{ readonly for: I; readonly state: PdfState } | null>(null);
  useEffect(() => {
    if (input === null) return;
    let live = true;
    let url: string | null = null;
    make(input).then(
      (pdf) => {
        if (!live) return;
        url = URL.createObjectURL(pdf.blob);
        setMade({ for: input, state: { status: "ready", url, ...pdf } });
      },
      (error: unknown) => {
        if (!live) return;
        const message = error instanceof Error ? error.message : String(error);
        setMade({ for: input, state: { status: "failed", message } });
      },
    );
    return () => {
      live = false;
      if (url !== null) URL.revokeObjectURL(url);
    };
  }, [input, make]);
  return input !== null && made !== null && made.for === input ? made.state : { status: "making" };
}

/**
 * How long Print waits for the viewer to say it has shown the PDF before it is offered anyway:
 * a browser with no PDF viewer (a headless one) never says so.
 */
const VIEWER_GRACE_MS = 3000;

/**
 * Printing the PDF shown in a `PdfFrame`: give `frame` and `onLoad` to the frame, and `print` to
 * the page's `PrintButton`, greyed out until `ready`. Print waits for the viewer to have the PDF
 * (or it prints a blank page), or for `VIEWER_GRACE_MS` in a browser that shows no viewer.
 */
export function usePdfPrint(url: string | null) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [shown, setShown] = useState<string | null>(null);
  const [waited, setWaited] = useState<string | null>(null);
  useEffect(() => {
    if (url === null) return;
    const timer = setTimeout(() => setWaited(url), VIEWER_GRACE_MS);
    return () => clearTimeout(timer);
  }, [url]);
  return {
    frame,
    onLoad: () => {
      if (url !== null) setShown(url);
    },
    ready: url !== null && (shown === url || waited === url),
    print: () => {
      if (url !== null) printPdfFrame(frame.current, url);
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

/** Saves the PDF as `<fileName>.pdf`; greyed out while it is made. */
export function DownloadPdfButton({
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

/** The PDF in the browser's viewer; a skeleton while it is made, and why when it can't be. */
export function PdfFrame({
  pdf,
  title,
  frame,
  onLoad,
}: {
  readonly pdf: PdfState;
  /** What the frame is, for screen readers ("BOL 30001 PDF"). */
  readonly title: string;
  readonly frame: RefObject<HTMLIFrameElement | null>;
  readonly onLoad: () => void;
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
