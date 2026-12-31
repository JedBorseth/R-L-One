import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  addressText,
  type CustomerCode,
  type IsoDate,
  mapsSearchUrl,
  NOT_PLANNED_LABELS,
  parseLocation,
  type Trip,
  type TripPlanResult,
  type TripStop,
  tripLabel,
} from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { useAppForm } from "@/components/form";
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
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { qty } from "@/lib/format";
import {
  customersListKey,
  updateCustomerMutation,
  updateDeliveryAddressMutation,
} from "@/rpc/customers";
import { driversAtom, trucksAtom } from "@/rpc/transport";
import { createTripMutation, planTripsMutation, tripsKey, updateTripMutation } from "@/rpc/trips";
import { tripWeightText } from "./trip-rows";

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
        onDone();
      } else {
        setError(describeExit(exit));
      }
    },
  });
  const truckOptions = [
    ...trucks.map((t) => ({
      value: t.code,
      label: `${t.name} (${t.floorSpots} spots, ${qty(t.maxWeightLb)} lb)`,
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
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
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

/**
 * The planner's proposal for the day, with the planned trips it replaces and what goes with them,
 * then applying it. Trips already out stay, and so do planned ones with order lines or a pick-up.
 */
/**
 * The addresses a plan leaves out because RL One doesn't know where they are, each once: how many,
 * a link that looks the address up on Google Maps, and the box to paste the place back into. It is
 * kept on the address, so it is asked once. RL One calls no map service itself (docs/transport.md).
 */
function UnmappedAddresses({
  stops,
  all,
  onSaved,
}: {
  readonly stops: ReadonlyArray<TripStop>;
  /** Nothing at all could be planned. */
  readonly all: boolean;
  readonly onSaved: () => void;
}) {
  const places = [
    ...new Map(
      stops.map((s) => [`${s.customerCode}|${s.deliveryAddressId ?? "account"}`, s] as const),
    ),
  ];
  if (places.length === 0) return null;
  const bols = stops.length === 1 ? "1 BOL" : `${stops.length} BOLs`;
  return (
    <section
      aria-label="Not on the map"
      className="bg-warning-soft text-warning-ink rounded-lg px-3.5 py-3 text-sm"
    >
      <p className="font-medium">
        {places.length === 1
          ? "1 address has no place on the map"
          : `${places.length} addresses have no place on the map`}
        , so {all ? "nothing can be planned to them" : `${bols} can't be planned`}
      </p>
      <p className="mt-1 text-xs">
        Look each up on Google Maps, copy the link from the address bar once the place is open, and
        paste it here. It is kept on the address for next time.
      </p>
      <ul className="mt-2 space-y-2.5">
        {places.map(([key, stop]) => (
          <UnmappedAddress key={key} stop={stop} onSaved={onSaved} />
        ))}
      </ul>
    </section>
  );
}

function saveProblem<A, E>(exit: Exit.Exit<A, E>): string | null {
  return Exit.isSuccess(exit) ? null : (describeExit(exit) ?? "Could not save the place");
}

function UnmappedAddress({
  stop,
  onSaved,
}: {
  readonly stop: TripStop;
  readonly onSaved: () => void;
}) {
  const { canCall } = useAccess();
  const saveAddress = useAtomSet(updateDeliveryAddressMutation, { mode: "promiseExit" });
  const saveAccount = useAtomSet(updateCustomerMutation, { mode: "promiseExit" });
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const name = stop.deliverTo.name || stop.customerName;
  const address = addressText(stop.deliverTo);
  const save = async () => {
    const location = parseLocation(text);
    if (location === null) {
      setError("No place in that. Open the place on Google Maps and copy the link again.");
      return;
    }
    setBusy(true);
    setError(null);
    const reactivityKeys = [tripsKey, customersListKey];
    const problem =
      stop.deliveryAddressId == null
        ? saveProblem(
            await saveAccount({
              payload: { code: stop.customerCode as CustomerCode, location },
              reactivityKeys,
            }),
          )
        : saveProblem(
            await saveAddress({
              payload: { id: stop.deliveryAddressId, location },
              reactivityKeys,
            }),
          );
    setBusy(false);
    if (problem === null) onSaved();
    else setError(problem);
  };
  return (
    <li className="space-y-1">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <span className="font-medium">{name}</span>
        <span className="text-xs">{address || "no address on file"}</span>
        {address && (
          <a
            href={mapsSearchUrl(address)}
            target="_blank"
            rel="noreferrer"
            className="text-xs underline underline-offset-2"
            aria-label={`Look up ${name} on Google Maps`}
          >
            Look it up
          </a>
        )}
      </div>
      {canCall(stop.deliveryAddressId == null ? "updateCustomer" : "updateDeliveryAddress") && (
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <Input
            aria-label={`Place on the map for ${name}`}
            placeholder="Paste the Google Maps link"
            className="bg-background text-foreground h-8 text-sm"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <Button type="submit" size="sm" variant="outline" disabled={busy || text.trim() === ""}>
            Save
          </Button>
        </form>
      )}
      {error && (
        <p role="alert" className="text-critical-ink text-xs">
          {error}
        </p>
      )}
    </li>
  );
}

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

  useEffect(() => {
    if (!open) {
      setResting([]);
      setForced([]);
      setCollecting([]);
      setRefused(null);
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
      payload: { date: date as IsoDate, ...(chosen ? { truckCodes: codes } : {}) },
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
  }, [open, date, plan, truckKey, chosen, round]);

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
            The fewest trips by floor spots and weight, morning deliveries first, each in driving
            order. Trips already out stay, and so do planned trips with order lines or a pick-up on
            them.
          </DialogDescription>
        </DialogHeader>
        {(trucks.length > 1 || collecting.length > 0) && (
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
                  {t.name}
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
        {(refused ?? error) && (
          <p role="alert" className="text-destructive text-sm">
            {[refused, error].filter(Boolean).join(". ")}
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
              <section
                key={`${t.truckCode}-${i}`}
                aria-label={`Planned trip ${i + 1}`}
                className="rounded-lg border p-3 text-sm"
              >
                <p className="font-medium">
                  Trip {i + 1}: {t.truckName}
                </p>
                <p className="text-muted-foreground tabular text-xs">
                  {t.departAt}–{t.backAt} · about {qty(t.totalKm)} km · {t.spots} spots ·{" "}
                  {tripWeightText({
                    ...t,
                    stopsWithoutWeight: t.despatchNos.filter(weightUnknown).length,
                    linesWithoutWeight: 0,
                  })}{" "}
                  · {t.driverName ?? "no driver yet"}
                </p>
                <ol className="mt-2 list-decimal space-y-0.5 pl-5">
                  {t.despatchNos.map((no) => (
                    <li key={no}>
                      {nameOf(no)} <span className="text-muted-foreground">· {no}</span>
                    </li>
                  ))}
                </ol>
              </section>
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
            <UnmappedAddresses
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
