import {
  CUSTOMER_RETURN_REASON_LABELS,
  type CustomerReturnReason,
  type JobRedo,
} from "@rl-one/domain";
import { RotateCcwIcon } from "lucide-react";
import { StatusBadge } from "@/components/app/page";
import { ComplaintLink, CustomerReturnLink, JobLink } from "@/components/links";
import { cn } from "@/lib/utils";

/** Marks a job that makes goods again on a planning card; nothing on every other one. */
export function RedoTag({
  redo,
  className,
}: {
  readonly redo: boolean | undefined;
  readonly className?: string;
}) {
  if (!redo) return null;
  return (
    <span
      data-redo=""
      title="Makes goods again: a return or a complaint"
      className={cn(
        "bg-warning-soft text-warning-ink shrink-0 rounded px-1 text-[10px] font-bold tracking-wide uppercase",
        className,
      )}
    >
      Redo
    </span>
  );
}

/** The same in a job's header. */
export function RedoBadge({ redo }: { readonly redo: JobRedo | null | undefined }) {
  return redo ? <StatusBadge tone="warning">Redo</StatusBadge> : null;
}

const reasonOf = (redo: JobRedo): string =>
  redo.source === "return"
    ? (CUSTOMER_RETURN_REASON_LABELS[redo.reason as CustomerReturnReason] ?? redo.reason)
    : redo.reason;

/** Why a redo job is made: the return or complaint, its reason and the job that went wrong. */
export function RedoNotice({ redo }: { readonly redo: JobRedo | null | undefined }) {
  if (!redo) return null;
  const reason = reasonOf(redo);
  return (
    <div
      role="status"
      aria-label="Redo job"
      className="bg-warning-soft text-warning-ink flex items-center gap-3 rounded-xl px-4 py-3 text-sm"
    >
      <RotateCcwIcon className="size-4 shrink-0" />
      <span className="flex-1">
        {redo.source === "return" ? (
          <>
            Redo: makes again goods sent back on return{" "}
            <CustomerReturnLink returnNo={redo.sourceNo} />
          </>
        ) : (
          <>
            Redo: makes goods again for complaint <ComplaintLink complaintNo={redo.sourceNo} />
          </>
        )}
        {reason && ` (${reason})`}
        {redo.originalWoNo !== null && (
          <>
            . They were made on job <JobLink woNo={redo.originalWoNo} />
          </>
        )}
        .
      </span>
    </div>
  );
}
