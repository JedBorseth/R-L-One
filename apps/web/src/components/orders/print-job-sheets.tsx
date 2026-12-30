import type { OrderLineJob, SalesOrder } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import { PrinterIcon } from "lucide-react";
import { useOrderLineJobs } from "@/components/orders/line-jobs";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { formatInteger } from "@/lib/format";
import { jobsToPrint } from "./jobs-to-print";

/** What the button prints, on hover: the jobs whose sheets were printed before print again. */
const printedBefore = (jobs: ReadonlyArray<OrderLineJob>) => {
  const again = jobs.filter((job) => job.jobSheetPrintedAt !== null).map((job) => job.woNo);
  return again.length === 0
    ? "In line order. None has been printed yet."
    : `In line order. Printed before, so these are reprints: job ${again.join(", ")}.`;
};

/**
 * "Print all job sheets": every open job of the order in one print, in line order
 * (`/production/print?order=…`), which opens the print dialog by itself. Hidden when there is
 * nothing to print, and from staff who can't print a job sheet to the floor.
 */
export function PrintAllJobSheets({ order }: { readonly order: SalesOrder }) {
  const jobs = jobsToPrint(order.lines, useOrderLineJobs());
  if (!useAccess().canCall("markJobSheetPrinted") || jobs.length === 0) return null;
  const again = jobs.filter((job) => job.jobSheetPrintedAt !== null).length;
  return (
    <Button variant="outline" size="sm" asChild>
      <Link
        to="/production/print"
        search={{ wos: jobs.map((job) => job.woNo).join(","), order: order.orderNo }}
        title={printedBefore(jobs)}
      >
        <PrinterIcon />
        Print all job sheets ({formatInteger(jobs.length)}
        {again > 0 && `, ${formatInteger(again)} printed before`})
      </Link>
    </Button>
  );
}
