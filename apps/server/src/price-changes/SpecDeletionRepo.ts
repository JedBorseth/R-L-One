import { type CurrentUser, SpecDeletion, SpecDeletionCheck, SpecStatus } from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { decodeRows } from "../estimating/sqlSupport.ts";
import { actorId } from "../shared/Actor.ts";

const CheckRow = Schema.Struct({
  specId: Schema.Int,
  specNo: Schema.String,
  customerCode: Schema.String,
  customerName: Schema.String,
  description: Schema.String,
  status: SpecStatus,
  versions: Schema.Int,
  orders: Schema.Boolean,
  jobs: Schema.Boolean,
  stock: Schema.Boolean,
  purchases: Schema.Boolean,
  parts: Schema.Boolean,
  quoteRef: Schema.NullOr(Schema.String),
  kitOf: Schema.NullOr(Schema.String),
  increased: Schema.Boolean,
});
type CheckRow = typeof CheckRow.Type;

const DeletionRow = Schema.Struct({
  id: Schema.Int,
  specNo: Schema.String,
  customerCode: Schema.String,
  description: Schema.String,
  versions: Schema.Int,
  reason: Schema.String,
  deletedAt: Schema.Date,
  deletedBy: Schema.NullOr(Schema.String),
});

/** Why a spec cannot be deleted; null when it can. */
const refusalOf = (row: CheckRow): string | null => {
  if (row.orders) return "It has been ordered";
  if (row.jobs) return "It has jobs";
  if (row.stock) return "It has stock history";
  if (row.purchases) return "It is on a purchase order";
  if (row.parts) return "It has a part number with a price list or stock records";
  if (row.quoteRef !== null) return `Quote ${row.quoteRef} was converted to it`;
  if (row.kitOf !== null) return `It is a component of kit item ${row.kitOf}`;
  if (row.increased) return "A price increase changed its prices";
  return null;
};

/**
 * Deleting specs for good (OrderlineBOX PCKs004 Delete Specifications), many at once. A spec
 * is refused while anything still uses it; a deleted one is kept in the deletion log with
 * every version's rows, who deleted it, when and why.
 */
export class SpecDeletionRepo extends Context.Service<
  SpecDeletionRepo,
  {
    readonly check: (specNos: ReadonlyArray<string>) => Effect.Effect<Array<SpecDeletionCheck>>;
    readonly remove: (input: {
      readonly specNos: ReadonlyArray<string>;
      readonly reason: string;
    }) => Effect.Effect<Array<string>, never, CurrentUser>;
    readonly list: () => Effect.Effect<ReadonlyArray<SpecDeletion>>;
  }
>()("rl-one/price-changes/SpecDeletionRepo") {
  static readonly layer = Layer.effect(
    SpecDeletionRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const decodeChecks = decodeRows(CheckRow);
      const decodeDeletions = decodeRows(DeletionRow);

      const normalise = (specNos: ReadonlyArray<string>) => [
        ...new Set(specNos.map((n) => n.trim().toUpperCase()).filter((n) => n !== "")),
      ];

      const rowsOf = (specNos: ReadonlyArray<string>, lock: boolean) =>
        decodeChecks(sql`
          SELECT s.id AS "specId", s.item_no AS "specNo", s.customer_code AS "customerCode",
                 c.name AS "customerName", v.description, v.status,
                 (SELECT count(*)::int FROM spec_versions x WHERE x.spec_id = s.id) AS versions,
                 EXISTS (SELECT 1 FROM sales_order_lines ol JOIN parts p ON p.id = ol.part_id
                         JOIN spec_versions x ON x.id = p.spec_version_id
                         WHERE x.spec_id = s.id) AS orders,
                 EXISTS (SELECT 1 FROM works_orders w JOIN parts p ON p.id = w.part_id
                         JOIN spec_versions x ON x.id = p.spec_version_id
                         WHERE x.spec_id = s.id) AS jobs,
                 EXISTS (SELECT 1 FROM pallets pl JOIN parts p ON p.id = pl.part_id
                         JOIN spec_versions x ON x.id = p.spec_version_id
                         WHERE x.spec_id = s.id) AS stock,
                 EXISTS (SELECT 1 FROM purchase_order_lines pol JOIN parts p ON p.id = pol.part_id
                         JOIN spec_versions x ON x.id = p.spec_version_id
                         WHERE x.spec_id = s.id) AS purchases,
                 EXISTS (SELECT 1 FROM parts p JOIN spec_versions x ON x.id = p.spec_version_id
                         WHERE x.spec_id = s.id) AS parts,
                 (SELECT q.reference FROM quotes q WHERE q.spec_id = s.id
                  ORDER BY q.quote_no LIMIT 1) AS "quoteRef",
                 (SELECT ks.item_no FROM spec_components sc
                  JOIN spec_versions kv ON kv.id = sc.spec_version_id
                  JOIN specs ks ON ks.id = kv.spec_id
                  WHERE sc.component_spec_id = s.id AND kv.spec_id <> s.id
                  ORDER BY ks.item_no LIMIT 1) AS "kitOf",
                 EXISTS (SELECT 1 FROM price_increase_changes pic
                         JOIN spec_versions x ON x.id = pic.spec_version_id
                         WHERE x.spec_id = s.id) AS increased
          FROM specs s
          JOIN spec_versions v ON v.spec_id = s.id AND v.version_no = s.latest_version
          JOIN customers c ON c.code = s.customer_code
          WHERE s.item_no IN ${sql.in(specNos)}
          ORDER BY s.item_no
          ${lock ? sql`FOR UPDATE OF s` : sql``}
        `);

      const check = Effect.fn("SpecDeletionRepo.check")(function* (specNos: ReadonlyArray<string>) {
        const wanted = normalise(specNos);
        if (wanted.length === 0) return [];
        const rows = yield* rowsOf(wanted, false);
        const found = new Map(rows.map((r) => [r.specNo, r]));
        return wanted.map((specNo) => {
          const row = found.get(specNo);
          if (!row) {
            return new SpecDeletionCheck({
              specNo,
              customerCode: null,
              customerName: "",
              description: "",
              status: null,
              versions: 0,
              deletable: false,
              refusal: "No such item",
            });
          }
          const refusal = refusalOf(row);
          return new SpecDeletionCheck({
            specNo: row.specNo,
            customerCode: row.customerCode,
            customerName: row.customerName,
            description: row.description,
            status: row.status,
            versions: row.versions,
            deletable: refusal === null,
            refusal,
          });
        });
      });

      const remove = Effect.fn("SpecDeletionRepo.remove")(function* (input: {
        readonly specNos: ReadonlyArray<string>;
        readonly reason: string;
      }) {
        const wanted = normalise(input.specNos);
        const reason = input.reason.trim();
        if (wanted.length === 0 || reason === "") return [];
        const by = yield* actorId;
        return yield* sql
          .withTransaction(
            Effect.gen(function* () {
              const rows = (yield* rowsOf(wanted, true)).filter((r) => refusalOf(r) === null);
              const deleted: Array<string> = [];
              for (const row of rows) {
                // Every version with its breaks, route, charges and costing, as it was.
                yield* sql`
                  INSERT INTO spec_deletions
                    (item_no, customer_code, description, versions, snapshot, reason, deleted_by)
                  SELECT ${row.specNo}, ${row.customerCode}, ${row.description}, ${row.versions},
                         jsonb_build_object(
                           'spec', to_jsonb(s),
                           'versions', coalesce((
                             SELECT jsonb_agg(to_jsonb(v) || jsonb_build_object(
                               'breaks', coalesce((SELECT jsonb_agg(to_jsonb(b) ORDER BY b.seq)
                                                   FROM spec_qty_breaks b
                                                   WHERE b.spec_version_id = v.id), '[]'),
                               'route', coalesce((SELECT jsonb_agg(to_jsonb(r) ORDER BY r.seq)
                                                  FROM spec_route_ops r
                                                  WHERE r.spec_version_id = v.id), '[]'),
                               'charges', coalesce((SELECT jsonb_agg(to_jsonb(ch))
                                                    FROM spec_charges ch
                                                    WHERE ch.spec_version_id = v.id), '[]'),
                               'components', coalesce((SELECT jsonb_agg(to_jsonb(sc))
                                                       FROM spec_components sc
                                                       WHERE sc.spec_version_id = v.id), '[]'),
                               'costing', (SELECT to_jsonb(sc) FROM spec_costings sc
                                           WHERE sc.spec_version_id = v.id)
                             ) ORDER BY v.version_no)
                             FROM spec_versions v WHERE v.spec_id = s.id), '[]'),
                           'samples', coalesce((SELECT jsonb_agg(to_jsonb(sa))
                                                FROM spec_samples sa WHERE sa.spec_id = s.id), '[]'),
                           'events', coalesce((SELECT jsonb_agg(to_jsonb(e))
                                               FROM spec_events e WHERE e.spec_id = s.id), '[]')
                         ),
                         ${reason}, ${by}
                  FROM specs s WHERE s.id = ${row.specId}
                `;
                yield* sql`UPDATE crm_tasks SET spec_id = NULL WHERE spec_id = ${row.specId}`;
                yield* sql`
                  UPDATE spec_events SET other_spec_id = NULL WHERE other_spec_id = ${row.specId}
                `;
                yield* sql`DELETE FROM spec_events WHERE spec_id = ${row.specId}`;
                yield* sql`DELETE FROM spec_samples WHERE spec_id = ${row.specId}`;
                yield* sql`DELETE FROM spec_versions WHERE spec_id = ${row.specId}`;
                yield* sql`DELETE FROM specs WHERE id = ${row.specId}`;
                deleted.push(row.specNo);
              }
              return deleted;
            }),
          )
          .pipe(Effect.orDie);
      });

      const list = Effect.fn("SpecDeletionRepo.list")(function* () {
        const rows = yield* decodeDeletions(sql`
          SELECT d.id, d.item_no AS "specNo", d.customer_code AS "customerCode", d.description,
                 d.versions, d.reason, d.deleted_at AS "deletedAt",
                 said_by(u.name, d.via_ai) AS "deletedBy"
          FROM spec_deletions d LEFT JOIN auth_user u ON u.id = d.deleted_by
          ORDER BY d.deleted_at DESC, d.id DESC
          LIMIT 200
        `);
        return rows.map((r) => new SpecDeletion(r));
      });

      return SpecDeletionRepo.of({ check, remove, list });
    }),
  );
}
