import { useAtomValue } from "@effect/atom-react";
import type { FloorJob, ProductionTimer } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { type FormEvent, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatInteger } from "@/lib/format";
import { downtimeReasonsAtom, wasteReasonsAtom } from "@/rpc/production";
import { Alert, bigButton, ChoiceButtons, QuantityInput } from "./touch";

export interface RunQuantities {
  readonly goodQty: number;
  readonly scrapQty: number;
  readonly wasteReasonCode: string | null;
}

/**
 * More than this many times what is planned is asked about first. It catches a job number
 * scanned into the quantity as well as a slipped digit.
 */
const SUSPICIOUS = 1.5;

/** Good and scrap typed on the tablet, with the second look at a quantity that is too high. */
const useQuantities = (timer: ProductionTimer, initialGood: string) => {
  const [good, setGood] = useState(initialGood);
  const [scrap, setScrap] = useState("");
  const [wasteReason, setWasteReason] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState<string | null>(null);
  const goodQty = Number(good || 0);
  const scrapQty = Number(scrap || 0);
  const typed = `${goodQty}/${scrapQty}`;
  const tooMany =
    timer.plannedQty > 0 &&
    timer.bookedQty + goodQty + scrapQty > timer.plannedQty * SUSPICIOUS &&
    goodQty + scrapQty > 0;
  return {
    good,
    setGood,
    scrap,
    setScrap,
    wasteReason,
    setWasteReason,
    goodQty,
    scrapQty,
    quantities: {
      goodQty,
      scrapQty,
      wasteReasonCode: scrapQty > 0 ? wasteReason : null,
    } satisfies RunQuantities,
    /** False the first time a quantity that looks wrong is sent. */
    check: () => {
      if (!tooMany || confirmed === typed) return true;
      setConfirmed(typed);
      return false;
    },
    warning:
      tooMany && confirmed === typed
        ? `That is a lot more than the ${formatInteger(timer.plannedQty)} planned. Check the numbers, then press again to book them.`
        : null,
  };
};

type Quantities = ReturnType<typeof useQuantities>;

function QuantityFields({
  q,
  goodHint,
  autoFocus = false,
}: {
  readonly q: Quantities;
  readonly goodHint: string;
  readonly autoFocus?: boolean;
}) {
  const wasteReasons = AsyncResult.getOrElse(useAtomValue(wasteReasonsAtom), () => []);
  return (
    <>
      <div className="grid grid-cols-2 gap-4">
        <QuantityInput
          label="Good"
          hint={goodHint}
          value={q.good}
          onChange={q.setGood}
          autoFocus={autoFocus}
        />
        <QuantityInput
          label="Scrap"
          hint="Leave empty for none"
          value={q.scrap}
          onChange={q.setScrap}
        />
      </div>
      {q.scrapQty > 0 && wasteReasons.length > 0 && (
        <ChoiceButtons
          label="Why was it scrapped? (optional)"
          codes={wasteReasons}
          value={q.wasteReason}
          onChange={q.setWasteReason}
        />
      )}
      {q.warning && <Alert>{q.warning}</Alert>}
    </>
  );
}

const soFar = (timer: ProductionTimer) =>
  `${formatInteger(timer.bookedQty)} of ${formatInteger(timer.plannedQty)} booked before this run`;

/** Stopping a run: what it made, and whether the machine is finished with the job. */
export function StopRunDialog({
  timer,
  job,
  busy,
  error,
  onClose,
  onStop,
}: {
  readonly timer: ProductionTimer;
  readonly job: FloorJob | null;
  readonly busy: boolean;
  readonly error: string | null;
  readonly onClose: () => void;
  readonly onStop: (quantities: RunQuantities, finished: boolean) => void;
}) {
  const q = useQuantities(timer, "");
  const reached = timer.bookedQty + q.goodQty >= timer.plannedQty;
  // Follows the quantity until somebody says otherwise.
  const [chosen, setChosen] = useState<boolean | null>(null);
  const finished = chosen ?? reached;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (q.good === "" || busy || !q.check()) return;
    onStop(q.quantities, finished);
  };
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <form onSubmit={submit} className="grid gap-5">
          <DialogHeader>
            <DialogTitle className="text-2xl">What did the run make?</DialogTitle>
            <DialogDescription className="text-base">
              Job {timer.woNo} · {soFar(timer)}. The clock stopped when you pressed Stop.
            </DialogDescription>
          </DialogHeader>
          <QuantityFields q={q} goodHint="Enter 0 if there are none" autoFocus />
          <label
            htmlFor="floor-finished"
            className="bg-muted/60 flex min-h-16 items-center gap-4 rounded-xl px-4 py-3 text-lg"
          >
            <Checkbox
              id="floor-finished"
              className="size-8 [&_svg]:size-6"
              checked={finished}
              onCheckedChange={(v) => setChosen(v === true)}
            />
            <span>
              Finished on this machine
              {job?.lastOperation && (
                <span className="text-muted-foreground block text-sm">
                  This is the last machine, so it completes the job.
                </span>
              )}
            </span>
          </label>
          {error && <Alert>{error}</Alert>}
          <div className="grid grid-cols-2 gap-4">
            <Button type="button" variant="outline" className={bigButton} onClick={onClose}>
              Keep running
            </Button>
            <Button type="submit" className={bigButton} disabled={q.good === "" || busy}>
              Stop and book
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Starting downtime: why the machine stands. From a run it also takes the count so far. */
export function DowntimeDialog({
  timer,
  busy,
  error,
  onClose,
  onStart,
}: {
  /** The timer it takes over from; null when the machine is idle. */
  readonly timer: ProductionTimer | null;
  readonly busy: boolean;
  readonly error: string | null;
  readonly onClose: () => void;
  readonly onStart: (reason: string | null, quantities: RunQuantities | null) => void;
}) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        {timer?.kind === "run" ? (
          <DowntimeFromRun timer={timer} busy={busy} error={error} onStart={onStart} />
        ) : (
          <DowntimeReason busy={busy} error={error} onStart={(reason) => onStart(reason, null)} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function DowntimeReason({
  busy,
  error,
  onStart,
  children,
}: {
  readonly busy: boolean;
  readonly error: string | null;
  readonly onStart: (reason: string | null) => void;
  readonly children?: React.ReactNode;
}) {
  const reasons = AsyncResult.getOrElse(useAtomValue(downtimeReasonsAtom), () => []);
  return (
    <div className="grid gap-5">
      <DialogHeader>
        <DialogTitle className="text-2xl">Why is the machine down?</DialogTitle>
        <DialogDescription className="text-base">
          Press the reason to start the downtime clock.
        </DialogDescription>
      </DialogHeader>
      {children}
      {error && <Alert>{error}</Alert>}
      <div className="grid grid-cols-2 gap-4">
        {reasons.map((r) => (
          <Button
            key={r.code}
            variant="outline"
            disabled={busy}
            className={`${bigButton} h-20 whitespace-normal`}
            onClick={() => onStart(r.code)}
          >
            {r.description || r.code}
          </Button>
        ))}
        <Button
          variant="ghost"
          disabled={busy}
          className={`${bigButton} text-muted-foreground h-20`}
          onClick={() => onStart(null)}
        >
          No reason
        </Button>
      </div>
    </div>
  );
}

function DowntimeFromRun({
  timer,
  busy,
  error,
  onStart,
}: {
  readonly timer: ProductionTimer;
  readonly busy: boolean;
  readonly error: string | null;
  readonly onStart: (reason: string | null, quantities: RunQuantities) => void;
}) {
  const q = useQuantities(timer, "");
  return (
    <DowntimeReason
      busy={busy}
      error={error}
      onStart={(reason) => q.check() && onStart(reason, q.quantities)}
    >
      <QuantityFields q={q} goodHint="So far, or leave empty and count it all at the end" />
    </DowntimeReason>
  );
}
