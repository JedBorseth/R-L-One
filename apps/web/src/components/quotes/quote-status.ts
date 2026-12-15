import type { QuoteStatus } from "@rl-one/domain";
import type { Tone } from "@/components/app/page";

/**
 * How a quote's status reads and looks. On its own so `components/status-badge.tsx` can use
 * it without loading the quoting engines `editor/badges.tsx` needs.
 */

export const quoteStatusLabel: Record<QuoteStatus, string> = {
  draft: "Draft",
  sent: "Sent",
  won: "Won",
  lost: "Lost",
};

export const quoteStatusTone: Record<QuoteStatus, Tone> = {
  draft: "neutral",
  sent: "info",
  won: "success",
  lost: "serious",
};
