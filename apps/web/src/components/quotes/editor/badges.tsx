import type { ApprovalStatus, QuoteStatus, QuoteTypeId } from "@rl-one/domain";
import { QUOTE_ENGINES, quoteEngines } from "@rl-one/domain/quoting";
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

/** What the approval badge says: `needs` is a quote that needs approval and was not submitted. */
export type ApprovalKey = ApprovalStatus | "needs";

export const approvalKey = (q: {
  readonly approvalStatus: ApprovalStatus;
  readonly needsApproval: boolean;
}): ApprovalKey | null => {
  if (q.approvalStatus === "none") return q.needsApproval ? "needs" : null;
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
  approvalStatus,
  needsApproval,
}: {
  readonly approvalStatus: ApprovalStatus;
  readonly needsApproval: boolean;
}) {
  const key = approvalKey({ approvalStatus, needsApproval });
  if (key === null) return <span className="text-muted-foreground/50">—</span>;
  return <StatusBadge tone={approvalTone[key]}>{approvalLabel[key]}</StatusBadge>;
}

/** "Slotted boxes" for "slotted". */
export const quoteTypeTitle = (id: QuoteTypeId) => QUOTE_ENGINES[id]?.title ?? id;

export const quoteTypeOptions: ReadonlyArray<FacetOption> = quoteEngines().map((e) => ({
  value: e.id,
  label: e.title,
}));

/** An open quote (draft or sent) past its valid-until date. */
export const isExpired = (
  q: { readonly status: QuoteStatus; readonly validUntil: string },
  today = todayIso(),
) => (q.status === "draft" || q.status === "sent") && daysBetween(today, q.validUntil) < 0;
