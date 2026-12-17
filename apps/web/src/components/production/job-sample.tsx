import type { JobSample } from "@rl-one/domain";
import { StatusBadge } from "@/components/app/page";

/** "Sample 2", for a job that makes a sample; null for every other job. */
export const sampleText = (sample: JobSample | null | undefined): string | null =>
  sample ? `Sample ${sample.sampleNo}` : null;

/** Marks a job that makes a sample, with the sample's number; nothing on every other job. */
export function SampleBadge({
  sample,
  className,
}: {
  readonly sample: JobSample | null | undefined;
  readonly className?: string;
}) {
  if (!sample) return null;
  return (
    <StatusBadge tone="info" {...(className === undefined ? {} : { className })}>
      {sampleText(sample)}
    </StatusBadge>
  );
}
