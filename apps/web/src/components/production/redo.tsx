import {
  CUSTOMER_RETURN_REASON_LABELS,
  type CustomerReturnReason,
  type JobRedo,
} from "@rl-one/domain";
import { RotateCcwIcon } from "lucide-react";
import { StatusBadge } from "@/components/app/page";
import { ComplaintLink, CustomerReturnLink, JobLink } from "@/components/links";
import { cn } from "@/lib/utils";
import { JobNotice } from "./job-notice";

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

/** Why a redo job is made: the return or complaint, its reason and the job that went wrong. */
export function RedoNotice({ redo }: { readonly redo: JobRedo | null | undefined }) {
  if (!redo) return null;
  const reason =
    (redo.source === "return" &&
      CUSTOMER_RETURN_REASON_LABELS[redo.reason as CustomerReturnReason]) ||
    redo.reason;
  return (
    <JobNotice tone="warning" wrap={false} icon={RotateCcwIcon} aria-label="Redo job">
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
    </JobNotice>
  );
}
