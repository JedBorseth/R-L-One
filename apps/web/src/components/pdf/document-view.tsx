import { DownloadIcon } from "lucide-react";
import { type ReactNode, type RefObject, useEffect, useRef, useState } from "react";
import { DocumentSkeleton, PrintButton, PrintShell } from "@/components/print/print-page";
import { Button } from "@/components/ui/button";

/**
 * A document's PDF on its print page, for any document made with the kit (kit/README.md): the
 * PDF, made in the browser, in the browser's own PDF viewer, with Download PDF and Print (the
 * PDF, not the page) after the page's other actions. `usePdf` makes it; `PdfView` shows it.
 * The quote has its own (quotes/pdf/quote-pdf-view.tsx).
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
 * The PDF of `input`, made with `make` again whenever `input` changes, with a `blob:` URL to
 * show, print and download it; the URL is let go when a newer PDF replaces it or the page
 * closes. Null `input` (still loading) makes nothing. `make` should `import()` the renderer, so
 * react-pdf loads only when a PDF is made, and must not change from render to render.
 */
export function usePdf<I>(input: I | null, make: (input: I) => Promise<MadePdf>): PdfState {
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

/**
 * The print page of a PDF: the title and back link, `actions` then Download PDF and Print, then
 * `children` (notes, controls) above the PDF.
 */
export function PdfView({
  pdf,
  fileName,
  title,
  back,
  actions,
  frameTitle,
  instead,
  children,
}: {
  readonly pdf: PdfState;
  /** The download's name, without `.pdf`, and the tab's title. */
  readonly fileName: string;
  readonly title: ReactNode;
  readonly back: ReactNode;
  readonly actions?: ReactNode;
  /** What the frame is, for screen readers ("Order acknowledgement PDF"). */
  readonly frameTitle: string;
  /**
   * Shown where the PDF would be, when there is none to make (nothing found, or it couldn't be
   * loaded). The same view as with a PDF, so a form among the `children` keeps what is typed.
   */
  readonly instead?: ReactNode;
  readonly children?: ReactNode;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  // The URL the frame has finished loading: Print waits for the viewer, or it prints a blank.
  const [shown, setShown] = useState<string | null>(null);
  const url = pdf.status === "ready" ? pdf.url : null;
  return (
    <PrintShell
      fileName={fileName}
      title={title}
      back={back}
      actions={
        instead ? undefined : (
          <>
            {actions}
            <DownloadPdf url={url} fileName={fileName} />
            <PrintButton
              disabled={url === null || shown !== url}
              print={() => url !== null && printFrame(frame.current, url)}
            />
          </>
        )
      }
    >
      {children}
      {instead ?? (
        <PdfFrame
          pdf={pdf}
          frame={frame}
          title={frameTitle}
          onLoad={() => {
            if (url !== null) setShown(url);
          }}
        />
      )}
    </PrintShell>
  );
}

/**
 * Prints the PDF in `frame` through the browser's PDF viewer; where the browser won't print a
 * frame (or shows no viewer), the PDF opens in a tab of its own to print from there.
 */
const printFrame = (frame: HTMLIFrameElement | null, url: string) => {
  try {
    const view = frame?.contentWindow;
    if (!view) throw new Error("No PDF viewer");
    view.focus();
    view.print();
  } catch {
    window.open(url, "_blank", "noopener");
  }
};

function DownloadPdf({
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

function PdfFrame({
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
