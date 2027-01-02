import { useAtomValue } from "@effect/atom-react";
import type { Quote, QuoteEvent } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { cn } from "@/lib/utils";
import { quotingSetupAtom } from "@/rpc/quote-workflow";
import { type QuoteApprovers, useQuoteApprovers } from "./approvers";

/** The last time the quote was submitted for approval. */
export const lastSubmission = (events: ReadonlyArray<QuoteEvent>) =>
  lastApprovalEvent(events, "submitted");

/**
 * Whether the quote is held for an approver other than the person looking. One still marked
 * submitted that no longer needs approval (the settings changed) is held for nobody.
 */
export const waitsForApprover = (
  quote: Pick<Quote, "approvalStatus" | "needsApproval" | "canApprove">,
) => quote.approvalStatus === "submitted" && quote.needsApproval && !quote.canApprove;

const APPROVAL_ACTIONS = new Set<QuoteEvent["action"]>([
  "submitted",
  "withdrawn",
  "approved",
  "changes",
  "rejected",
  "approval_taken_back",
  "edited_after_approval",
]);

export const lastApprovalEvent = (
  events: ReadonlyArray<QuoteEvent>,
  action?: QuoteEvent["action"],
) =>
  [...events]
    .filter((e) => (action ? e.action === action : APPROVAL_ACTIONS.has(e.action)))
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id - a.id)[0];

export const who = (e: QuoteEvent | undefined) => e?.createdByName ?? e?.createdBy ?? "someone";

export function Note({
  text,
  strong,
  tone,
}: {
  readonly text: string;
  readonly strong?: boolean;
  readonly tone?: "warning" | "critical";
}) {
  if (text.trim() === "") return null;
  return (
    <p
      className={cn(
        "rounded-md px-3 py-2 text-sm whitespace-pre-wrap break-words",
        tone === "warning"
          ? "bg-warning-soft text-warning-ink"
          : tone === "critical"
            ? "bg-critical-soft text-critical-ink"
            : "bg-muted",
        strong && "font-medium",
      )}
    >
      {text}
    </p>
  );
}

export const NO_APPROVER =
  "Nobody in RL One can approve quotes at the moment. Ask an admin to give someone the Quoting or Manager role.";

/** Who can answer a quote now; undefined until known, or when no approver is named. */
export function useWhoApproves() {
  const setup = useAtomValue(quotingSetupAtom);
  const named = AsyncResult.isSuccess(setup) ? setup.value.settings.approval.approvers : [];
  const approvers = useQuoteApprovers(named);
  return named.length === 0 ? undefined : approvers;
}

export const eitherOf = (people: QuoteApprovers["able"]) =>
  new Intl.ListFormat("en", { type: "disjunction" }).format(
    people.map((person) => person.name || person.email),
  );
