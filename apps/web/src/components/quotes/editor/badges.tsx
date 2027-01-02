import {
  type ApprovalStatus,
  awaitsConversion,
  QUOTE_TYPE_TITLES,
  type QuoteStatus,
  type QuoteSummary,
  QuoteTypeId,
} from "@rl-one/domain";
import { StatusBadge, type Tone } from "@/components/app/page";
import type { FacetOption } from "@/components/data-table/features";
import { quoteStatusLabel, quoteStatusTone } from "@/components/quotes/quote-status";
import { daysBetween, todayIso } from "@/lib/format";

/** Labels and badges for a quote's status, approval and type, shared by the list and editor. */

export const quoteStatusOptions: ReadonlyArray<FacetOption> = (
  ["draft", "sent", "won", "lost"] as const
).map((s) => ({ value: s, label: quoteStatusLabel[s] }));

export function QuoteStatusBadge({
  status,
  toConvert = false,
}: {
  readonly status: QuoteStatus;
  /** Won with nothing made of it yet (`awaitsConversion`). */
  readonly toConvert?: boolean;
}) {
  if (toConvert) return <StatusBadge tone="warning">Won, to convert</StatusBadge>;
  return <StatusBadge tone={quoteStatusTone[status]}>{quoteStatusLabel[status]}</StatusBadge>;
}

/**
 * What the approval badge says: `needs` is a quote that needs approval and was not submitted.
 * One that rebuilds an item may keep the item's prices, which nobody approves, so it is held
 * for nothing until somebody submits it.
 */
export type ApprovalKey = ApprovalStatus | "needs";

export const approvalKey = (q: {
  readonly approvalStatus: ApprovalStatus;
  readonly needsApproval: boolean;
  readonly rebuildsItem: boolean;
}): ApprovalKey | null => {
  if (q.approvalStatus === "none") return q.needsApproval && !q.rebuildsItem ? "needs" : null;
  return q.approvalStatus;
};

export const approvalLabel: Record<ApprovalKey, string> = {
  none: "Not needed",
  needs: "Needs approval",
  submitted: "Awaiting approval",
  approved: "Approved",
  changes: "Changes asked",
  rejected: "Rejected",
};

const approvalTone: Record<ApprovalKey, Tone> = {
  none: "neutral",
  needs: "neutral",
  submitted: "warning",
  approved: "success",
  changes: "serious",
  rejected: "critical",
};

export const approvalOptions: ReadonlyArray<FacetOption> = (
  ["needs", "submitted", "approved", "changes", "rejected"] as const
).map((k) => ({ value: k, label: approvalLabel[k] }));

export function ApprovalBadge({
  quote,
}: {
  readonly quote: Pick<QuoteSummary, "approvalStatus" | "needsApproval" | "rebuildsItem">;
}) {
  const key = approvalKey(quote);
  if (key === null) return <span className="text-muted-foreground/50">—</span>;
  return <StatusBadge tone={approvalTone[key]}>{approvalLabel[key]}</StatusBadge>;
}

type Standing = Pick<
  QuoteSummary,
  "status" | "approvalStatus" | "needsApproval" | "rebuildsItem" | "specNo" | "replacedBy"
>;

/**
 * Where a quote stands, in one word or two: a draft says how far its approval has come, so an
 * approved quote reads "Approved", not "Draft".
 */
export const quoteStanding = (q: Standing): { readonly label: string; readonly tone: Tone } => {
  if (awaitsConversion(q)) return { label: "Won, to convert", tone: "warning" };
  const approval = q.status === "draft" ? approvalKey(q) : null;
  if (approval === "needs") return { label: "Draft, needs approval", tone: "neutral" };
  return approval === null
    ? { label: quoteStatusLabel[q.status], tone: quoteStatusTone[q.status] }
    : { label: approvalLabel[approval], tone: approvalTone[approval] };
};

/** Whether a quote that is out needs its approval said beside its status (it was taken back, say). */
export const approvalBesideStatus = (q: Standing): boolean =>
  q.status === "sent" && q.needsApproval && approvalKey(q) !== null;

/** Where a quote stands, for staff and places that don't change it (`QuoteStatusMenu` does). */
export function QuoteStandingBadge({ quote }: { readonly quote: Standing }) {
  const { label, tone } = quoteStanding(quote);
  return <StatusBadge tone={tone}>{label}</StatusBadge>;
}

/** "Slotted boxes" for "slotted". */
export const quoteTypeTitle = (id: QuoteTypeId) => QUOTE_TYPE_TITLES[id];

export const quoteTypeOptions: ReadonlyArray<FacetOption> = QuoteTypeId.literals.map((value) => ({
  value,
  label: QUOTE_TYPE_TITLES[value],
}));

/** A draft or a sent quote: nobody has said yes or no to it yet. */
export const isOpen = (q: { readonly status: QuoteStatus }) =>
  q.status === "draft" || q.status === "sent";

/** An open quote past its valid-until date. */
export const isExpired = (
  q: { readonly status: QuoteStatus; readonly validUntil: string },
  today = todayIso(),
) => isOpen(q) && daysBetween(today, q.validUntil) < 0;
