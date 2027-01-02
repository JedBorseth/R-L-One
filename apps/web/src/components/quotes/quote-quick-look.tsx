import type { LinkProps } from "@tanstack/react-router";
import { useCallback, useRef } from "react";
import { RecordNav } from "@/components/app/record-nav";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { preloadable } from "@/lib/preloadable";
import type { Neighbours } from "@/lib/record-list";

type QuoteLink = (quoteNo: number) => Pick<LinkProps, "to" | "search">;

export const LoadingQuote = () => (
  <>
    <SheetHeader className="border-b p-5">
      <SheetTitle>Quote</SheetTitle>
      <SheetDescription>Loading…</SheetDescription>
    </SheetHeader>
    <div className="space-y-4 p-5">
      <Skeleton className="h-28 w-full" />
      <Skeleton className="h-40 w-full" />
    </div>
  </>
);

/** Brings the quoting engine, for the board an approver reads: fetched once the list has drawn. */
const QuoteQuickLookBody = preloadable(
  () => import("./quote-quick-look-body").then((m) => m.QuoteQuickLookBody),
  LoadingQuote,
  true,
);

/**
 * A quote beside the quotes list, with its approval: the approver reads the author's note and
 * the margins, then approves it, sends it back or rejects it, and steps to the next one waiting
 * without leaving the list. Kept in the URL (`?quote=`), so it is a link.
 */
export function QuoteQuickLook({
  quoteNo,
  link,
  onNext,
  onClose,
}: {
  /** The quote that is open; undefined for none. */
  readonly quoteNo: number | undefined;
  /** The list with another quote open, for the steps to the one before and after. */
  readonly link: QuoteLink;
  /**
   * Opens the next quote once this one is answered. Given on the approval tab only, where the
   * list is quotes waiting; left out, the quote stays open.
   */
  readonly onNext?: ((quoteNo: number) => void) | undefined;
  readonly onClose: () => void;
}) {
  const neighbours = useRef<Neighbours | undefined>(undefined);
  const keepNeighbours = useCallback((at: Neighbours | undefined) => {
    neighbours.current = at;
  }, []);
  // Answered here, and maybe still on the list until it is read again.
  const done = useRef(new Set<string>());
  const answered = () => {
    done.current.add(String(quoteNo));
    // The last of the list: back to one skipped on the way, else stay on this one.
    const to = [neighbours.current?.next, neighbours.current?.previous].find(
      (n) => n !== undefined && !done.current.has(n),
    );
    if (to !== undefined) onNext?.(Number(to));
  };
  return (
    <Sheet open={quoteNo !== undefined} onOpenChange={(open) => !open && onClose()}>
      <SheetContent
        className="w-full gap-0 overflow-y-auto sm:max-w-2xl"
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        {quoteNo !== undefined && (
          <>
            {/* Outside the quote, so the steps stay put while the next one loads. */}
            <div className="absolute top-3 right-11">
              <RecordNav
                list="pageQuotes"
                current={String(quoteNo)}
                link={(next) => ({ ...link(Number(next)), replace: true, resetScroll: false })}
                onNeighbours={keepNeighbours}
              />
            </div>
            <QuoteQuickLookBody key={quoteNo} quoteNo={quoteNo} onAnswered={answered} />
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
