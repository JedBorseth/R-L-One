import type { Quote, RequoteReason } from "@rl-one/domain";
import { todayIso } from "@/lib/format";

/**
 * The reason a requote starts with: "expired" for a sent quote whose validity ended before
 * today on the business calendar (Vancouver, not UTC), otherwise "pricing".
 */
export const defaultRequoteReason = (
  quote: Pick<Quote, "status" | "validUntil">,
  today: string = todayIso(),
): RequoteReason => (quote.status === "sent" && quote.validUntil < today ? "expired" : "pricing");
