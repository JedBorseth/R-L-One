import { addressMoved, type GeoPoint, type PlaceParts } from "@rl-one/domain";

/**
 * An address that moves leaves its place on the map behind, or a trip would be planned to the old
 * town: the location is cleared unless the save gives one (docs/transport.md, "Locations").
 */
export const withPin = <
  Input extends PlaceParts & { readonly location?: GeoPoint | null | undefined },
>(
  input: Input,
  saved: PlaceParts | null | undefined,
): Input | (Input & { readonly location: null }) =>
  input.location === undefined &&
  saved &&
  addressMoved(saved, {
    addressLines: input.addressLines ?? saved.addressLines,
    city: input.city ?? saved.city,
    region: input.region ?? saved.region,
    postcode: input.postcode ?? saved.postcode,
  })
    ? { ...input, location: null }
    : input;
