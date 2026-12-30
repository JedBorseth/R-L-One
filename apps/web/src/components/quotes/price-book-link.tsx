import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useAccess } from "@/lib/access";

const quiet =
  "decoration-muted-foreground/50 underline underline-offset-2 hover:decoration-current";

/**
 * The supplier price book that priced a quote's board, at the grade's row when one is given.
 * It opens in its own tab, as the quote may have changes not saved. Plain text for staff who
 * can't see supplier prices (`costs.view`), and for a board no book prices.
 */
export function PriceBookLink({
  book,
  grade,
  children,
}: {
  readonly book: string | null;
  readonly grade?: string | undefined;
  readonly children: ReactNode;
}) {
  if (!useAccess().can("costs.view") || !book) return children;
  return (
    <Link
      to="/setup/board-prices"
      search={{ book, ...(grade ? { grade } : {}) }}
      target="_blank"
      title="Open this price book"
      className={quiet}
    >
      {children}
    </Link>
  );
}

/**
 * Where a roll-stock quote's prices are kept: the $/ton or $/MSF on Quoting rates and the grade
 * on Roll grades, each for staff who may open it.
 */
export function RollPriceLinks({ rates }: { readonly rates: string }) {
  const access = useAccess();
  if (!access.can("setup.view")) return null;
  return (
    <p className="text-muted-foreground flex flex-wrap gap-x-3 text-xs">
      {access.can("costs.view") && (
        <Link to="/setup/quoting-rates" target="_blank" className={quiet}>
          {rates}
        </Link>
      )}
      <Link to="/setup/roll-grades" target="_blank" className={quiet}>
        Roll grades
      </Link>
    </p>
  );
}
