import { CurrentUser, KitPartCost, seesQuoteWorkings } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

const decode = Schema.decodeUnknownEffect(Schema.Array(KitPartCost));

/**
 * What the items, bought-in parts and quoted parts of a kitted quote cost each
 * (`getKitPartCosts`): an item's own costing at each quantity it is priced at, from the version
 * orders use; a part's average cost in stock, else what a kit last said it costs; and a quote's
 * cost at each of its quantities, but for those whose material has no price.
 */
export const kitPartCosts = Effect.fn("kitPartCosts")(function* (
  itemNos: ReadonlyArray<string>,
  partIds: ReadonlyArray<number>,
  quoteNos: ReadonlyArray<number>,
) {
  const sql = yield* SqlClient.SqlClient;
  const user = yield* CurrentUser;
  const items =
    itemNos.length === 0
      ? []
      : yield* sql`
          SELECT s.item_no AS "itemNo", NULL::int AS "partId", NULL::int AS "quoteNo",
                 v.description AS name,
                 coalesce((SELECT json_agg(json_build_object(
                                    'qty', b.quantity,
                                    'cost', round(b.total_cost_per_1000 / 1000, 5)::float8)
                                  ORDER BY b.quantity)
                           FROM spec_qty_breaks b
                           WHERE b.spec_version_id = v.id AND b.total_cost_per_1000 > 0),
                          '[]'::json) AS costs
          FROM specs s
          CROSS JOIN LATERAL (
            SELECT sv.id, sv.description FROM spec_versions sv WHERE sv.spec_id = s.id
            ORDER BY (sv.status IN ('approved', 'live')) DESC, sv.version_no DESC LIMIT 1
          ) v
          WHERE s.item_no IN ${sql.in(itemNos.map((n) => n.trim().toUpperCase()))}
        `;
  const parts =
    partIds.length === 0
      ? []
      : yield* sql`
          SELECT NULL AS "itemNo", p.id AS "partId", NULL::int AS "quoteNo",
                 concat_ws(' · ', p.part_no, nullif(p.description, '')) AS name,
                 CASE WHEN c.cost > 0
                      THEN json_build_array(json_build_object('qty', 1, 'cost', c.cost))
                      ELSE '[]'::json END AS costs
          FROM parts p
          CROSS JOIN LATERAL (
            SELECT round(coalesce(
              (SELECT sum(pl.quantity * pl.unit_cost) / nullif(sum(pl.quantity), 0)
               FROM pallets pl WHERE pl.part_id = p.id AND pl.quantity > 0 AND pl.unit_cost > 0),
              (SELECT sc.unit_cost FROM spec_components sc
               WHERE sc.component_part_id = p.id AND sc.unit_cost > 0
               ORDER BY sc.spec_version_id DESC LIMIT 1),
              0), 5)::float8 AS cost
          ) c
          WHERE p.id IN ${sql.in(partIds)}
        `;
  const quotes =
    quoteNos.length === 0
      ? []
      : yield* sql`
          SELECT s.item_no AS "itemNo", NULL::int AS "partId", q.quote_no AS "quoteNo",
                 coalesce(nullif(q.title, ''), nullif(q.description, ''), q.reference) AS name,
                 coalesce((SELECT json_agg(json_build_object(
                                    'qty', b.quantity::float8, 'cost', b.unit_cost::float8)
                                  ORDER BY b.quantity)
                           FROM quote_breaks b
                           WHERE b.quote_id = q.id AND b.quantity > 0 AND b.unit_cost > 0
                             AND q.results -> 'columns' -> (b.seq - 1) ->> 'unpriced' IS NULL),
                          '[]'::json) AS costs
          FROM quotes q LEFT JOIN specs s ON s.id = q.spec_id
          WHERE q.quote_no IN ${sql.in(quoteNos)}
        `;
  const found = yield* decode([...items, ...parts, ...quotes]);
  return user.can("costs.view") || seesQuoteWorkings((p) => user.can(p))
    ? found
    : found.map((c) => new KitPartCost({ ...c, costs: [] }));
}, Effect.orDie);
