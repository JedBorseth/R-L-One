import type { Quote } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import { ChevronDownIcon, ChevronsUpDownIcon } from "lucide-react";
import { useEffect, useState } from "react";
import {
  forgetRecord,
  RECENT_QUOTES,
  type RecentRecord,
  readRecents,
  rememberRecord,
} from "@/components/app/recent-records";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

/** The other quotes this user opened last, newest first. */
const others = (userId: string, quoteNo: number): ReadonlyArray<RecentRecord> =>
  readRecents(userId, RECENT_QUOTES).filter((r) => r.key !== String(quoteNo));

/** Takes a deleted quote off the list. */
export const forgetQuote = (userId: string, quoteNo: number) =>
  forgetRecord(userId, { kind: "quote", key: String(quoteNo) }, RECENT_QUOTES);

/**
 * Remembers this quote and offers the last others opened, so going back and forth between
 * quotes skips the list. Nothing shows until there is another to go to.
 */
export function RecentQuotes({
  quote,
  userId,
  iconOnly = false,
}: {
  readonly quote: Pick<Quote, "quoteNo" | "reference" | "customerName" | "title" | "description">;
  readonly userId: string;
  /** For beside the quote's number, where the words would wrap the header onto another line. */
  readonly iconOnly?: boolean;
}) {
  const { quoteNo, reference, customerName, title, description } = quote;
  const [recents, setRecents] = useState(() => others(userId, quoteNo));
  const about = title || description;
  useEffect(() => {
    rememberRecord(
      userId,
      {
        kind: "quote",
        key: String(quoteNo),
        number: reference,
        title: customerName ?? "No customer yet",
        subtitle: about,
        accountCode: null,
      },
      RECENT_QUOTES,
    );
  }, [userId, quoteNo, reference, customerName, about]);

  if (recents.length === 0) return null;
  return (
    // Another tab may have opened quotes since, so the list is read again as it opens.
    <DropdownMenu onOpenChange={(open) => open && setRecents(others(userId, quoteNo))}>
      <DropdownMenuTrigger asChild>
        {iconOnly ? (
          <Button
            variant="ghost"
            size="icon-sm"
            className="text-muted-foreground"
            aria-label="Recent quotes"
            title="Recent quotes"
          >
            <ChevronsUpDownIcon />
          </Button>
        ) : (
          <Button variant="ghost" size="sm" className="text-muted-foreground">
            Recent quotes
            <ChevronDownIcon />
          </Button>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-80">
        <DropdownMenuLabel>Quotes you opened last</DropdownMenuLabel>
        {recents.map((r) => (
          <DropdownMenuItem key={r.key} asChild>
            <Link to="/quotes/$quoteNo" params={{ quoteNo: r.key }}>
              <span className="grid min-w-0 flex-1">
                <span className="flex items-baseline gap-2">
                  <span className="font-mono text-xs font-medium">{r.number}</span>
                  <span className="truncate">{r.title}</span>
                </span>
                {r.subtitle && (
                  <span className="text-muted-foreground truncate text-xs">{r.subtitle}</span>
                )}
              </span>
            </Link>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
