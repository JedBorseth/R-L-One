/** A contact's name as it prints, from the `contacts` row `ct` (null when the join found none). */
export const CONTACT_NAME = (ct: string): string =>
  `CASE WHEN ${ct}.id IS NOT NULL THEN btrim(${ct}.forename || ' ' || ${ct}.surname) END`;
