import { type Quote, WIN_RATINGS, type WinRatingPct } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import { BellRingIcon } from "lucide-react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { formatDate } from "@/lib/format";
import { inToast } from "@/lib/in-toast";
import { useSave } from "@/lib/use-save";
import { quoteKeys, rateQuoteMutation } from "@/rpc/quotes";

const NOT_RATED = "none";

/** "75%", or null for an unrated quote. */
export const formatWinRating = (pct: number | null) => (pct === null ? null : `${pct}%`);

/**
 * The chance of winning a draft or sent quote (go-live questionnaire S4), in OrderlineBOX's
 * CRM rating steps. It is set on its own, so a sent quote's prices stay locked.
 */
export function WinRatingSelect({
  quote,
  onRated,
}: {
  readonly quote: Quote;
  readonly onRated: (quote: Quote) => void;
}) {
  const rate = useSave(
    rateQuoteMutation,
    quoteKeys(quote.quoteNo),
    inToast("Couldn't save the win chance"),
  );
  const change = async (value: string) => {
    const winRatingPct = value === NOT_RATED ? null : (Number(value) as WinRatingPct);
    const saved = await rate.run({ quoteNo: quote.quoteNo, winRatingPct });
    if (saved) onRated(saved.value);
  };

  return (
    <Select
      value={quote.winRatingPct === null ? NOT_RATED : String(quote.winRatingPct)}
      onValueChange={(v) => void change(v)}
      disabled={rate.busy}
    >
      <SelectTrigger size="sm" className="h-7 gap-1 text-xs" aria-label="Win chance">
        <span className="text-muted-foreground">Win chance</span>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={NOT_RATED}>Not rated</SelectItem>
        {WIN_RATINGS.map((pct) => (
          <SelectItem key={pct} value={String(pct)}>
            {pct}%
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** The open follow-up CRM task raised when the quote was sent. */
export function FollowUpNote({ quote }: { readonly quote: Quote }) {
  const f = quote.followUp;
  if (f === null) return null;
  return (
    <span className="inline-flex items-center gap-1.5">
      <BellRingIcon className="size-3.5 shrink-0" />
      <span>
        Follow-up due {formatDate(f.dueOn)}
        {f.assignedTo ? ` for ${f.assignedTo}` : ""} (
        <Link
          to="/crm"
          search={f.assignedTo ? { assignedTo: f.assignedTo } : { whose: "everyone" }}
          className="font-medium underline"
        >
          CRM
        </Link>
        ).
      </span>
    </span>
  );
}
