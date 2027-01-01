import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  addressText,
  type CustomerCode,
  mapsSearchUrl,
  parseLocation,
  type TripStop,
  type UnmappedPlace,
} from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useState } from "react";
import { toast } from "sonner";
import { locationHelp } from "@/components/delivery/location-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { formatDate } from "@/lib/format";
import {
  customersListKey,
  updateCustomerMutation,
  updateDeliveryAddressMutation,
} from "@/rpc/customers";
import { tripsKey, unmappedPlacesAtom } from "@/rpc/trips";

/** An address RL One has no place for, and how it is named. */
type Unplaced = Pick<TripStop, "customerCode" | "customerName" | "deliverTo"> & {
  readonly deliveryAddressId?: number | null | undefined;
};

const keyOf = (place: Unplaced) => `${place.customerCode}|${place.deliveryAddressId ?? "account"}`;

const HOW =
  "Look each up on Google Maps, copy the link from the address bar once the place is open, and paste it here. It is kept on the address for next time.";

/**
 * The addresses a plan leaves out because RL One doesn't know where they are, each once: how many,
 * a link that looks the address up on Google Maps, and the box to paste the place back into. It is
 * kept on the address, so it is asked once. RL One calls no map service itself (docs/transport.md).
 */
export function UnmappedStops({
  stops,
  all,
  onSaved,
}: {
  readonly stops: ReadonlyArray<TripStop>;
  /** Nothing at all could be planned. */
  readonly all: boolean;
  readonly onSaved: () => void;
}) {
  const places = [...new Map(stops.map((s) => [keyOf(s), s] as const))];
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
      <p className="mt-1 text-xs">{HOW}</p>
      <ul className="mt-2 space-y-2.5">
        {places.map(([key, stop]) => (
          <UnmappedAddress key={key} place={stop} onSaved={onSaved} />
        ))}
      </ul>
    </section>
  );
}

/** How many of the list show before "Show all". */
const FIRST = 5;

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** What is to go there: "2 BOLs and 1 order line, next 12/11/26". */
const waitingText = (place: UnmappedPlace) =>
  `${[
    ...(place.bols > 0 ? [count(place.bols, "BOL", "BOLs")] : []),
    ...(place.orderLines > 0 ? [count(place.orderLines, "order line", "order lines")] : []),
  ].join(" and ")}, next ${formatDate(place.nextOn)}`;

/**
 * Every address with something to deliver on our trucks and no place on the map, whatever day it
 * is for, so it can be placed before the day is planned (docs/transport.md, "Locations").
 */
export function UnmappedPlaces() {
  const places = AsyncResult.getOrElse(useAtomValue(unmappedPlacesAtom), () => []);
  const [all, setAll] = useState(false);
  if (places.length === 0) return null;
  const shown = all ? places : places.slice(0, FIRST);
  return (
    <details className="bg-card shadow-card rounded-xl p-4 text-sm">
      <summary className="cursor-pointer font-medium">
        {count(places.length, "address", "addresses")} not on the map
      </summary>
      <p className="text-muted-foreground mt-2">
        Goods are to go there on our trucks, but a trip there has no times and Plan the day leaves
        it out. {HOW}
      </p>
      <ul className="mt-3 space-y-3" aria-label="Addresses not on the map">
        {shown.map((place) => (
          <UnmappedAddress
            key={keyOf(place)}
            place={place}
            waiting={waitingText(place)}
            onSaved={() =>
              toast.success(`${place.deliverTo.name || place.customerName} is on the map`)
            }
          />
        ))}
      </ul>
      {!all && places.length > FIRST && (
        <Button variant="outline" size="sm" className="mt-3" onClick={() => setAll(true)}>
          Show all {places.length}
        </Button>
      )}
    </details>
  );
}

function saveProblem<A, E>(exit: Exit.Exit<A, E>): string | null {
  return Exit.isSuccess(exit) ? null : (describeExit(exit) ?? "Could not save the place");
}

function UnmappedAddress({
  place,
  waiting,
  onSaved,
}: {
  readonly place: Unplaced;
  /** What is to go there. */
  readonly waiting?: string;
  readonly onSaved: () => void;
}) {
  const { canCall } = useAccess();
  const saveAddress = useAtomSet(updateDeliveryAddressMutation, { mode: "promiseExit" });
  const saveAccount = useAtomSet(updateCustomerMutation, { mode: "promiseExit" });
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const name = place.deliverTo.name || place.customerName;
  const address = addressText(place.deliverTo);
  const save = async () => {
    const location = parseLocation(text);
    if (location === null) {
      setError(locationHelp(text));
      return;
    }
    setBusy(true);
    setError(null);
    const reactivityKeys = [tripsKey, customersListKey];
    const problem =
      place.deliveryAddressId == null
        ? saveProblem(
            await saveAccount({
              payload: { code: place.customerCode as CustomerCode, location },
              reactivityKeys,
            }),
          )
        : saveProblem(
            await saveAddress({
              payload: { id: place.deliveryAddressId, location },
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
        {waiting && <span className="text-muted-foreground text-xs">{waiting}</span>}
      </div>
      {canCall(place.deliveryAddressId == null ? "updateCustomer" : "updateDeliveryAddress") && (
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
