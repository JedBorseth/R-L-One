import { usStates } from "@rl-one/domain";

/**
 * SQL: the delivery address an order line ships to: its own when it has one, else its order's.
 * Null is the account's own address. Every screen, trip and BOL reads a line's address through
 * this, never from the order alone (docs/sales.md, "A ship-to per line").
 */
export const LINE_SHIP_TO = (line = "sol", order = "so") =>
  `(CASE WHEN ${line}.own_ship_to THEN ${line}.delivery_address_id
         ELSE ${order}.delivery_address_id END)`;

/**
 * SQL: the country address `a` (a customer or delivery address row) is in. Addresses used to be
 * saved as Canadian whatever their state, so a US state decides over "CA".
 */
export const ADDRESS_COUNTRY = (a: string) =>
  `(CASE WHEN ${a}.country = 'CA' AND ${a}.region IN (${[...usStates].map((c) => `'${c}'`).join(", ")})
         THEN 'US' ELSE ${a}.country END)`;

/** An address kept in column `kept`, a `PrintedAddress` with account `c`'s name or phone for none. */
export const keptShipTo = (kept: string) => `
  (${kept} || jsonb_build_object(
     'name', coalesce(nullif(${kept} ->> 'name', ''), c.name),
     'phone', coalesce(nullif(${kept} ->> 'phone', ''), c.phone)))`;

/** Where BOL `d` went, a `PrintedAddress`, when its address (or account `c`'s) changed since. */
export const KEPT_SHIP_TO = keptShipTo("d.kept_address");
