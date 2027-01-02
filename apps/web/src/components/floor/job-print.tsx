import type { FloorJob } from "@rl-one/domain";
import { useNavigate } from "@tanstack/react-router";
import { type LucideIcon, MinusIcon, PlusIcon, PrinterIcon, TagIcon } from "lucide-react";
import { type ComponentProps, useState } from "react";
import { submits } from "@/components/dialog-parts";
import { MAX_TAGS } from "@/components/production/tag-limit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAccess } from "@/lib/access";
import { formatInteger } from "@/lib/format";
import { preferredPrinter, setPreferredPrinter } from "@/lib/printers";
import { cn } from "@/lib/utils";
import { bigButton, FloorDialog } from "./touch";

/** One of the job's buttons: what it does, and a line on where that goes. */
export function JobButton({
  icon: Icon,
  label,
  detail,
  detailClass,
  className,
  ...props
}: Omit<ComponentProps<typeof Button>, "children"> & {
  readonly icon: LucideIcon;
  readonly label: string;
  readonly detail: string;
  readonly detailClass?: string;
}) {
  return (
    <Button
      variant="outline"
      className={cn(
        bigButton,
        "bg-card h-auto min-h-16 flex-col items-start gap-0 py-2",
        className,
      )}
      {...props}
    >
      <span className="flex items-center gap-2">
        <Icon />
        {label}
      </span>
      <span className={cn("text-muted-foreground text-sm font-normal", detailClass)}>{detail}</span>
    </Button>
  );
}

/**
 * Printing from the job screen (Trello cards 102 and 103). A press opens the page and its print
 * window at once, with the tablet's printer named to pick: a web page can't pick it itself.
 *
 * The first print of a job sheet releases the job to the floor, which only planning may do
 * (Trello card 89): an operator reprints a released job, which changes nothing on it.
 */
export function PrintJobSheetButton({ job }: { readonly job: FloorJob }) {
  const navigate = useNavigate();
  const canRelease = useAccess().canCall("markJobSheetPrinted");
  const printer = preferredPrinter("jobSheet");
  const allowed = job.jobSheetPrinted || canRelease;
  return (
    <JobButton
      icon={PrinterIcon}
      label={job.jobSheetPrinted ? "Reprint job sheet" : "Print job sheet"}
      detail={
        !allowed
          ? "Not released yet: planning prints it first"
          : printer
            ? `To ${printer}`
            : "Pick the printer in the print window"
      }
      detailClass="whitespace-normal"
      disabled={!allowed}
      title={allowed ? undefined : "Not released yet: planning prints the first job sheet"}
      onClick={() =>
        void navigate({
          to: "/production/$woNo/print",
          params: { woNo: String(job.woNo) },
          search: { from: "floor" },
        })
      }
    />
  );
}

/** The step the tags are for. */
export type TagStep = Pick<FloorJob, "woNo" | "seq" | "remainingQty" | "nextMachineCode">;

/** Tags for the pallets of this step: how many, how many on each, then print. */
export function PrintTagButton({
  job,
  quantity,
  className,
}: {
  readonly job: TagStep;
  /** The quantity just booked, to put on the tags. */
  readonly quantity?: number | undefined;
  readonly className?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <JobButton
        icon={TagIcon}
        label="Print production tag"
        detail="For the pallets going on"
        className={cn("text-left whitespace-normal", className)}
        onClick={() => setOpen(true)}
      />
      {open && <TagDialog job={job} quantity={quantity} onClose={() => setOpen(false)} />}
    </>
  );
}

const StepButton = (props: ComponentProps<typeof Button>) => (
  <Button variant="outline" className="size-16 rounded-xl" {...props} />
);

function Field({
  label,
  className,
  children,
  ...input
}: ComponentProps<typeof Input> & { readonly id: string; readonly label: string }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={input.id} className="block text-lg font-medium">
        {label}
      </Label>
      <Input className={cn("select-text", className)} {...input} />
      {children}
    </div>
  );
}

/** The run of tags to print; opened from the button, or after a step is booked. */
export function TagDialog({
  job,
  quantity,
  onClose,
}: {
  readonly job: TagStep;
  readonly quantity?: number | undefined;
  readonly onClose: () => void;
}) {
  const navigate = useNavigate();
  const [pallets, setPallets] = useState(1);
  const [each, setEach] = useState(quantity && quantity > 0 ? String(quantity) : "");
  const [last, setLast] = useState("");
  const [printer, setPrinter] = useState(() => preferredPrinter("tag") ?? "");
  const eachQty = Number(each.trim());
  const lastQty = Number(last.trim());
  const valid = (n: number) => Number.isInteger(n) && n > 0;
  const next =
    job.nextMachineCode === "outwork" ? "Outwork" : (job.nextMachineCode ?? "Book to stock");
  const total =
    valid(eachQty) && pallets > 0
      ? eachQty * (pallets - 1) + (valid(lastQty) ? lastQty : eachQty)
      : null;
  return (
    <FloorDialog
      title="Print production tags"
      description={`Job ${job.woNo}, going to ${next}. A label only: printing tags changes no stock.`}
      onClose={onClose}
    >
      <form
        className="space-y-5"
        onSubmit={submits(() => {
          setPreferredPrinter("tag", printer);
          void navigate({
            to: "/production/$woNo/tag",
            params: { woNo: String(job.woNo) },
            search: {
              pallets,
              ...(valid(eachQty) && { each: eachQty }),
              ...(valid(lastQty) && pallets > 1 && { last: lastQty }),
              seq: job.seq,
              from: "floor",
            },
          });
        })}
      >
        <div className="flex items-center justify-between gap-4">
          <span id="tag-pallets" className="text-xl font-semibold">
            Pallets
          </span>
          <fieldset className="flex items-center gap-3" aria-labelledby="tag-pallets">
            <StepButton
              aria-label="One pallet fewer"
              disabled={pallets <= 1}
              onClick={() => setPallets((p) => Math.max(1, p - 1))}
            >
              <MinusIcon className="size-7" />
            </StepButton>
            <output
              aria-label="Pallets"
              className="w-14 text-center text-4xl font-semibold tabular"
            >
              {pallets}
            </output>
            <StepButton
              aria-label="One pallet more"
              disabled={pallets >= MAX_TAGS}
              onClick={() => setPallets((p) => Math.min(MAX_TAGS, p + 1))}
            >
              <PlusIcon className="size-7" />
            </StepButton>
          </fieldset>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            id="tag-each"
            label="On each pallet"
            reads="whole"
            inputMode="numeric"
            value={each}
            placeholder="Leave empty to write in"
            className="h-16 text-2xl tabular"
            onChange={(e) => setEach(e.target.value)}
          />
          {pallets > 1 && (
            <Field
              id="tag-last"
              label="On the last pallet"
              reads="whole"
              inputMode="numeric"
              value={last}
              placeholder="Same"
              className="h-16 text-2xl tabular"
              onChange={(e) => setLast(e.target.value)}
            />
          )}
        </div>
        {total !== null && (
          <p className="text-muted-foreground text-lg tabular">
            {formatInteger(total)} in all
            {/* Tags for a count just booked are for work already done, not for what is left. */}
            {quantity === undefined && total > job.remainingQty && job.remainingQty > 0 && (
              <span className="text-warning-ink font-medium">
                {" "}
                · more than the {formatInteger(job.remainingQty)} left to run here
              </span>
            )}
          </p>
        )}
        <Field
          id="tag-printer"
          label="This tablet's tag printer"
          value={printer}
          maxLength={80}
          placeholder="As the print window names it"
          className="h-14 text-lg"
          onChange={(e) => setPrinter(e.target.value)}
        >
          <span className="text-muted-foreground block text-base">
            Remembered on this tablet. Pick it in the print window.
          </span>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Button variant="outline" className={bigButton} onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" className={bigButton}>
            <PrinterIcon />
            Print {pallets} {pallets === 1 ? "tag" : "tags"}
          </Button>
        </div>
      </form>
    </FloorDialog>
  );
}
