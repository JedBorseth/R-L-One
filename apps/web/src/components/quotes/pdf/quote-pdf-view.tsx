import type { Quote } from "@rl-one/domain";
import type { QuotingContext } from "@rl-one/domain/quoting";
import { Link } from "@tanstack/react-router";
import { PencilLineIcon } from "lucide-react";
import { type ReactNode, useCallback, useId, useRef, useState } from "react";
import { PdfView, useMadePdf } from "@/components/pdf/pdf-view";
import { MarkSentButton, useDraftsToMark } from "@/components/quotes/mark-sent-button";
import { QUOTE_TERMS_ANCHOR } from "@/components/quotes/quote-terms";
import { quoteFileName } from "@/components/quotes/workflow/print-rules";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { useAccess } from "@/lib/access";
import { openedLater } from "@/lib/preloadable";
import type { QuotePdfInput } from "./quote-pdf-data";
import { makeQuotePdf, useQuotePdfInput } from "./use-quote-pdf";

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
  const make = useCallback((of: QuotePdfInput) => makeQuotePdf(of, fileName), [fileName]);
  const pdf = useMadePdf(input, make);
  const drafts = useDraftsToMark(quotes);
  const [marking, setMarking] = useState<"pressed" | "asked" | null>(null);
  const askedOnce = useRef(false);
  const askIfSent = () => {
    if (drafts.length === 0 || askedOnce.current) return;
    askedOnce.current = true;
    setMarking("asked");
  };
  return (
    <PdfView
      pdf={pdf}
      fileName={fileName}
      frameTitle="Customer quotation PDF"
      title={title}
      back={back}
      actions={<MarkSentButton drafts={drafts} onClick={() => setMarking("pressed")} />}
      onDownload={askIfSent}
      onPrinted={askIfSent}
    >
      {children}
      {/* Off until the quote has loaded: the box shows the customer's currency only then. */}
      <CopyControls showUsd={input?.showUsd ?? false} loading={input === null} onShowUsd={setUsd} />
      <MarkSentDialog
        drafts={drafts}
        asked={marking === "asked"}
        open={marking !== null}
        onOpenChange={(open) => !open && setMarking(null)}
      />
    </PdfView>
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
