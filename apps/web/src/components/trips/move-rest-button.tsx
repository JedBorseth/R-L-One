import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { NOT_DELIVERED_REASONS, type Trip, tripLabel } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Loader2Icon, TruckIcon } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { ErrorText } from "@/components/delivery/delivery-record-dialogs";
import { freeSpaces } from "@/components/trips/trip-rows";
import { warnOfTrip } from "@/components/trips/warn-of-trip";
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
import { describeExit } from "@/lib/errors";
import { plantClock, todayIso } from "@/lib/format";
import { driversAtom, trucksAtom } from "@/rpc/transport";
import { deliveryRecordKeys, moveRestOfTripMutation, tripBoardAtom } from "@/rpc/trips";

const BROKE_DOWN: (typeof NOT_DELIVERED_REASONS)[number] = "Truck broke down";
const NO_DRIVER = "__none";

/**
 * The truck can't finish (docs/transport.md, "Moving the rest of a trip"): what it has not
 * delivered goes on another trip in one step, instead of one BOL at a time.
 */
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
  const move = useAtomSet(moveRestOfTripMutation, { mode: "promiseExit" });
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
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const truck = to.startsWith("truck:") ? to.slice("truck:".length) : null;
  const goods = left === 1 ? "The delivery" : `The ${left} deliveries`;

  const save = async () => {
    if (to === "") return setError("Choose the truck that takes them.");
    if (reason.trim() === "") return setError("Say why this truck can't finish.");
    setBusy(true);
    setError(null);
    const exit = await move({
      payload: {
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
      },
      reactivityKeys: deliveryRecordKeys,
    });
    setBusy(false);
    if (Exit.isFailure(exit)) return setError(describeExit(exit) ?? "Could not move them");
    toast.success(
      `${left === 1 ? "1 delivery" : `${left} deliveries`} moved to ${tripLabel(exit.value.tripNo)} (${exit.value.truckName})`,
    );
    warnOfTrip(exit.value);
    onDone();
  };

  return (
    <DialogContent className="sm:max-w-md">
      <DialogHeader>
        <DialogTitle>Move the rest of {tripLabel(trip.tripNo)}</DialogTitle>
        <DialogDescription>
          {goods} not recorded yet {left === 1 ? "goes" : "go"} on another trip. On this one{" "}
          {left === 1 ? "it shows" : "they show"} as not delivered, with the reason.
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-2">
        <Label htmlFor={`${id}-to`}>Goes on</Label>
        <Select
          value={to}
          onValueChange={(next) => {
            setTo(next);
            const usual = trucks.find((t) => `truck:${t.code}` === next)?.usualDriverCode;
            setDriver(usual ?? NO_DRIVER);
          }}
        >
          <SelectTrigger id={`${id}-to`} className="w-full">
            <SelectValue placeholder="Choose a truck" />
          </SelectTrigger>
          <SelectContent>
            {planned.map((t) => (
              <SelectItem key={t.tripNo} value={String(t.tripNo)}>
                {tripLabel(t.tripNo)} · {t.truckName} · {freeSpaces(t)}
              </SelectItem>
            ))}
            {trucks.map((t) => (
              <SelectItem key={t.code} value={`truck:${t.code}`}>
                New trip on {t.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {truck !== null && (
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="grid gap-2">
            <Label htmlFor={`${id}-driver`}>Driver</Label>
            <Select value={driver} onValueChange={setDriver}>
              <SelectTrigger id={`${id}-driver`} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NO_DRIVER}>No driver yet</SelectItem>
                {drivers.map((d) => (
                  <SelectItem key={d.code} value={d.code}>
                    {d.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-2">
            <Label htmlFor={`${id}-leaves`}>Leaves at</Label>
            <Input
              id={`${id}-leaves`}
              type="time"
              value={departAt}
              onChange={(e) => setDepartAt(e.currentTarget.value)}
            />
          </div>
        </div>
      )}
      <div className="grid gap-2">
        <Label htmlFor={`${id}-reason`}>Why it can't finish</Label>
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
      </div>
      {error && <ErrorText>{error}</ErrorText>}
      <DialogFooter>
        <Button variant="outline" disabled={busy} onClick={onDone}>
          Cancel
        </Button>
        <Button disabled={busy} onClick={() => void save()}>
          {busy && <Loader2Icon className="animate-spin" />}
          Move them
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}
