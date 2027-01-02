import { DownloadIcon } from "lucide-react";
import { type ReactNode, type RefObject, useEffect, useRef, useState } from "react";
import { DocumentSkeleton, PrintButton, PrintShell } from "@/components/print/print-page";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * A PDF made in the browser, on its page: `useMadePdf` makes it, `PdfView` is a whole print page of
 * it in the browser's own PDF viewer, with Download PDF and Print (the PDF, not the page), and
 * `usePdfViewer` those three parts for a page of its own shape. No react-pdf here: it loads with
 * the maker (kit/maker.ts) when a PDF is made.
 */

/** A made PDF: its bytes and how many pages it took. */
export interface MadePdf {
  readonly blob: Blob;
  readonly pageCount: number;
  /** What was left out of it, each a sentence to show above it. */
  readonly leftOut?: ReadonlyArray<string>;
}

export type PdfState =
  | { readonly status: "making" }
  | ({ readonly status: "ready"; readonly url: string } & MadePdf)
  | { readonly status: "failed"; readonly message: string };

/**
 * The PDF `make` makes of `input` (null: still loading), made again whenever `input` changes (keep
 * it memoised, and `make` the same function), with a `blob:` URL that is let go when a newer PDF
 * replaces it or the page closes. An earlier input's PDF is never handed back as ready, so nothing
 * prints or downloads an out-of-date file.
 */
export function useMadePdf<I>(
  input: I | null,
  make: (input: I) => Promise<MadePdf>,
  delayMs = 0,
): PdfState {
  const [made, setMade] = useState<{ readonly input: I; readonly state: PdfState } | null>(null);
  useEffect(() => {
    if (input === null) return;
    let live = true;
    let url: string | null = null;
    setMade(null);
    const run = () =>
      make(input).then(
        (pdf) => {
          if (!live) return;
          url = URL.createObjectURL(pdf.blob);
          setMade({ input, state: { status: "ready", url, ...pdf } });
        },
        (error: unknown) => {
          if (!live) return;
          const message = error instanceof Error ? error.message : String(error);
          setMade({ input, state: { status: "failed", message } });
        },
      );
    const timer = delayMs > 0 ? setTimeout(run, delayMs) : void run();
    return () => {
      live = false;
      clearTimeout(timer);
      if (url !== null) URL.revokeObjectURL(url);
    };
  }, [input, make, delayMs]);
  return input !== null && made?.input === input ? made.state : { status: "making" };
}

const call = (make: () => Promise<MadePdf>) => make();

/**
 * The PDF `make` makes, made again whenever `make` changes (null: not ready to make one). A moment's
 * pause first: typing a number into a box makes one PDF, not one a keystroke.
 */
export const usePdf = (make: (() => Promise<MadePdf>) | null, delayMs = 150) =>
  useMadePdf(make, call, delayMs);

interface Waiting {
  /**
   * How long Print waits for the viewer to say it has shown the PDF (before that it prints a blank):
   * a browser with no PDF viewer never says so. Null waits for it however long it takes.
   */
  readonly waitMs?: number | null;
  /** Print opens the PDF in a tab of its own when the viewer never said it had shown it. */
  readonly orTab?: boolean;
}

/** The frame a PDF is shown in (`frame` and `onLoad` go to `PdfFrame`), and printing it. */
export function usePdfFrame(pdf: PdfState, { waitMs = 3000, orTab = true }: Waiting = {}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [shown, setShown] = useState<string | null>(null);
  const [waited, setWaited] = useState<string | null>(null);
  const url = pdf.status === "ready" ? pdf.url : null;
  useEffect(() => {
    if (url === null || waitMs === null) return;
    const timer = setTimeout(() => setWaited(url), waitMs);
    return () => clearTimeout(timer);
  }, [url, waitMs]);
  return {
    frame,
    url,
    ready: url !== null && (shown === url || waited === url),
    onLoad: () => {
      if (url !== null) setShown(url);
    },
    print: () => {
      if (url === null) return;
      try {
        const view = frame.current?.contentWindow;
        if (!view || (orTab && shown !== url)) throw new Error("No PDF viewer");
        view.focus();
        view.print();
      } catch {
        // Nor will every browser print a frame: the PDF prints from a tab of its own.
        window.open(url, "_blank", "noopener");
      }
    },
  };
}

interface ViewerOptions extends Waiting {
  /** The download's name, without `.pdf`. */
  readonly fileName: string;
  /** What the frame is, for screen readers ("BOL 30001 PDF"). */
  readonly title: string;
  readonly printLabel?: string | undefined;
  /** Before printing. */
  readonly onPrint?: (() => void | Promise<void>) | undefined;
  /** Once the print dialog has closed. */
  readonly onPrinted?: (() => void) | undefined;
  readonly onDownload?: (() => void) | undefined;
}

/** What a print page shows of `pdf`: `download` and `print` for its actions, `frame` for its body. */
export function usePdfViewer(
  pdf: PdfState,
  {
    fileName,
    title,
    printLabel,
    onPrint,
    onPrinted,
    onDownload,
    waitMs = 2000,
    orTab = false,
  }: ViewerOptions,
) {
  const view = usePdfFrame(pdf, { waitMs, orTab });
  return {
    download: <DownloadPdf url={view.url} fileName={fileName} onDownload={onDownload} />,
    print: (
      <PrintButton
        disabled={!view.ready}
        print={view.print}
        label={printLabel}
        onPrint={onPrint}
        onPrinted={onPrinted}
      />
    ),
    frame: <PdfFrame pdf={pdf} frame={view.frame} title={title} onLoad={view.onLoad} />,
  };
}

interface PdfViewProps extends Omit<ViewerOptions, "title"> {
  readonly pdf: PdfState;
  readonly title: ReactNode;
  readonly back: ReactNode;
  readonly frameTitle: string;
  /** Actions before Download and Print. */
  readonly actions?: ReactNode;
  /**
   * Shown where the PDF would be, when there is none to make. The same view as with a PDF, so a
   * form among the `children` keeps what is typed.
   */
  readonly instead?: ReactNode;
  /** Shown above the PDF. */
  readonly children?: ReactNode;
}

/** A print page that shows a PDF and prints or downloads it. Its tab is named as the download. */
export function PdfView({
  pdf,
  title,
  back,
  frameTitle,
  actions,
  instead,
  children,
  waitMs = null,
  ...viewer
}: PdfViewProps) {
  const view = usePdfViewer(pdf, { ...viewer, title: frameTitle, waitMs });
  return (
    <PrintShell
      fileName={viewer.fileName}
      title={title}
      back={back}
      actions={
        instead ? undefined : (
          <>
            {actions}
            {view.download}
            {view.print}
          </>
        )
      }
    >
      {children}
      {instead ?? view.frame}
    </PrintShell>
  );
}

/** A `PdfView` that prints in a browser without a PDF viewer too. */
export const PdfPrintPage = (props: PdfViewProps) => <PdfView waitMs={3000} orTab {...props} />;

/** A link to the made PDF; a greyed-out button until it is made. */
export function DownloadPdf({
  url,
  fileName,
  onDownload,
}: {
  readonly url: string | null;
  readonly fileName: string;
  readonly onDownload?: (() => void) | undefined;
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
      <a href={url} download={`${fileName}.pdf`} onClick={onDownload}>
        {label}
      </a>
    </Button>
  );
}

/** The PDF in the browser's viewer; a skeleton while it is made, and why when it can't be. */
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
