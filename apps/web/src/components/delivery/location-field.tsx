import { type GeoPoint, mapsStopUrl, parseLocation } from "@rl-one/domain";
import * as Schema from "effect/Schema";
import { MapPinIcon } from "lucide-react";
import { useFieldContext } from "@/components/form";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";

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
 * Where a ship-to (or the plant) is: paste a Google Maps link or type "lat, lng". Trip
 * planning measures distances from it; RL One calls no map service.
 */
export function LocationField({ label = "Location on the map" }: { readonly label?: string }) {
  const field = useFieldContext<string>();
  const text = field.state.value ?? "";
  const point = locationOf(text);
  const invalid = text.trim() !== "" && point === null;
  return (
    <Field data-invalid={invalid || undefined}>
      <FieldLabel htmlFor={field.name}>{label}</FieldLabel>
      <Input
        id={field.name}
        name={field.name}
        value={text}
        placeholder="Paste a Google Maps link, or 49.0523, -122.3787"
        onBlur={field.handleBlur}
        onChange={(e) => field.handleChange(e.target.value)}
        aria-invalid={invalid || undefined}
      />
      {invalid ? (
        <FieldError>
          No location in that. Open the place in Google Maps and copy the link from the address bar,
          or right-click the pin and copy its numbers.
        </FieldError>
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
