import type { OrderLineJob, SalesOrderLine } from "@rl-one/domain";

/**
 * An order's jobs still to make, in the order its lines are in: each line's own job, then those
 * split off it and, for a kit, its components'. Not a complete or cancelled job.
 */
export const jobsToPrint = (
  lines: ReadonlyArray<Pick<SalesOrderLine, "id" | "lineNo">>,
  byLine: ReadonlyMap<number, ReadonlyArray<OrderLineJob>>,
): ReadonlyArray<OrderLineJob> =>
  [...lines]
    .sort((a, b) => a.lineNo - b.lineNo)
    .flatMap((line) => {
      const jobs = (byLine.get(line.id) ?? []).filter(
        (job) => job.status === "open" || job.status === "in_progress",
      );
      const own = (job: OrderLineJob) => job.kitWoNo === null && job.splitFrom === null;
      return [...jobs.filter(own), ...jobs.filter((job) => !own(job))];
    });
