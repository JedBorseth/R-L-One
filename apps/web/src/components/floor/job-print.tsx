import type { FloorJob } from "@rl-one/domain";
import { useNavigate } from "@tanstack/react-router";
import { MinusIcon, PlusIcon, PrinterIcon, TagIcon } from "lucide-react";
import { useState } from "react";
import { MAX_TAGS } from "@/components/production/tag-limit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAccess } from "@/lib/access";
import { formatInteger } from "@/lib/format";
import { preferredPrinter, setPreferredPrinter } from "@/lib/printers";
import { cn } from "@/lib/utils";
import { bigButton, FloorDialog } from "./touch";

/**
 * Printing from the job screen (Trello cards 102 and 103): the job sheet, and production tags
 * for the pallets coming off the machine. A press opens the page and its print window at once,
 * with the tablet's printer named to pick (a web page can't pick the printer itself; a tablet
 * set up for kiosk printing prints straight to its default printer).
 *
 * The first print of a job sheet releases the job to the floor, which only planning may do
 * (Trello card 89): an operator reprints a released job, which changes nothing on it.
 */
export function PrintJobSheetButton({
  job,
  className,
}: {
  readonly job: FloorJob;
  readonly className?: string;
}) {
  const navigate = useNavigate();
  const canRelease = useAccess().canCall("markJobSheetPrinted");
  const printer = preferredPrinter("jobSheet");
  const allowed = job.jobSheetPrinted || canRelease;
  return (
    <Button
      variant="outline"
      className={cn(
        bigButton,
        "bg-card h-auto min-h-16 flex-col items-start gap-0 py-2",
        className,
      )}
      disabled={!allowed}
      title={allowed ? undefined : "Not released yet: planning prints the first job sheet"}
      onClick={() =>
        void navigate({
          to: "/production/$woNo/print",
          params: { woNo: String(job.woNo) },
          search: { from: "floor" },
        })
      }
    >
      <span className="flex items-center gap-2">
        <PrinterIcon />
        {job.jobSheetPrinted ? "Reprint job sheet" : "Print job sheet"}
      </span>
      <span className="text-muted-foreground text-sm font-normal whitespace-normal">
        {!allowed
          ? "Not released yet: planning prints it first"
          : printer
            ? `To ${printer}`
            : "Pick the printer in the print window"}
      </span>
    </Button>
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
      <Button
        variant="outline"
        className={cn(
          bigButton,
          "bg-card h-auto min-h-16 flex-col items-start gap-0 py-2 text-left whitespace-normal",
          className,
        )}
        onClick={() => setOpen(true)}
      >
        <span className="flex items-center gap-2">
          <TagIcon />
          Print production tag
        </span>
        <span className="text-muted-foreground text-sm font-normal">For the pallets going on</span>
      </Button>
      {open && <TagDialog job={job} quantity={quantity} onClose={() => setOpen(false)} />}
    </>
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
        onSubmit={(event) => {
          event.preventDefault();
          setPreferredPrinter("tag", printer);
          void navigate({
            to: "/production/$woNo/tag",
            params: { woNo: String(job.woNo) },
            search: {
              pallets,
              ...(valid(eachQty) ? { each: eachQty } : {}),
              ...(valid(lastQty) && pallets > 1 ? { last: lastQty } : {}),
              seq: job.seq,
              from: "floor",
            },
          });
        }}
      >
        <div className="flex items-center justify-between gap-4">
          <span id="tag-pallets" className="text-xl font-semibold">
            Pallets
          </span>
          <fieldset className="flex items-center gap-3" aria-labelledby="tag-pallets">
            <Button
              type="button"
              variant="outline"
              className="size-16 rounded-xl"
              aria-label="One pallet fewer"
              disabled={pallets <= 1}
              onClick={() => setPallets((p) => Math.max(1, p - 1))}
            >
              <MinusIcon className="size-7" />
            </Button>
            <output
              aria-label="Pallets"
              className="w-14 text-center text-4xl font-semibold tabular"
            >
              {pallets}
            </output>
            <Button
              type="button"
              variant="outline"
              className="size-16 rounded-xl"
              aria-label="One pallet more"
              disabled={pallets >= MAX_TAGS}
              onClick={() => setPallets((p) => Math.min(MAX_TAGS, p + 1))}
            >
              <PlusIcon className="size-7" />
            </Button>
          </fieldset>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="tag-each" className="block text-lg font-medium">
              On each pallet
            </Label>
            <Input
              id="tag-each"
              reads="whole"
              inputMode="numeric"
              value={each}
              placeholder="Leave empty to write in"
              className="h-16 text-2xl tabular select-text"
              onChange={(e) => setEach(e.target.value)}
            />
          </div>
          {pallets > 1 && (
            <div className="space-y-1.5">
              <Label htmlFor="tag-last" className="block text-lg font-medium">
                On the last pallet
              </Label>
              <Input
                id="tag-last"
                reads="whole"
                inputMode="numeric"
                value={last}
                placeholder="Same"
                className="h-16 text-2xl tabular select-text"
                onChange={(e) => setLast(e.target.value)}
              />
            </div>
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
        <div className="space-y-1.5">
          <Label htmlFor="tag-printer" className="block text-lg font-medium">
            This tablet's tag printer
          </Label>
          <Input
            id="tag-printer"
            value={printer}
            maxLength={80}
            placeholder="As the print window names it"
            className="h-14 text-lg select-text"
            onChange={(e) => setPrinter(e.target.value)}
          />
          <span className="text-muted-foreground block text-base">
            Remembered on this tablet. Pick it in the print window.
          </span>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Button type="button" variant="outline" className={bigButton} onClick={onClose}>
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
