/**
 * The delivery post code (PCKm020) that covers a post code, for SQL that reads many rows at
 * once: join it with `LEFT JOIN LATERAL (${postCodeEntry("c.postcode")}) pc ON true` and read
 * `pc.zone_code` and `pc.colour`. The entry for exactly that post code wins, else the longest
 * that covers every code starting with it; matching ignores case, spaces and dashes, as
 * `FreightService` does for freight.
 */
export const postCodeEntry = (postcode: string) => {
  const code = `upper(regexp_replace(coalesce(${postcode}, ''), '[^A-Za-z0-9]', '', 'g'))`;
  return `
    SELECT p.zone_code, p.colour
    FROM delivery_post_codes p
    WHERE p.postcode = ${code} OR (p.all_codes AND ${code} LIKE p.postcode || '%')
    ORDER BY (p.postcode = ${code}) DESC, length(p.postcode) DESC
    LIMIT 1`;
};
