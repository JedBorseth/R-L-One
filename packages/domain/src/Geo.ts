import * as Schema from "effect/Schema";

/**
 * Locations and Google Maps links for transport (docs/transport.md). RL One calls no map
 * service: staff paste a Google Maps link or "lat, lng" for a ship-to, distances are
 * straight lines times a road factor (labelled "estimated"), and navigation is a plain
 * Google Maps directions link, which gives the driver real roads and traffic.
 */

/** A point on the map, in decimal degrees. */
export const GeoPoint = Schema.Struct({
  lat: Schema.Number.check(Schema.isBetween({ minimum: -90, maximum: 90 })),
  lng: Schema.Number.check(Schema.isBetween({ minimum: -180, maximum: 180 })),
});
export type GeoPoint = typeof GeoPoint.Type;

const point = (a: number, b: number): GeoPoint | null => {
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  // Pasted the other way round: "lng, lat".
  if (Math.abs(a) > 90 && Math.abs(b) <= 90) [a, b] = [b, a];
  if (Math.abs(a) > 90 || Math.abs(b) > 180 || (a === 0 && b === 0)) return null;
  return { lat: Number(a.toFixed(6)), lng: Number(b.toFixed(6)) };
};

const NUM = String.raw`(-?\d{1,3}(?:\.\d+)?)`;

/**
 * A point from a pasted Google Maps link, "lat, lng", or degrees-minutes-seconds; null when
 * the text holds none (a short maps.app.goo.gl link carries no coordinates). In a place link
 * the pin (`!3d…!4d…`) wins over the map's centre (`@…`).
 */
export const parseLocation = (text: string): GeoPoint | null => {
  let s = text.trim();
  if (s === "") return null;
  try {
    s = decodeURIComponent(s.replace(/\+/g, " "));
  } catch {
    // keep the raw text
  }
  let m = /!3d(-?\d{1,3}(?:\.\d+)?)!4d(-?\d{1,3}(?:\.\d+)?)/.exec(s);
  if (m) return point(Number(m[1]), Number(m[2]));
  m = new RegExp(
    String.raw`[?&](?:q|query|ll|destination|daddr|center)=(?:loc:)?\s*${NUM}\s*,\s*${NUM}`,
  ).exec(s);
  if (m) return point(Number(m[1]), Number(m[2]));
  m = /\/(?:search|place|dir)\/\s*(-?\d{1,3}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)/.exec(s);
  if (m) return point(Number(m[1]), Number(m[2]));
  m = /@(-?\d{1,3}\.\d+),\s*(-?\d{1,3}\.\d+)/.exec(s);
  if (m) return point(Number(m[1]), Number(m[2]));
  m =
    /(\d{1,3})°\s*(\d{1,2})['′]\s*(\d{1,2}(?:\.\d+)?)["″]?\s*([NS])[\s,]+(\d{1,3})°\s*(\d{1,2})['′]\s*(\d{1,2}(?:\.\d+)?)["″]?\s*([EW])/i.exec(
      s,
    );
  if (m) {
    const lat =
      (Number(m[1]) + Number(m[2]) / 60 + Number(m[3]) / 3600) * (/s/i.test(m[4]!) ? -1 : 1);
    const lng =
      (Number(m[5]) + Number(m[6]) / 60 + Number(m[7]) / 3600) * (/w/i.test(m[8]!) ? -1 : 1);
    return point(lat, lng);
  }
  if (/:\/\//.test(s) || /^www\./i.test(s)) return null;
  m = /(-?\d{1,3}\.\d+)\s*[,;\s]\s*(-?\d{1,3}\.\d+)/.exec(s);
  return m ? point(Number(m[1]), Number(m[2])) : null;
};

/** Straight-line distance in km (haversine). */
export const straightKm = (a: GeoPoint, b: GeoPoint): number => {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
};

/** "49.052300,-122.378700", or an address as typed. */
export type MapStop = GeoPoint | string;

const place = (p: MapStop) =>
  typeof p === "string" ? encodeURIComponent(p) : `${p.lat.toFixed(6)},${p.lng.toFixed(6)}`;

/** Directions to one stop from wherever the phone is. */
export const mapsStopUrl = (stop: MapStop): string =>
  `https://www.google.com/maps/dir/?api=1&destination=${place(stop)}&travelmode=driving`;

/** An address looked up on Google Maps, to copy its place back as a location. */
export const mapsSearchUrl = (address: string): string =>
  `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`;

/** The most waypoints one Google Maps directions link takes. */
export const MAPS_MAX_WAYPOINTS = 9;

/**
 * Directions through `stops` in order, from the first to the last, in links of at most
 * `MAPS_MAX_WAYPOINTS` waypoints each. Consecutive legs share their end points, so a long
 * trip opens leg by leg.
 */
export const mapsRouteUrls = (stops: ReadonlyArray<MapStop>): ReadonlyArray<string> => {
  if (stops.length === 0) return [];
  if (stops.length === 1) return [mapsStopUrl(stops[0]!)];
  const urls: Array<string> = [];
  for (let i = 0; i < stops.length - 1; i += MAPS_MAX_WAYPOINTS + 1) {
    const leg = stops.slice(i, i + MAPS_MAX_WAYPOINTS + 2);
    const via = leg.slice(1, -1);
    urls.push(
      `https://www.google.com/maps/dir/?api=1&origin=${place(leg[0]!)}&destination=${place(leg[leg.length - 1]!)}` +
        (via.length ? `&waypoints=${via.map(place).join("%7C")}` : "") +
        "&travelmode=driving",
    );
  }
  return urls;
};

/** The parts of an address that say where it is. */
export interface PlaceParts {
  readonly addressLines?: ReadonlyArray<string> | undefined;
  readonly city?: string | undefined;
  readonly region?: string | undefined;
  readonly postcode?: string | undefined;
}

const addressWords = (place: PlaceParts) =>
  [...(place.addressLines ?? []), place.city, place.region, place.postcode]
    .join("")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");

/**
 * Whether an address now says somewhere else, so the place on the map kept for it is the old one's
 * (docs/transport.md, "Locations"). Capitals, spaces and punctuation alone are no move.
 */
export const addressMoved = (from: PlaceParts, to: PlaceParts): boolean =>
  addressWords(from) !== addressWords(to);
