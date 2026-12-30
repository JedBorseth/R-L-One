import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { Ink, JobInk, JobInkState, JobInks, WorksOrderStatus } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { AlertCircleIcon, DropletIcon } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { Panel, StatusBadge, type Tone } from "@/components/app/page";
import { condensedTable } from "@/components/data-table/condensed";
import { bigButton, card } from "@/components/floor/touch";
import { PurchaseOrderLink } from "@/components/links";
import { isOutstanding } from "@/components/production/status";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { formatDate, formatNumber, todayIso } from "@/lib/format";
import { cn } from "@/lib/utils";
import { inkKeys, inksAtom, jobInksAtom } from "@/rpc/ink";
import { issueMaterialAtom } from "@/rpc/production";

/**
 * A job's inks (docs/ink.md): the inks its item's plate prints with, whether each is in, on
 * order or to order, and what has been booked against the job, with "Book ink used", which
 * takes the ink out of stock as a material issue so it shows in the job's cost. Nothing for a
 * job whose item names no plate.
 */

export const jobInkTone: Record<JobInkState, Tone> = {
  in: "success",
  on_order: "info",
  late: "critical",
  to_order: "critical",
  booked: "neutral",
};

export const jobInkText = (ink: Pick<JobInk, "state" | "dueOn" | "bookedQty" | "unitCode">) => {
  switch (ink.state) {
    case "in":
      return "In stock";
    case "on_order":
      return ink.dueOn ? `On order, due ${formatDate(ink.dueOn)}` : "On order";
    case "late":
      return ink.dueOn ? `Late, due ${formatDate(ink.dueOn)}` : "On order, late";
    case "to_order":
      return "Ink to order";
    case "booked":
      return `${formatNumber(ink.bookedQty)} ${ink.unitCode} used`;
  }
};

export function JobInksPanel({
  woNo,
  status,
  floor = false,
}: {
  readonly woNo: number;
  readonly status: WorksOrderStatus;
  /** The tablet: bigger type and buttons. */
  readonly floor?: boolean;
}) {
  const allowed = useAccess().canCall("jobInks");
  if (!allowed) return null;
  return <LoadedJobInks woNo={woNo} status={status} floor={floor} />;
}

function LoadedJobInks({
  woNo,
  status,
  floor,
}: {
  readonly woNo: number;
  readonly status: WorksOrderStatus;
  readonly floor: boolean;
}) {
  const result = useAtomValue(jobInksAtom(woNo, todayIso()));
  const canBook = useAccess().canCall("issueMaterial") && isOutstanding(status);
  const seesPos = useAccess().canCall("getPurchaseOrder");
  const [booking, setBooking] = useState(false);
  if (!AsyncResult.isSuccess(result)) return null;
  const job = result.value;
  if (!job.plateFound) return null;
  const onPo = seesPos && job.inks.some((ink) => ink.poNo !== null);
  const bookButton = canBook && (
    <Button
      variant="outline"
      size={floor ? "default" : "sm"}
      className={floor ? bigButton : undefined}
      onClick={() => setBooking(true)}
    >
      <DropletIcon />
      Book ink used
    </Button>
  );
  const body = (
    <>
      {job.inks.length === 0 ? (
        <p className={cn("text-muted-foreground", floor ? "text-lg" : "text-sm")}>
          No colour of this plate is linked to an ink yet (Tooling, Printing plates, Inks).
        </p>
      ) : (
        <table
          className={cn("w-full", floor ? "text-lg" : cn("text-sm", condensedTable))}
          aria-label="Job inks"
        >
          <tbody className="tabular">
            {job.inks.map((ink) => (
              <tr key={ink.partId} className="border-b last:border-0">
                <td className="py-1.5 pr-3 font-medium">{ink.colour}</td>
                <td className="text-muted-foreground hidden py-1.5 pr-3 whitespace-nowrap sm:table-cell">
                  {formatNumber(ink.free)} {ink.unitCode} free
                </td>
                <td className="py-1.5 text-right whitespace-nowrap">
                  <StatusBadge tone={jobInkTone[ink.state]}>{jobInkText(ink)}</StatusBadge>
                </td>
                {onPo && (
                  <td className="py-1.5 pl-2 text-right text-xs whitespace-nowrap">
                    {ink.poNo !== null && (
                      <PurchaseOrderLink poNo={ink.poNo}>PO {ink.poNo}</PurchaseOrderLink>
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {job.unlinkedColours.length > 0 && (
        <p className="text-muted-foreground mt-2 text-xs">
          Not linked to an ink: {job.unlinkedColours.join(", ")}.
        </p>
      )}
      <BookInkDialog job={job} open={booking} onOpenChange={setBooking} />
    </>
  );
  if (!floor) {
    return (
      <Panel
        title="Ink"
        description={`What plate ${job.plateNumber} prints with, and whether it is in`}
        action={bookButton}
      >
        {body}
      </Panel>
    );
  }
  return (
    <section aria-label="Ink" className={cn(card, "space-y-3 p-5")}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xl font-semibold">
          <DropletIcon className="mr-1.5 inline size-5" />
          Ink · plate {job.plateNumber}
        </h2>
        {bookButton}
      </div>
      {body}
    </section>
  );
}

/** Book ink used on the job: it comes out of stock and is costed to the job. */
export function BookInkDialog({
  job,
  open,
  onOpenChange,
}: {
  readonly job: JobInks;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        {open && <BookInkForm job={job} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function BookInkForm({ job, onDone }: { readonly job: JobInks; readonly onDone: () => void }) {
  const id = useId();
  const others = AsyncResult.getOrElse(useAtomValue(inksAtom()), () => [] as ReadonlyArray<Ink>);
  const issue = useAtomSet(issueMaterialAtom, { mode: "promiseExit" });
  const [partId, setPartId] = useState(job.inks[0] ? String(job.inks[0].partId) : "");
  const [quantity, setQuantity] = useState("");
  const [notes, setNotes] = useState("");
  const [key] = useState(() => crypto.randomUUID());
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const jobIds = new Set(job.inks.map((i) => i.partId));
  const choices = [
    ...job.inks.map((i) => ({ partId: i.partId, label: i.colour, unitCode: i.unitCode })),
    ...others
      .filter((i) => !jobIds.has(i.partId))
      .map((i) => ({ partId: i.partId, label: i.colour, unitCode: i.unitCode })),
  ];
  const picked = choices.find((c) => String(c.partId) === partId);

  const save = async () => {
    setError(null);
    if (!picked) return setError("Choose the ink");
    const amount = Number(quantity.replace(/,/g, ""));
    if (!(Number.isFinite(amount) && amount > 0)) {
      return setError(`Enter how much was used, in ${picked.unitCode}`);
    }
    setBusy(true);
    const exit = await issue({
      payload: {
        woNo: job.woNo,
        partId: picked.partId,
        quantity: Math.round(amount * 100) / 100,
        idempotencyKey: key,
        ...(notes.trim() ? { notes: notes.trim() } : {}),
      },
      reactivityKeys: inkKeys,
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      toast.success(
        `${formatNumber(amount)} ${picked.unitCode} of ${picked.label} booked to job ${job.woNo}`,
      );
      onDone();
    } else {
      setError(describeExit(exit));
    }
  };

  return (
    <form
      noValidate
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <DialogHeader>
        <DialogTitle>Book ink used on job {job.woNo}</DialogTitle>
        <DialogDescription>
          The ink comes out of stock and is costed to the job. Return any by its line under Material
          issued.
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-1.5">
        <Label htmlFor={`${id}-ink`}>Ink</Label>
        <Select value={partId} onValueChange={setPartId}>
          <SelectTrigger id={`${id}-ink`} className="w-full">
            <SelectValue placeholder="Choose the ink" />
          </SelectTrigger>
          <SelectContent>
            {choices.map((c) => (
              <SelectItem key={c.partId} value={String(c.partId)}>
                {c.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor={`${id}-qty`}>Used ({picked?.unitCode ?? "LTR"})</Label>
        <Input
          id={`${id}-qty`}
          value={quantity}
          inputMode="decimal"
          autoComplete="off"
          autoFocus
          onChange={(e) => setQuantity(e.target.value)}
        />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor={`${id}-notes`}>Note</Label>
        <Input
          id={`${id}-notes`}
          value={notes}
          autoComplete="off"
          onChange={(e) => setNotes(e.target.value)}
        />
      </div>
      {error && (
        <div
          role="alert"
          className="bg-critical-soft text-critical-ink flex items-start gap-2 rounded-lg px-3 py-2.5 text-sm"
        >
          <AlertCircleIcon className="mt-0.5 size-4 shrink-0" />
          {error}
        </div>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy}>
          Book ink
        </Button>
      </DialogFooter>
    </form>
  );
}
