import type { PalletGroup } from "@rl-one/domain";

/** Money and quantities are compared in hundredths, as the columns hold them. */
const cents = (value: number) => Math.round(value * 100);

/** The pallets of a breakdown. */
export const groupedPallets = (groups: ReadonlyArray<PalletGroup>): number =>
  groups.reduce((sum, g) => sum + g.pallets, 0);

/** What is wrong with a line's pallet breakdown, naming the line; null when it adds up. */
export const linePalletsProblem = (
  name: string,
  line: {
    readonly quantity: number;
    readonly palletCount?: number | null | undefined;
    readonly palletGroups?: ReadonlyArray<PalletGroup> | undefined;
  },
): string | null => {
  const groups = line.palletGroups ?? [];
  if (groups.length === 0) return null;
  const held = groups.reduce((sum, g) => sum + g.pallets * cents(g.quantity), 0);
  if (held !== cents(line.quantity)) {
    return `Order line ${name}: its pallets hold ${held / 100}, not the ${line.quantity} shipped`;
  }
  const pallets = groupedPallets(groups);
  return line.palletCount !== undefined && line.palletCount !== null && line.palletCount !== pallets
    ? `Order line ${name}: its breakdown makes ${pallets} pallets, not ${line.palletCount}`
    : null;
};

/**
 * What is wrong with a BOL's pallets against its lines'; null when they agree. Lines may make more
 * than the BOL (two share a pallet), but when every line is counted and they make fewer, one of
 * the counts is wrong and the BOL's column would not add up to its total.
 */
export const totalPalletsProblem = (
  total: number | null,
  lines: ReadonlyArray<number | null>,
): string | null => {
  if (total === null || lines.length < 2 || lines.some((n) => n === null)) return null;
  const sum = lines.reduce<number>((n, l) => n + (l ?? 0), 0);
  return sum < total
    ? `The lines go on ${sum} pallets, not the ${total} the BOL says: change the BOL's pallets or a line's`
    : null;
};

/** The stock pallets BOL line `dl` was taken from. */
const STOCK_PALLETS = (dl: string) =>
  `(SELECT count(*) FROM despatch_pallets gp WHERE gp.despatch_line_id = ${dl}.id)`;

/**
 * SQL: how BOL line `dl` sits on its pallets, `[{pallets, quantity}]`, biggest first:
 *
 * - as typed on the line, or on its BOL when it is the only line;
 * - else by the stock pallets it was taken from, when every count given agrees with them. Goods
 *   booked in as one lump and shipped on four pallets say nothing, rather than "1 × 10,000".
 */
export const LINE_PALLET_GROUPS = (dl: string) => `(
  SELECT CASE
    WHEN ${dl}.pallet_groups <> '[]'::jsonb THEN ${dl}.pallet_groups
    WHEN gd.pallet_groups <> '[]'::jsonb
      THEN CASE WHEN gt.lines = 1 THEN gd.pallet_groups ELSE '[]'::jsonb END
    WHEN coalesce(${dl}.pallet_count, ${STOCK_PALLETS(dl)}) = ${STOCK_PALLETS(dl)}
         AND coalesce(gd.pallet_count, gt.pallets) = gt.pallets
      THEN coalesce((SELECT jsonb_agg(jsonb_build_object('pallets', g.n, 'quantity', g.quantity::float8)
                                      ORDER BY g.quantity DESC)
                     FROM (SELECT gp.quantity, count(*)::int AS n FROM despatch_pallets gp
                           WHERE gp.despatch_line_id = ${dl}.id GROUP BY gp.quantity) g),
                    '[]'::jsonb)
    ELSE '[]'::jsonb END
  FROM despatch_notes gd
  CROSS JOIN LATERAL (
    SELECT count(*) AS lines, sum(coalesce(gl.pallet_count, ${STOCK_PALLETS("gl")})) AS pallets
    FROM despatch_lines gl WHERE gl.despatch_no = gd.despatch_no
  ) gt
  WHERE gd.despatch_no = ${dl}.despatch_no)`;
