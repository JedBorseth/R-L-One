import { KEPT_SHIP_TO, keptShipTo } from "../shared/lineShipTo.ts";

/**
 * So a planned line counts the same pallets and restrictions on a trip and on the delivery
 * schedule.
 */

/** At least one, also when spec version `v` gives no pallet quantity. */
export const estimatedPallets = (qty: string) => `
  (CASE WHEN coalesce(v.pallet_qty, 0) > 0
        THEN greatest(ceil((${qty}) / v.pallet_qty), 1)
        ELSE 1 END)::int`;

/** In whole pounds; `palletsLb` is the empty pallets'. Null when the goods' weight is not known. */
export const estimatedWeight = (qty: string, palletsLb: string) => `
  (CASE WHEN pm.weight_lb IS NOT NULL
        THEN greatest(round((${qty}) * pm.weight_lb + ${palletsLb}), 1) END)::float8`;

export const SHIP_TO_RESTRICTIONS = `
  (CASE WHEN da.id IS NULL THEN c.delivery_restrictions ELSE da.delivery_restrictions END)`;

/**
 * Row `own`, with the name and phone of `main` where it has none; `main`'s own address when there
 * is no `own`. `more` adds keys to `own`'s.
 */
export const printedAddress = (own: string, main: string, more = "") => `
  CASE WHEN ${own}.id IS NULL
       THEN json_build_object('name', ${main}.name, 'lines', ${main}.address_lines,
                              'city', ${main}.city, 'region', ${main}.region,
                              'postcode', ${main}.postcode, 'country', ${main}.country,
                              'phone', ${main}.phone)
       ELSE json_build_object('name', coalesce(nullif(${own}.name, ''), ${main}.name),
                              'lines', ${own}.address_lines, 'city', ${own}.city,
                              'region', ${own}.region, 'postcode', ${own}.postcode,
                              'country', ${own}.country,
                              'phone', coalesce(nullif(${own}.phone, ''), ${main}.phone)${more})
  END`;

export const pin = (a: string) =>
  `json_build_object('lat', ${a}.latitude::float8, 'lng', ${a}.longitude::float8)`;

/** An address not on the map has none: the account's would send the truck to the wrong place. */
export const addressPin = (own: string, main: string) => `
  CASE WHEN ${own}.id IS NOT NULL AND ${own}.latitude IS NOT NULL THEN ${pin(own)}
       WHEN ${own}.id IS NULL AND ${main}.latitude IS NOT NULL THEN ${pin(main)}
  END`;

export const SHIP_TO_ADDRESS = printedAddress("da", "c", ", 'contactName', da.contact_name");
export const SHIP_TO_LOCATION = addressPin("da", "c");

/**
 * Where the stop was sent, else where the BOL went, when that has changed since. Always the two
 * together, or a driver would read one address and be sent to another.
 */
export const STOP_SHIP_TO = `
  CASE WHEN ts.sent_address IS NOT NULL THEN ${keptShipTo("ts.sent_address")}::json
       WHEN d.kept_address IS NOT NULL THEN ${KEPT_SHIP_TO}::json
       ELSE (${SHIP_TO_ADDRESS}) END`;
export const STOP_LOCATION = `
  CASE WHEN ts.sent_address IS NOT NULL THEN ts.sent_location::json
       WHEN d.kept_address IS NOT NULL THEN d.kept_location::json
       ELSE (${SHIP_TO_LOCATION}) END`;
