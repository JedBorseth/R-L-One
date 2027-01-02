import { useAtomValue } from "@effect/atom-react";
import { NOT_DELIVERED_REASONS, type Trip, tripLabel } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { TruckIcon } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { Choice } from "@/components/choice";
import { DialogButtons, DialogHead } from "@/components/dialog-parts";
import { Labelled } from "@/components/field-box";
import { Refusal } from "@/components/refusal";
import { freeSpaces } from "@/components/trips/trip-rows";
import { warnOfTrip } from "@/components/trips/warn-of-trip";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { plantClock, todayIso } from "@/lib/format";
import { useSave } from "@/lib/use-save";
import { driversAtom, trucksAtom } from "@/rpc/transport";
import { deliveryRecordKeys, moveRestOfTripMutation, tripBoardAtom } from "@/rpc/trips";

const BROKE_DOWN: (typeof NOT_DELIVERED_REASONS)[number] = "Truck broke down";
const NO_DRIVER = "__none";

/** The truck can't finish: what it has not delivered goes on another trip in one step. */
export function MoveRestButton({ trip, left }: { readonly trip: Trip; readonly left: number }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        <TruckIcon />
        Move what's left to another truck
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        {open && <MoveRestForm trip={trip} left={left} onDone={() => setOpen(false)} />}
      </Dialog>
    </>
  );
}

function MoveRestForm({
  trip,
  left,
  onDone,
}: {
  readonly trip: Trip;
  readonly left: number;
  readonly onDone: () => void;
}) {
  const id = useId();
  const { run, busy, error, refuse } = useSave(moveRestOfTripMutation, deliveryRecordKeys);
  const trucks = AsyncResult.getOrElse(useAtomValue(trucksAtom(false)), () => []).filter(
    (t) => t.code !== trip.truckCode,
  );
  const drivers = AsyncResult.getOrElse(useAtomValue(driversAtom(false)), () => []);
  const day = AsyncResult.getOrElse(useAtomValue(tripBoardAtom(trip.tripDate)), () => null);
  const planned = (day?.trips ?? []).filter(
    (t) => t.status === "planned" && t.truckCode !== trip.truckCode,
  );
  const [to, setTo] = useState("");
  const [driver, setDriver] = useState(NO_DRIVER);
  const [departAt, setDepartAt] = useState(
    trip.tripDate === todayIso() ? plantClock(new Date()) : "",
  );
  const [reason, setReason] = useState<string>(BROKE_DOWN);
  const truck = to.startsWith("truck:") ? to.slice("truck:".length) : null;
  const goods = left === 1 ? "The delivery" : `The ${left} deliveries`;

  const save = async () => {
    if (to === "") return refuse("Choose the truck that takes them.");
    if (reason.trim() === "") return refuse("Say why this truck can't finish.");
    const saved = await run({
      tripNo: trip.tripNo,
      to:
        truck === null
          ? { tripNo: Number(to) }
          : {
              truckCode: truck,
              driverCode: driver === NO_DRIVER ? null : driver,
              departAt: departAt === "" ? null : departAt,
            },
      reason: reason.trim(),
    });
    if (!saved) return;
    const { tripNo, truckName } = saved.value;
    toast.success(
      `${left === 1 ? "1 delivery" : `${left} deliveries`} moved to ${tripLabel(tripNo)} (${truckName})`,
    );
    warnOfTrip(saved.value);
    onDone();
  };

  return (
    <DialogContent className="sm:max-w-md">
      <DialogHead title={<>Move the rest of {tripLabel(trip.tripNo)}</>}>
        {goods} not recorded yet {left === 1 ? "goes" : "go"} on another trip. On this one{" "}
        {left === 1 ? "it shows" : "they show"} as not delivered, with the reason.
      </DialogHead>
      <Labelled id={`${id}-to`} label="Goes on">
        <Choice
          value={to}
          onChange={(next) => {
            setTo(next);
            const usual = trucks.find((t) => `truck:${t.code}` === next)?.usualDriverCode;
            setDriver(usual ?? NO_DRIVER);
          }}
          options={[
            ...planned.map(
              (t) =>
                [
                  String(t.tripNo),
                  <>
                    {tripLabel(t.tripNo)} · {t.truckName} · {freeSpaces(t)}
                  </>,
                ] as const,
            ),
            ...trucks.map((t) => [`truck:${t.code}`, <>New trip on {t.name}</>] as const),
          ]}
          placeholder="Choose a truck"
          id={`${id}-to`}
          className="w-full"
        />
      </Labelled>
      {truck !== null && (
        <div className="grid gap-4 sm:grid-cols-2">
          <Labelled id={`${id}-driver`} label="Driver">
            <Choice
              value={driver}
              onChange={setDriver}
              options={[
                [NO_DRIVER, "No driver yet"],
                ...drivers.map((d) => [d.code, d.name] as const),
              ]}
              id={`${id}-driver`}
              className="w-full"
            />
          </Labelled>
          <Labelled id={`${id}-leaves`} label="Leaves at">
            <Input
              id={`${id}-leaves`}
              type="time"
              value={departAt}
              onChange={(e) => setDepartAt(e.currentTarget.value)}
            />
          </Labelled>
        </div>
      )}
      <Labelled id={`${id}-reason`} label="Why it can't finish">
        <Input
          id={`${id}-reason`}
          list={`${id}-reasons`}
          maxLength={500}
          value={reason}
          onChange={(e) => setReason(e.currentTarget.value)}
        />
        <datalist id={`${id}-reasons`}>
          {NOT_DELIVERED_REASONS.map((r) => (
            <option key={r} value={r} />
          ))}
        </datalist>
      </Labelled>
      <Refusal message={error} plain />
      <DialogButtons onCancel={onDone} locked={busy} save="Move them" busy={busy} onSave={save} />
    </DialogContent>
  );
}
