import type { WorksOrder } from "@rl-one/domain";
import { SplitIcon } from "lucide-react";
import { Fragment } from "react";
import { JobLink } from "@/components/links";

/** Where the rest of a split job is being made, or where a merged job went. */
export function JobSplitNotice({ job }: { readonly job: WorksOrder }) {
  // A job raised for goods sent back points at the job that made them, but was never part of it:
  // `RedoNotice` says what it is.
  const splitFrom = job.redoFor?.source === "return" ? null : job.splitFrom;
  if (job.mergedInto === null && splitFrom === null && job.splitJobs.length === 0) return null;
  return (
    <div
      role="status"
      aria-label="Split job"
      className="bg-info-soft text-info-ink flex items-center gap-3 rounded-xl px-4 py-3 text-sm"
    >
      <SplitIcon className="size-4 shrink-0" />
      <span className="flex-1">
        {job.mergedInto !== null ? (
          <>
            Merged into job <JobLink woNo={job.mergedInto} />, which makes its quantity.
          </>
        ) : splitFrom !== null ? (
          <>
            Split from job <JobLink woNo={splitFrom} />.
            {job.orderNo !== null &&
              ` What it makes is held for order ${job.orderNo} with that job's.`}
          </>
        ) : (
          <>
            Part of this job was split off to{" "}
            {job.splitJobs.map((woNo, i) => (
              <Fragment key={woNo}>
                {i > 0 && ", "}
                job <JobLink woNo={woNo} />
              </Fragment>
            ))}
            .
          </>
        )}
      </span>
    </div>
  );
}
