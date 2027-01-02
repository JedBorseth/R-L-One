import type { PalletGroup } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { invalid } from "../shared/refusals.ts";

/** Money and quantities are compared in hundredths, as the columns hold them. */
export const cents = (value: number) => Math.round(value * 100);

/** The pallets of a breakdown. */
const groupedPallets = (groups: ReadonlyArray<PalletGroup>) =>
  groups.reduce((sum, g) => sum + g.pallets, 0);

/** What a breakdown holds, in hundredths. */
const held = (groups: ReadonlyArray<PalletGroup>) =>
  groups.reduce((sum, g) => sum + g.pallets * cents(g.quantity), 0);

interface Counted {
  readonly palletCount?: number | null | undefined;
  readonly palletGroups?: ReadonlyArray<PalletGroup> | undefined;
}

/** The pallets typed: the count, else the breakdown's; null when nobody typed any. */
export const typedPallets = ({ palletCount, palletGroups = [] }: Counted) =>
  palletCount ?? (palletGroups.length > 0 ? groupedPallets(palletGroups) : null);

/** Refuses a line's pallet breakdown that doesn't add up, naming the line. */
export const checkLinePallets = Effect.fn("checkLinePallets")(function* (
  name: string,
  { quantity, palletCount, palletGroups = [] }: Counted & { readonly quantity: number },
) {
  if (palletGroups.length === 0) return;
  const holds = held(palletGroups);
  if (holds !== cents(quantity)) {
    return yield* invalid(`${name}: its pallets hold ${holds / 100}, not the ${quantity} shipped`);
  }
  const pallets = groupedPallets(palletGroups);
  if (palletCount !== undefined && palletCount !== null && palletCount !== pallets) {
    return yield* invalid(`${name}: its breakdown makes ${pallets} pallets, not ${palletCount}`);
  }
});

/** Refuses a shipment's pallet breakdown that doesn't hold what its lines do. */
export const checkPalletGroups = Effect.fn("checkPalletGroups")(function* (
  groups: ReadonlyArray<PalletGroup>,
  lines: ReadonlyArray<{ readonly quantity: number }>,
  done: "shipped" | "drafted",
) {
  const total = lines.reduce((sum, l) => sum + cents(l.quantity), 0);
  if (groups.length > 0 && held(groups) !== total) {
    return yield* invalid(
      `The pallet groups hold ${held(groups) / 100}, not the ${total / 100} ${done}`,
    );
  }
});

/**
 * Refuses a BOL's pallets that don't agree with its lines'. Lines may make more than the BOL (two
 * share a pallet), but when every line is counted and they make fewer, one of the counts is wrong
 * and the BOL's column would not add up to its total.
 */
export const checkTotalPallets = Effect.fn("checkTotalPallets")(function* (
  total: number | null,
  lines: ReadonlyArray<number | null>,
) {
  const counts = lines.filter((n) => n !== null);
  if (total === null || lines.length < 2 || counts.length < lines.length) return;
  const sum = counts.reduce((n, count) => n + count, 0);
  if (sum < total) {
    return yield* invalid(
      `The lines go on ${sum} pallets, not the ${total} the BOL says: change the BOL's pallets or a line's`,
    );
  }
});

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
