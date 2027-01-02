import type { WorksOrder } from "@rl-one/domain";
import { SplitIcon } from "lucide-react";
import { Fragment } from "react";
import { JobLink } from "@/components/links";
import { JobNotice } from "./job-notice";

/** Where the rest of a split job is being made, or where a merged job went. */
export function JobSplitNotice({ job }: { readonly job: WorksOrder }) {
  // A job raised for goods sent back points at the job that made them, but was never part of it:
  // `RedoNotice` says what it is.
  const splitFrom = job.redoFor?.source === "return" ? null : job.splitFrom;
  if (job.mergedInto === null && splitFrom === null && job.splitJobs.length === 0) return null;
  return (
    <JobNotice wrap={false} icon={SplitIcon} aria-label="Split job">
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
    </JobNotice>
  );
}
