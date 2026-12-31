/**
 * SQL for a price an approved customer increase has raised that is not in effect yet: the row on
 * file already holds the new price, while `price_on` still gives the old one
 * (docs/departures.md, "Price increases apply by ship date").
 */

type Target = "spec_break" | "customer_band";

/** The date the price on file starts, seen from `on`; null when it already has. */
export const raisedFromSql = (target: Target, key: string, sub: string, on = "current_date") => `(
  SELECT max(pi.effective_date)::text
  FROM price_increase_changes c JOIN price_increases pi ON pi.id = c.increase_id
  WHERE pi.status = 'applied' AND c.target = '${target}' AND pi.effective_date > ${on}
    AND ${
      target === "spec_break"
        ? `c.spec_version_id = ${key} AND c.seq = ${sub}`
        : `c.customer_price_id = ${key} AND c.from_qty = ${sub}`
    })`;

/** `BeforeIncrease` as JSON for a break or band priced `current` on file; null for none. */
export const beforeIncreaseSql = (target: Target, key: string, sub: string, current: string) => `(
  SELECT json_build_object('priceEach', t.price::float8,
                           'until', ${raisedFromSql(target, key, sub)})
  FROM price_on('${target}', ${key}, ${sub}, ${current}, current_date) t
  WHERE t.price <> ${current})`;
