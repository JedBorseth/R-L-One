import { DownloadIcon } from "lucide-react";
import { type ReactNode, type RefObject, useEffect, useRef, useState } from "react";
import { DocumentSkeleton, PrintButton } from "@/components/print/print-page";
import { Button } from "@/components/ui/button";

/**
 * A PDF made in the browser, on a print page: made again whenever what it prints changes,
 * shown in the browser's own PDF viewer, with Download PDF and Print (the PDF, not the page).
 * The quote has its own copy of this (components/quotes/pdf/quote-pdf-view.tsx); the other
 * documents use this one.
 *
 *     const pdf = useMadePdf(input, makeLettersPdf);
 *     const view = usePdfViewer(pdf, { fileName, title: "Price increase letters" });
 *     <PrintShell actions={<>{view.download}{view.print}</>}>{view.frame}</PrintShell>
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
 * The PDF `make` makes of `input`, made again whenever `input` changes (keep it memoised, and
 * `make` a module-level function), with a `blob:` URL to show, print and download it; the URL
 * is let go when a newer PDF replaces it or the page closes. "making" while `input` is null
 * (still loading).
 */
export function useMadePdf<I>(input: I | null, make: (input: I) => Promise<MadePdf>): PdfState {
  const [state, setState] = useState<PdfState>({ status: "making" });
  useEffect(() => {
    if (input === null) return;
    let live = true;
    let url: string | null = null;
    setState({ status: "making" });
    make(input).then(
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
    return () => {
      live = false;
      if (url !== null) URL.revokeObjectURL(url);
    };
  }, [input, make]);
  return input === null ? { status: "making" } : state;
}

/** How long Print waits for the viewer's load event before it opens up regardless. */
const SHOW_WAIT_MS = 2_000;

/**
 * What a print page shows of `pdf`: `download` and `print` for its actions, `frame` for its
 * body. Print waits until the viewer has shown the PDF, or it would print a blank; where the
 * frame never says it has loaded (headless Chromium shows no viewer), Print opens up after
 * SHOW_WAIT_MS anyway.
 */
export function usePdfViewer(
  pdf: PdfState,
  {
    fileName,
    title,
    printLabel,
  }: {
    /** The download's name, without ".pdf". */
    readonly fileName: string;
    /** What the frame is, for screen readers. */
    readonly title: string;
    readonly printLabel?: string;
  },
): { readonly download: ReactNode; readonly print: ReactNode; readonly frame: ReactNode } {
  const frame = useRef<HTMLIFrameElement>(null);
  const [shown, setShown] = useState<string | null>(null);
  const url = pdf.status === "ready" ? pdf.url : null;
  useEffect(() => {
    if (url === null) return;
    const wait = setTimeout(() => setShown(url), SHOW_WAIT_MS);
    return () => clearTimeout(wait);
  }, [url]);
  return {
    download: <DownloadPdfButton url={url} fileName={fileName} />,
    print: (
      <PrintButton
        disabled={url === null || shown !== url}
        print={() => url !== null && printPdfFrame(frame.current, url)}
        {...(printLabel === undefined ? {} : { label: printLabel })}
      />
    ),
    frame: (
      <PdfFrame
        pdf={pdf}
        frame={frame}
        title={title}
        onLoad={() => {
          if (url !== null) setShown(url);
        }}
      />
    ),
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

/** Download PDF: a link once the PDF is made, a disabled button until then. */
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

/** The PDF in the browser's viewer; a skeleton while it is made, the reason if it failed. */
export function PdfFrame({
  pdf,
  frame,
  title,
  onLoad,
}: {
  readonly pdf: PdfState;
  readonly frame: RefObject<HTMLIFrameElement | null>;
  readonly title: string;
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
