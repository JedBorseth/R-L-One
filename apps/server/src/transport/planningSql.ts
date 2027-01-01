import { KEPT_SHIP_TO } from "../shared/lineShipTo.ts";

/**
 * SQL the trips and the delivery schedule share, so a planned line counts the same pallets
 * and the same restrictions on both (docs/transport.md, "Delivery schedule").
 */

/**
 * Pallets `qty` of a line should take: over the pallet quantity of spec version `v`, rounded
 * up, at least one (one when the spec gives none).
 */
export const estimatedPallets = (qty: string) => `
  (CASE WHEN coalesce(v.pallet_qty, 0) > 0
        THEN greatest(ceil((${qty}) / v.pallet_qty), 1)
        ELSE 1 END)::int`;

/**
 * What `qty` of an item weighs in whole pounds, from its `pieceMeasures` (`pm`): the goods from
 * their blanks and board grade, and `palletsLb`, what the empty pallets they are on weigh. Null
 * when the goods' weight is not known (docs/transport.md, "Estimated weights").
 */
export const estimatedWeight = (qty: string, palletsLb: string) => `
  (CASE WHEN pm.weight_lb IS NOT NULL
        THEN greatest(round((${qty}) * pm.weight_lb + ${palletsLb}), 1) END)::float8`;

/** The ship-to's restrictions: delivery address `da`'s when there is one, else account `c`'s. */
export const SHIP_TO_RESTRICTIONS = `
  (CASE WHEN da.id IS NULL THEN c.delivery_restrictions ELSE da.delivery_restrictions END)`;

/**
 * Where the goods go as a `PrintedAddress`: delivery address `da` (with the account's name or
 * phone when it has none, and its own contact), else account `c`'s own.
 */
export const SHIP_TO_ADDRESS = `
  CASE WHEN da.id IS NULL
       THEN json_build_object('name', c.name, 'lines', c.address_lines, 'city', c.city,
                              'region', c.region, 'postcode', c.postcode,
                              'country', c.country, 'phone', c.phone)
       ELSE json_build_object('name', coalesce(nullif(da.name, ''), c.name),
                              'lines', da.address_lines, 'city', da.city,
                              'region', da.region, 'postcode', da.postcode,
                              'country', da.country,
                              'phone', coalesce(nullif(da.phone, ''), c.phone),
                              'contactName', da.contact_name)
  END`;

/** `SHIP_TO_ADDRESS` of BOL `d`: the address it went to, when that has changed since. */
export const BOL_SHIP_TO = `
  CASE WHEN d.kept_address IS NOT NULL THEN ${KEPT_SHIP_TO}::json ELSE (${SHIP_TO_ADDRESS}) END`;
