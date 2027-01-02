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
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { restrictionLabels } from "@/components/customers/delivery-restrictions";
import { DialogButtons, DialogHead } from "@/components/dialog-parts";
import { Labelled } from "@/components/field-box";
import { Refusal } from "@/components/refusal";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { describeExit } from "@/lib/errors";
import { qty } from "@/lib/format";
import { useSave } from "@/lib/use-save";
import { transportSettingsAtom, trucksAtom } from "@/rpc/transport";
import { createTripMutation, planTripsMutation, tripsKey, updateTripMutation } from "@/rpc/trips";
import { TripForm, TripFormDialog } from "./trip-form";
import { counted, tripWeightText } from "./trip-rows";
import { UnmappedStops } from "./unmapped-addresses";
import { warnOfTrip } from "./warn-of-trip";

/** A new trip on `date` (with these despatches), or a trip to change. */
export type TripTarget =
  | { readonly kind: "new"; readonly date: string; readonly despatchNos?: ReadonlyArray<number> }
  | { readonly kind: "edit"; readonly trip: Trip };

export function TripDialog({
  target,
  onOpenChange,
}: {
  readonly target: TripTarget | null;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <TripFormDialog
      target={target}
      onOpenChange={onOpenChange}
      title="New trip"
      about="The truck sets how much it can carry; a new trip starts with its usual driver."
    >
      {target && <TripFields target={target} onDone={() => onOpenChange(false)} />}
    </TripFormDialog>
  );
}

function TripFields({
  target,
  onDone,
}: {
  readonly target: TripTarget;
  readonly onDone: () => void;
}) {
  const create = useSave(createTripMutation, [tripsKey]);
  const update = useSave(updateTripMutation, [tripsKey]);
  return (
    <TripForm
      trip={target.kind === "edit" ? target.trip : null}
      date={target.kind === "edit" ? target.trip.tripDate : target.date}
      truckText={(t) => `${t.name}: ${truckRoomText(t)}, ${qty(t.maxWeightLb)} lb`}
      error={create.error ?? update.error}
      save={({ tripDate, ...values }) =>
        target.kind === "edit"
          ? update.run({ tripNo: target.trip.tripNo, ...values })
          : create.run({
              tripDate,
              ...values,
              ...(target.despatchNos ? { despatchNos: target.despatchNos } : {}),
            })
      }
      onSaved={(trip) => {
        warnOfTrip(trip);
        onDone();
      }}
      onCancel={onDone}
    />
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
const stopWarnings = (stop: PlannedStop, truckName: string): ReadonlyArray<string> =>
  [
    stop.unmet.length > 0 &&
      `Needs ${labels(stop.unmet)}: ${truckName} doesn't have it and no truck running could take this`,
    stop.lateMinutes > 0 &&
      `${minutesText(stop.lateMinutes)} after it is wanted (${stop.wanted ?? "its window"})`,
    stop.toArrange.length > 0 && `Arrange first: ${labels(stop.toArrange)}`,
    stop.callFirst && "Call before arriving",
  ].filter((w) => w !== false);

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
        <Link to="/setup/transport" className="underline underline-offset-2">
          Setup &gt; Transport
        </Link>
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
        {t.backNextDay && " the next day"} · about {qty(t.totalKm)} km · {counted(t.spots, "spot")}{" "}
        · {tripWeightText({ ...t, stopsWithoutWeight, linesWithoutWeight: 0 })} ·{" "}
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
const clock = (typed: string | null) => (typed !== null && CLOCK.test(typed) ? typed : null);

/** What is chosen for this plan only: trucks left out, trucks taken off collecting, and its times. */
const USUAL: {
  readonly resting: ReadonlyArray<string>;
  readonly forced: ReadonlyArray<string>;
  readonly leaves: string | null;
  readonly ends: string | null;
} = { resting: [], forced: [], leaves: null, ends: null };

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
  const { run, busy, error: refused, refuse } = useSave(planTripsMutation, [tripsKey]);
  const [result, setResult] = useState<TripPlanResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const again = () => setRound((n) => n + 1);
  const trucks = AsyncResult.getOrElse(useAtomValue(trucksAtom(false)), () => []);
  const settings = AsyncResult.getOrElse(useAtomValue(transportSettingsAtom), () => null);
  const [picks, setPicks] = useState(USUAL);
  const pick = (patch: Partial<typeof USUAL>) => setPicks((now) => ({ ...now, ...patch }));
  /** Trucks out on a collection trip that day, which the plan leaves out unless ticked. */
  const [collecting, setCollecting] = useState<TripPlanResult["collecting"]>([]);
  const collectingTrip = (code: string) => collecting.find((c) => c.truckCode === code);
  const runs = (code: string) =>
    collectingTrip(code) ? picks.forced.includes(code) : !picks.resting.includes(code);
  const running = trucks.filter((t) => runs(t.code)).map((t) => t.code);
  const chosen = picks.resting.length > 0 || picks.forced.length > 0;
  const truckKey = running.join(",");
  const departAt = clock(picks.leaves);
  const dayEndsAt = clock(picks.ends);

  useEffect(() => {
    if (open) return;
    setPicks(USUAL);
    setCollecting([]);
    refuse(null);
  }, [open, refuse]);

  useEffect(() => {
    if (!open) return;
    setResult(null);
    setError(null);
    if (truckKey === "" && chosen) return setError("Choose at least one truck");
    let live = true;
    void plan({
      payload: {
        date: date as IsoDate,
        ...(chosen ? { truckCodes: truckKey.split(",") } : {}),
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
    const planned = await run({
      date: date as IsoDate,
      apply: true,
      replaces: result.replaced.map((t) => t.tripNo),
      ...(chosen ? { truckCodes: running } : {}),
      // The times this plan was made with, so what is saved is what was shown.
      departAt: result.departAt,
      dayEndsAt: result.dayEndsAt,
    });
    // The day may have changed since: under why it was refused, the plan as it would be now.
    if (!planned) return again();
    toast.success(`Planned ${counted(planned.value.trips.length, "trip")}`);
    onOpenChange(false);
  };

  const weightUnknown = (despatchNo: number) =>
    stops.some((s) => s.despatchNo === despatchNo && s.weightLb === null);
  const nameOf = (despatchNo: number) =>
    stops.find((s) => s.despatchNo === despatchNo)?.customerName ?? `BOL ${despatchNo}`;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHead title="Plan the day">
          The fewest trips that carry everything, each in driving order. Trips already out stay, and
          so do planned trips with order lines or a pick-up on them.
        </DialogHead>
        {trucks.length > 0 && (
          <fieldset className="grid gap-1.5 text-sm">
            <legend className="mb-1 font-medium">Trucks running</legend>
            <div className="flex flex-wrap gap-x-4 gap-y-1.5">
              {trucks.map((t) => (
                // biome-ignore lint/a11y/noLabelWithoutControl: the checkbox is inside
                <label key={t.code} className="flex items-center gap-2">
                  <Checkbox
                    checked={runs(t.code)}
                    onCheckedChange={(checked) => {
                      const out = Boolean(collectingTrip(t.code));
                      const list = out ? "forced" : "resting";
                      pick({
                        [list]:
                          (checked === true) === out
                            ? [...picks[list], t.code]
                            : picks[list].filter((c) => c !== t.code),
                      });
                    }}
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
          {(
            [
              ["leaves", "First trucks leave", settings?.departAt],
              ["ends", "Trucks back by", settings?.dayEndsAt],
            ] as const
          ).map(([key, label, usual]) => (
            <Labelled key={key} tight id={`plan-${key}`} label={label}>
              <Input
                id={`plan-${key}`}
                type="time"
                value={picks[key] ?? usual ?? ""}
                onChange={(e) => pick({ [key]: e.currentTarget.value })}
              />
            </Labelled>
          ))}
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
                  Using this plan deletes {counted(result.replaced.length, "planned trip")}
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
                          counted(t.despatchNos.length, "BOL"),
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
              onSaved={again}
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
        <DialogButtons
          onCancel={() => onOpenChange(false)}
          save="Use this plan"
          disabled={!result || result.trips.length === 0 || busy}
          onSave={() => void apply()}
        />
      </DialogContent>
    </Dialog>
  );
}
