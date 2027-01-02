import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  dayEndText,
  type IsoDate,
  minutesText,
  NOT_PLANNED_LABELS,
  type Trip,
  type TripPlanResult,
  type TripStop,
  type Truck,
  tripLabel,
  truckRoomText,
} from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { restrictionLabels } from "@/components/customers/delivery-restrictions";
import { useAppForm } from "@/components/form";
import { WhenOpen } from "@/components/links";
import { Refusal } from "@/components/refusal";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
import { describeExit } from "@/lib/errors";
import { qty } from "@/lib/format";
import { driversAtom, transportSettingsAtom, trucksAtom } from "@/rpc/transport";
import { createTripMutation, planTripsMutation, tripsKey, updateTripMutation } from "@/rpc/trips";
import { tripWeightText } from "./trip-rows";
import { UnmappedStops } from "./unmapped-addresses";
import { warnOfTrip } from "./warn-of-trip";

/** A new trip on `date` (with these despatches), or a trip to change. */
export type TripTarget =
  | { readonly kind: "new"; readonly date: string; readonly despatchNos?: ReadonlyArray<number> }
  | { readonly kind: "edit"; readonly trip: Trip };

const USUAL = "__usual";
const NONE = "__none";

const TripForm = Schema.Struct({
  truckCode: Schema.String.check(
    Schema.makeFilter((s: string) => (s === "" ? "Choose a truck" : undefined)),
  ),
  driverCode: Schema.String,
  departAt: Schema.String.check(
    Schema.isPattern(/^$|^([01]\d|2[0-3]):[0-5]\d$/, { message: "A time like 07:30" }),
  ),
  notes: Schema.String,
});

export function TripDialog({
  target,
  onOpenChange,
}: {
  readonly target: TripTarget | null;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={target !== null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {target?.kind === "edit" ? `Edit ${tripLabel(target.trip.tripNo)}` : "New trip"}
          </DialogTitle>
          <DialogDescription>
            The truck sets how much it can carry; a new trip starts with its usual driver.
          </DialogDescription>
        </DialogHeader>
        {target && <TripFields target={target} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function TripFields({
  target,
  onDone,
}: {
  readonly target: TripTarget;
  readonly onDone: () => void;
}) {
  const create = useAtomSet(createTripMutation, { mode: "promiseExit" });
  const update = useAtomSet(updateTripMutation, { mode: "promiseExit" });
  const trucks = AsyncResult.getOrElse(useAtomValue(trucksAtom(false)), () => []);
  const drivers = AsyncResult.getOrElse(useAtomValue(driversAtom(false)), () => []);
  const [error, setError] = useState<string | null>(null);
  const trip = target.kind === "edit" ? target.trip : null;
  const form = useAppForm({
    defaultValues: {
      truckCode: trip?.truckCode ?? "",
      driverCode: trip ? (trip.driverCode ?? NONE) : USUAL,
      departAt: trip?.departAt ?? "",
      notes: trip?.notes ?? "",
    },
    validators: { onChange: Schema.toStandardSchemaV1(TripForm) },
    onSubmit: async ({ value }) => {
      setError(null);
      const driverCode = value.driverCode === NONE ? null : value.driverCode;
      const departAt = value.departAt === "" ? null : value.departAt;
      const exit: Exit.Exit<Trip, unknown> =
        target.kind === "edit"
          ? await update({
              payload: {
                tripNo: target.trip.tripNo,
                truckCode: value.truckCode,
                driverCode,
                departAt,
                notes: value.notes.trim(),
              },
              reactivityKeys: [tripsKey],
            })
          : await create({
              payload: {
                tripDate: target.date as IsoDate,
                truckCode: value.truckCode,
                ...(value.driverCode === USUAL ? {} : { driverCode }),
                departAt,
                notes: value.notes.trim(),
                ...(target.despatchNos ? { despatchNos: target.despatchNos } : {}),
              },
              reactivityKeys: [tripsKey],
            });
      if (Exit.isSuccess(exit)) {
        toast.success(`${tripLabel(exit.value.tripNo)} saved`);
        warnOfTrip(exit.value);
        onDone();
      } else {
        setError(describeExit(exit));
      }
    },
  });
  const truckOptions = [
    ...trucks.map((t) => ({
      value: t.code,
      label: `${t.name}: ${truckRoomText(t)}, ${qty(t.maxWeightLb)} lb`,
    })),
    ...(trip && !trucks.some((t) => t.code === trip.truckCode)
      ? [{ value: trip.truckCode, label: trip.truckName }]
      : []),
  ];
  const driverOptions = [
    ...(trip ? [] : [{ value: USUAL, label: "The truck's usual driver" }]),
    { value: NONE, label: "No driver yet" },
    ...drivers.map((d) => ({ value: d.code, label: `${d.name} (${d.code})` })),
    ...(trip?.driverCode && !drivers.some((d) => d.code === trip.driverCode)
      ? [{ value: trip.driverCode, label: trip.driverName ?? trip.driverCode }]
      : []),
  ];
  return (
    <form
      noValidate
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit();
      }}
    >
      <form.AppField name="truckCode">
        {(f) => <f.SelectField label="Truck" options={truckOptions} placeholder="Choose a truck" />}
      </form.AppField>
      <form.AppField name="driverCode">
        {(f) => <f.SelectField label="Driver" options={driverOptions} />}
      </form.AppField>
      <form.AppField name="departAt">
        {(f) => (
          <f.TextField
            label="Leaves at"
            type="time"
            description="Leave empty for the first departure in the trip settings."
          />
        )}
      </form.AppField>
      <form.AppField name="notes">
        {(f) => <f.TextareaField label="Notes" rows={2} />}
      </form.AppField>
      <Refusal message={error} plain />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <form.AppForm>
          <form.SubmitButton>Save</form.SubmitButton>
        </form.AppForm>
      </DialogFooter>
    </form>
  );
}

/** What a truck can take, beside its name: "8 pallet spaces, 10,000 lb, tail lift". */
const truckLimits = (truck: Truck) =>
  [
    truckRoomText(truck),
    `${qty(truck.maxWeightLb)} lb`,
    ...(truck.tailLift ? ["tail lift"] : []),
    ...(truck.shortVehicle ? ["short vehicle"] : []),
  ].join(", ");

type PlannedTrip = TripPlanResult["trips"][number];
type PlannedStop = PlannedTrip["stops"][number];

const labels = (restrictions: PlannedStop["unmet"]) =>
  restrictions.map((r) => restrictionLabels[r].toLowerCase()).join(", ");

/** What the plan could not give a stop, or leaves to the office. */
const stopWarnings = (stop: PlannedStop, truckName: string): ReadonlyArray<string> => [
  ...(stop.unmet.length > 0
    ? [
        `Needs ${labels(stop.unmet)}: ${truckName} doesn't have it and no truck running could take this`,
      ]
    : []),
  ...(stop.lateMinutes > 0
    ? [`${minutesText(stop.lateMinutes)} after it is wanted (${stop.wanted ?? "its window"})`]
    : []),
  ...(stop.toArrange.length > 0 ? [`Arrange first: ${labels(stop.toArrange)}`] : []),
  ...(stop.callFirst ? ["Call before arriving"] : []),
];

/** Why a planned trip has no driver yet: the truck's usual one is on another trip then. */
const driverBusyText = (busy: NonNullable<PlannedTrip["driverBusy"]>) =>
  `No driver yet: ${busy.driverName} is on ${
    busy.tripNo === null ? "another trip of this plan" : tripLabel(busy.tripNo)
  } (${busy.truckName}) then.`;

/** How Plan the day decides, in the order it decides it (docs/transport.md, "Plan the day"). */
function PlanRules({ dayEndsAt }: { readonly dayEndsAt: string }) {
  return (
    <details className="text-sm">
      <summary className="cursor-pointer font-medium">How it plans</summary>
      <ol className="text-muted-foreground mt-1.5 list-decimal space-y-1 pl-5 text-xs">
        <li>
          A site that needs a tail lift or a short vehicle gets a truck that has it. When no truck
          running does, it goes on another and says so.
        </li>
        <li>No trip goes over the truck's pallet spaces or weight.</li>
        <li>The fewest trips that carry everything, with morning deliveries on first trips.</li>
        <li>Trucks back by {dayEndsAt} where they can be. A trip that runs past it says so.</li>
        <li>Delivery windows met where they can be, then the least driving.</li>
      </ol>
      <p className="text-muted-foreground mt-1.5 text-xs">
        Each truck's spaces, weight and tail lift, the usual times and the minutes at a stop are in{" "}
        <WhenOpen to="/setup/transport" otherwise="Setup > Transport">
          <Link to="/setup/transport" className="underline underline-offset-2">
            Setup &gt; Transport
          </Link>
        </WhenOpen>
        .
      </p>
    </details>
  );
}

/** One trip of the plan: when it runs, its load, and each stop with what to watch for. */
function PlannedTripCard({
  trip: t,
  no,
  dayEndsAt,
  stopsWithoutWeight,
}: {
  readonly trip: PlannedTrip;
  readonly no: number;
  readonly dayEndsAt: string;
  readonly stopsWithoutWeight: number;
}) {
  const late = dayEndText({ ...t, dayEndsAt });
  return (
    <section aria-label={`Planned trip ${no}`} className="rounded-lg border p-3 text-sm">
      <p className="font-medium">
        Trip {no}: {t.truckName}
      </p>
      <p className="text-muted-foreground tabular text-xs">
        {t.departAt}–{t.backAt}
        {t.backNextDay && " the next day"} · about {qty(t.totalKm)} km · {t.spots}{" "}
        {t.spots === 1 ? "spot" : "spots"} ·{" "}
        {tripWeightText({ ...t, stopsWithoutWeight, linesWithoutWeight: 0 })} ·{" "}
        {t.driverName ?? "no driver yet"}
      </p>
      {(late !== null || t.driverBusy) && (
        <ul className="text-warning-ink mt-1 space-y-0.5 text-xs font-medium">
          {late !== null && <li>{late}</li>}
          {t.driverBusy && <li>{driverBusyText(t.driverBusy)}</li>}
        </ul>
      )}
      <ol className="mt-2 list-decimal space-y-1 pl-5">
        {t.stops.map((stop) => (
          <li key={stop.despatchNo}>
            {stop.customerName}
            {stop.shipTo && ` · ${stop.shipTo}`}{" "}
            <span className="text-muted-foreground">
              · {[...(stop.city ? [stop.city] : []), `BOL ${stop.despatchNo}`].join(" · ")}
              {stop.customerPos.length > 0 && ` · PO ${stop.customerPos.join(", ")}`}
              {stop.arriveAt && ` · ETA ${stop.arriveAt}`}
              {stop.wanted && ` · wanted ${stop.wanted}`}
            </span>
            {stopWarnings(stop, t.truckName).map((warning) => (
              <span key={warning} className="text-warning-ink block text-xs">
                {warning}
              </span>
            ))}
          </li>
        ))}
      </ol>
    </section>
  );
}

const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * The planner's proposal for the day, with the planned trips it replaces and what goes with them,
 * then applying it. Trips already out stay, and so do planned ones with order lines or a pick-up.
 */
export function PlanDialog({
  date,
  open,
  onOpenChange,
  stops,
}: {
  readonly date: string;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** Every stop on the board, to name the despatches in the plan. */
  readonly stops: ReadonlyArray<TripStop>;
}) {
  const plan = useAtomSet(planTripsMutation, { mode: "promiseExit" });
  const [result, setResult] = useState<TripPlanResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Why the plan could not be used; a new one is made and shown under it. */
  const [refused, setRefused] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const [busy, setBusy] = useState(false);
  const trucks = AsyncResult.getOrElse(useAtomValue(trucksAtom(false)), () => []);
  /** Trucks left out of today's plan (in the shop, say). */
  const [resting, setResting] = useState<ReadonlyArray<string>>([]);
  /** Trucks out on a collection trip that day, which the plan leaves out unless ticked. */
  const [collecting, setCollecting] = useState<TripPlanResult["collecting"]>([]);
  const [forced, setForced] = useState<ReadonlyArray<string>>([]);
  const collectingTrip = (code: string) => collecting.find((c) => c.truckCode === code);
  const runs = (code: string) =>
    collectingTrip(code) ? forced.includes(code) : !resting.includes(code);
  const running = trucks.filter((t) => runs(t.code)).map((t) => t.code);
  const chosen = resting.length > 0 || forced.length > 0;
  const truckCodes = chosen && running.length > 0 ? { truckCodes: running } : {};
  const truckKey = running.join(",");
  const settings = AsyncResult.getOrElse(useAtomValue(transportSettingsAtom), () => null);
  /** This plan's own times; null for the usual ones in the trip settings. */
  const [leaves, setLeaves] = useState<string | null>(null);
  const [ends, setEnds] = useState<string | null>(null);
  const departAt = leaves !== null && CLOCK.test(leaves) ? leaves : null;
  const dayEndsAt = ends !== null && CLOCK.test(ends) ? ends : null;

  useEffect(() => {
    if (!open) {
      setResting([]);
      setForced([]);
      setCollecting([]);
      setRefused(null);
      setLeaves(null);
      setEnds(null);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    setResult(null);
    setError(null);
    if (truckKey === "" && chosen) {
      setError("Choose at least one truck");
      return;
    }
    let live = true;
    const codes = truckKey === "" ? [] : truckKey.split(",");
    void plan({
      payload: {
        date: date as IsoDate,
        ...(chosen ? { truckCodes: codes } : {}),
        ...(departAt === null ? {} : { departAt }),
        ...(dayEndsAt === null ? {} : { dayEndsAt }),
      },
    }).then((exit) => {
      if (!live) return;
      if (Exit.isSuccess(exit)) {
        setResult(exit.value);
        setCollecting(exit.value.collecting);
      } else setError(describeExit(exit));
    });
    return () => {
      live = false;
    };
  }, [open, date, plan, truckKey, chosen, departAt, dayEndsAt, round]);

  const apply = async () => {
    if (!result) return;
    setBusy(true);
    setRefused(null);
    const exit = await plan({
      payload: {
        date: date as IsoDate,
        apply: true,
        replaces: result.replaced.map((t) => t.tripNo),
        ...truckCodes,
        // The times this plan was made with, so what is saved is what was shown.
        departAt: result.departAt,
        dayEndsAt: result.dayEndsAt,
      },
      reactivityKeys: [tripsKey],
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      toast.success(
        `Planned ${exit.value.trips.length} trip${exit.value.trips.length === 1 ? "" : "s"}`,
      );
      onOpenChange(false);
    } else {
      // The day may have changed since: show the plan as it would be now.
      setRefused(describeExit(exit) ?? "Could not use the plan");
      setRound((n) => n + 1);
    }
  };

  const weightUnknown = (despatchNo: number) =>
    stops.some((s) => s.despatchNo === despatchNo && s.weightLb === null);
  const nameOf = (despatchNo: number) =>
    stops.find((s) => s.despatchNo === despatchNo)?.customerName ?? `BOL ${despatchNo}`;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Plan the day</DialogTitle>
          <DialogDescription>
            The fewest trips that carry everything, each in driving order. Trips already out stay,
            and so do planned trips with order lines or a pick-up on them.
          </DialogDescription>
        </DialogHeader>
        {trucks.length > 0 && (
          <fieldset className="grid gap-1.5 text-sm">
            <legend className="mb-1 font-medium">Trucks running</legend>
            <div className="flex flex-wrap gap-x-4 gap-y-1.5">
              {trucks.map((t) => (
                // biome-ignore lint/a11y/noLabelWithoutControl: the checkbox is inside
                <label key={t.code} className="flex items-center gap-2">
                  <Checkbox
                    checked={runs(t.code)}
                    onCheckedChange={(checked) =>
                      (collectingTrip(t.code) ? setForced : setResting)((prev) =>
                        (checked === true) === Boolean(collectingTrip(t.code))
                          ? [...prev, t.code]
                          : prev.filter((c) => c !== t.code),
                      )
                    }
                  />
                  <span>
                    {t.name} <span className="text-muted-foreground text-xs">{truckLimits(t)}</span>
                  </span>
                  {collectingTrip(t.code) && (
                    <span className="text-muted-foreground text-xs">
                      out collecting, {tripLabel(collectingTrip(t.code)!.tripNo)}
                    </span>
                  )}
                </label>
              ))}
            </div>
          </fieldset>
        )}
        <div className="grid grid-cols-2 gap-4">
          <div className="grid gap-1.5">
            <Label htmlFor="plan-leaves">First trucks leave</Label>
            <Input
              id="plan-leaves"
              type="time"
              value={leaves ?? settings?.departAt ?? ""}
              onChange={(e) => setLeaves(e.currentTarget.value)}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="plan-ends">Trucks back by</Label>
            <Input
              id="plan-ends"
              type="time"
              value={ends ?? settings?.dayEndsAt ?? ""}
              onChange={(e) => setEnds(e.currentTarget.value)}
            />
          </div>
          <p className="text-muted-foreground col-span-2 text-xs">For this plan only.</p>
        </div>
        <PlanRules dayEndsAt={dayEndsAt ?? settings?.dayEndsAt ?? "the end of the day"} />
        <Refusal message={refused} plain />
        {error && (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        )}
        {!result && !error && <p className="text-muted-foreground text-sm">Planning…</p>}
        {result && (
          <div className="grid gap-3">
            {result.trips.length === 0 && (
              <p className="text-muted-foreground text-sm">
                {running.length === 0 && collecting.length > 0
                  ? "Every truck is out on a collection trip: tick one to plan deliveries on it."
                  : result.notPlanned.length > 0
                    ? "No trip could be planned: nothing waiting can go on one yet. See below."
                    : "Nothing to plan for this day."}
              </p>
            )}
            {result.trips.map((t, i) => (
              <PlannedTripCard
                key={`${t.truckCode}-${i}`}
                trip={t}
                no={i + 1}
                dayEndsAt={result.dayEndsAt}
                stopsWithoutWeight={t.despatchNos.filter(weightUnknown).length}
              />
            ))}
            {result.replaced.length > 0 && (
              <section
                aria-label="Trips replaced"
                className="bg-warning-soft text-warning-ink rounded-lg px-3.5 py-3 text-sm"
              >
                <p className="font-medium">
                  Using this plan deletes {result.replaced.length} planned trip
                  {result.replaced.length === 1 ? "" : "s"}
                </p>
                <ul className="mt-1 space-y-1">
                  {result.replaced.map((t) => {
                    const off = t.despatchNos.filter((no) =>
                      result.notPlanned.some((n) => n.despatchNo === no),
                    );
                    return (
                      <li key={t.tripNo}>
                        {[
                          tripLabel(t.tripNo),
                          t.truckName,
                          t.driverName ?? "no driver",
                          ...(t.departAt ? [`leaves ${t.departAt}`] : []),
                          `${t.despatchNos.length} BOL${t.despatchNos.length === 1 ? "" : "s"}`,
                        ].join(" · ")}
                        {t.notes && <span className="block text-xs">Notes: {t.notes}</span>}
                        {off.length > 0 && (
                          <span className="block text-xs">
                            Comes off and waits for a trip:{" "}
                            {off.map((no) => `${nameOf(no)} · ${no}`).join(", ")}
                          </span>
                        )}
                      </li>
                    );
                  })}
                </ul>
                <p className="mt-1 text-xs">
                  Their BOLs go on the trips above. Drivers, leaving times and notes set on them are
                  lost: the new trips start with each truck's usual driver.
                </p>
              </section>
            )}
            {result.kept.length > 0 && (
              <p className="text-muted-foreground text-sm">
                {result.kept.map(tripLabel).join(", ")}{" "}
                {result.kept.length === 1
                  ? "has order lines or a pick-up on it, so it stays as planned"
                  : "have order lines or a pick-up on them, so they stay as planned"}
                . A truck takes its next trip when it is back.
              </p>
            )}
            <UnmappedStops
              stops={result.notPlanned.flatMap((n) =>
                n.reason === "no_location"
                  ? stops.filter((s) => s.despatchNo === n.despatchNo)
                  : [],
              )}
              all={result.trips.length === 0}
              onSaved={() => setRound((n) => n + 1)}
            />
            {result.notPlanned.length > 0 && (
              <section aria-label="Not planned" className="text-sm">
                <p className="font-medium">Not planned</p>
                <ul className="mt-1 space-y-0.5">
                  {result.notPlanned.map((n) => (
                    <li key={n.despatchNo}>
                      {nameOf(n.despatchNo)}{" "}
                      <span className="text-muted-foreground">
                        · {n.despatchNo} · {NOT_PLANNED_LABELS[n.reason]}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            disabled={!result || result.trips.length === 0 || busy}
            onClick={() => void apply()}
          >
            Use this plan
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
