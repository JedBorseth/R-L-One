import { addressMoved, type GeoPoint, mapsStopUrl, parseLocation } from "@rl-one/domain";
import { useStore } from "@tanstack/react-form";
import * as Schema from "effect/Schema";
import { MapPinIcon } from "lucide-react";
import { useFieldContext } from "@/components/form";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { afterPress } from "@/lib/after-press";

/** A point as the location field shows it: "49.052300, -122.378700"; "" for none. */
export const locationText = (point: GeoPoint | null): string =>
  point ? `${point.lat.toFixed(6)}, ${point.lng.toFixed(6)}` : "";

/** The field's text as a point: null when empty (the text is checked by `LocationText`). */
export const locationOf = (text: string): GeoPoint | null =>
  text.trim() === "" ? null : parseLocation(text);

/** Empty, or a Google Maps link or "lat, lng" with a point in it. */
export const LocationText = Schema.String.check(
  Schema.makeFilter((text: string) =>
    text.trim() === "" || parseLocation(text) !== null
      ? undefined
      : "Paste a Google Maps link with the place in it, or type lat, lng",
  ),
);

/**
 * Why a pasted link gave no place. Google's Share button gives a short link with no place in it, so
 * that one is opened first and copied from the address bar.
 */
export const locationHelp = (text: string) =>
  /goo\.gl/i.test(text)
    ? "That short link doesn't say where the place is. Open it in a browser, wait for the map, then copy the long link from the address bar. Or right-click the place on the map and click the two numbers at the top to copy them."
    : "No location in that. Open the place in Google Maps and copy the link from the address bar, or right-click the place on the map and copy its two numbers.";

/** An address form with a location: what it holds of both. */
interface PlacedForm {
  readonly address: string;
  readonly city: string;
  readonly region: string;
  readonly postcode: string;
  readonly location: string;
}

const hasPlace = (values: unknown): values is PlacedForm =>
  typeof values === "object" &&
  values !== null &&
  ["address", "city", "region", "postcode", "location"].every(
    (key) => typeof (values as Record<string, unknown>)[key] === "string",
  );

const placeOf = (form: PlacedForm) => ({ ...form, addressLines: [form.address] });

/** Staff said the old place still stands: a space after it, which reads the same. */
const KEPT = " ";

/**
 * The location to send when the address changed since its form opened: null while the place shown
 * is still the old address's, and the one typed or kept otherwise. Nothing when the address is
 * where it was, and the location goes as any field does.
 */
export const movedPin = (
  value: PlacedForm,
  opened: PlacedForm,
): { readonly location?: GeoPoint | null } =>
  !addressMoved(placeOf(opened), placeOf(value))
    ? {}
    : { location: value.location === opened.location ? null : locationOf(value.location) };

/**
 * Where a ship-to (or the plant) is: paste a Google Maps link or type "lat, lng". Trip
 * planning measures distances from it; RL One calls no map service. In a form with the address, it
 * says when the place is still the old address's: saving clears it, unless staff keep it.
 */
export function LocationField({ label = "Location on the map" }: { readonly label?: string }) {
  const field = useFieldContext<string>();
  const text = field.state.value ?? "";
  const point = locationOf(text);
  const invalid = text.trim() !== "" && point === null;
  const opened: unknown = field.form.options.defaultValues;
  const left = useStore(
    field.form.store,
    (s) =>
      hasPlace(opened) &&
      hasPlace(s.values) &&
      opened.location !== "" &&
      movedPin(s.values, opened).location === null &&
      s.values.location === opened.location,
  );
  return (
    <Field data-invalid={invalid || undefined}>
      <FieldLabel htmlFor={field.name}>{label}</FieldLabel>
      <Input
        id={field.name}
        name={field.name}
        value={text}
        placeholder="Paste a Google Maps link, or 49.0523, -122.3787"
        onBlur={() => afterPress(field.handleBlur)}
        onChange={(e) => field.handleChange(e.target.value)}
        aria-invalid={invalid || undefined}
      />
      {invalid ? (
        <FieldError>{locationHelp(text)}</FieldError>
      ) : left ? (
        <FieldDescription className="text-warning-ink" role="status">
          The address has changed and this place is the old one's, so saving clears it. Paste the
          new place, or{" "}
          <Button
            type="button"
            variant="link"
            className="h-auto p-0 text-sm"
            onClick={() => field.handleChange(`${text}${KEPT}`)}
          >
            keep this place
          </Button>
          .
        </FieldDescription>
      ) : point ? (
        <FieldDescription>
          <a
            href={mapsStopUrl(point)}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 hover:underline"
          >
            <MapPinIcon className="size-3.5" />
            {locationText(point)}
          </a>
        </FieldDescription>
      ) : (
        <FieldDescription>Used to plan trips. Optional.</FieldDescription>
      )}
    </Field>
  );
}
