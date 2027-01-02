import type { WorksOrder } from "@rl-one/domain";
import type { ComponentProps, ReactNode } from "react";
import { DialogFor, type DialogProps } from "@/components/dialog-parts";
import type { DialogContent } from "@/components/ui/dialog";
import { formatInteger } from "@/lib/format";
import { cn } from "@/lib/utils";

/** What the dialogs of a job's page share. */
export interface JobDialogProps extends DialogProps {
  readonly job: WorksOrder;
}

/** "Job 1234 · ZZ Foods · ZZ-1", under a dialog's title. */
export const JobLine = ({
  job,
}: {
  readonly job: {
    readonly woNo: number;
    readonly customerName: string | null;
    readonly partNo: string;
  };
}) => (
  <>
    Job {job.woNo} · {job.customerName ?? "Stock job"} · {job.partNo}
  </>
);

/** A dialog whose form is made new each time it opens, and given what closes it. */
export const FormDialog = ({
  open,
  onOpenChange,
  children,
  ...content
}: DialogProps & { readonly children: (close: () => void) => ReactNode } & Omit<
    ComponentProps<typeof DialogContent>,
    "children"
  >) => (
  <DialogFor on={open || null} onClose={() => onOpenChange(false)} {...content}>
    {() => children(() => onOpenChange(false))}
  </DialogFor>
);

export const Count = ({ count }: { readonly count: number }) => (
  <span className="text-foreground font-medium tabular">{formatInteger(count)}</span>
);

/** "500 still to run", "20 scrapped so far": where a job stands, above what is booked. */
export const JobCounts = ({
  counts,
  className,
}: {
  readonly counts: ReadonlyArray<readonly [count: number, what: string]>;
  readonly className?: string;
}) => (
  <div
    className={cn(
      "bg-muted/60 text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 rounded-lg px-3 py-2 text-xs",
      className,
    )}
  >
    {counts.map(([count, what]) => (
      <span key={what}>
        <Count count={count} /> {what}
      </span>
    ))}
  </div>
);
