import type { Quote } from "@rl-one/domain";
import type { QuotingContext } from "@rl-one/domain/quoting";
import { Link } from "@tanstack/react-router";
import { DownloadIcon, PencilLineIcon } from "lucide-react";
import { type ReactNode, type RefObject, useId, useRef, useState } from "react";
import { DocumentSkeleton, PrintButton, PrintShell } from "@/components/print/print-page";
import { MarkSentButton, useDraftsToMark } from "@/components/quotes/mark-sent-button";

import { QUOTE_TERMS_ANCHOR } from "@/components/quotes/quote-terms";
import { quoteFileName } from "@/components/quotes/workflow/print-rules";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { useAccess } from "@/lib/access";
import { openedLater } from "@/lib/preloadable";
import { type QuotePdfState, useQuotePdf, useQuotePdfInput } from "./use-quote-pdf";

const MarkSentDialog = openedLater(() =>
  import("@/components/quotes/mark-sent-dialog").then((m) => m.MarkSentDialog),
);

/**
 * The customer's copy of one or more quotes on screen: the PDF, made in the browser, shown in
 * the browser's own PDF viewer, with Print (the PDF, not the page) and Download beside the
 * page's other actions. Printing and downloading give the same file the quote email attaches,
 * and either asks, once, whether a draft on it has gone to the customer.
 */
export function QuoteCustomerCopy({
  quotes,
  ctx,
  title,
  back,
  children,
}: {
  readonly quotes: ReadonlyArray<Quote>;
  readonly ctx: QuotingContext;
  readonly title: ReactNode;
  readonly back: ReactNode;
  /** Shown above the PDF (adding quotes). */
  readonly children?: ReactNode;
}) {
  const [usd, setUsd] = useState<boolean | null>(null);
  const input = useQuotePdfInput({ quotes, ctx, usd });
  const fileName = quoteFileName(quotes) ?? "Quotation";
  const pdf = useQuotePdf(input, fileName);
  const frame = useRef<HTMLIFrameElement>(null);
  // The URL the frame has finished loading: Print waits for the viewer, or it prints a blank.
  const [shown, setShown] = useState<string | null>(null);
  const url = pdf.status === "ready" ? pdf.url : null;
  const drafts = useDraftsToMark(quotes);
  const [marking, setMarking] = useState<"pressed" | "asked" | null>(null);
  const askedOnce = useRef(false);
  const askIfSent = () => {
    if (drafts.length === 0 || askedOnce.current) return;
    askedOnce.current = true;
    setMarking("asked");
  };
  return (
    <PrintShell
      fileName={fileName}
      title={title}
      back={back}
      actions={
        <>
          <MarkSentButton drafts={drafts} onClick={() => setMarking("pressed")} />
          <DownloadPdf url={url} fileName={fileName} onDownload={askIfSent} />
          <PrintButton
            disabled={url === null || shown !== url}
            print={() => url !== null && printFrame(frame.current, url)}
            onPrinted={askIfSent}
          />
        </>
      }
    >
      {children}
      {/* Off until the quote has loaded: the box shows the customer's currency only then. */}
      <CopyControls showUsd={input?.showUsd ?? false} loading={input === null} onShowUsd={setUsd} />
      <PdfFrame
        pdf={pdf}
        frame={frame}
        onLoad={() => {
          if (url !== null) setShown(url);
        }}
      />
      <MarkSentDialog
        drafts={drafts}
        asked={marking === "asked"}
        open={marking !== null}
        onOpenChange={(open) => !open && setMarking(null)}
      />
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
  onDownload,
}: {
  readonly url: string | null;
  readonly fileName: string;
  readonly onDownload: () => void;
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

/** Edit the terms (for whoever may), and show or hide the US$ prices. */
function CopyControls({
  showUsd,
  loading,
  onShowUsd,
}: {
  readonly showUsd: boolean;
  readonly loading: boolean;
  readonly onShowUsd: (show: boolean) => void;
}) {
  const usdId = useId();
  const access = useAccess();
  // Terms are quoting settings: offered to whoever may change them (and see the screen).
  const canEditTerms = access.canCall("updateQuotingSettings") && access.can("costs.view");
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      {canEditTerms ? (
        <Link
          to="/setup/quoting-rates"
          hash={QUOTE_TERMS_ANCHOR}
          className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1.5 text-sm underline-offset-4 hover:underline"
        >
          <PencilLineIcon className="size-3.5" />
          Edit terms and closing
        </Link>
      ) : (
        <span />
      )}
      <div className="flex items-center gap-2">
        <Checkbox
          id={usdId}
          checked={showUsd}
          disabled={loading}
          onCheckedChange={(v) => onShowUsd(v === true)}
        />
        <Label htmlFor={usdId} className="text-muted-foreground text-sm font-normal">
          Show US$ prices
        </Label>
      </div>
    </div>
  );
}

function PdfFrame({
  pdf,
  frame,
  onLoad,
}: {
  readonly pdf: QuotePdfState;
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
      title="Customer quotation PDF"
      onLoad={onLoad}
      className="bg-card shadow-card h-[calc(100dvh-14rem)] min-h-[32rem] w-full rounded-xl"
    />
  );
}
