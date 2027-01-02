import type { RollNeed } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import { invalid } from "../shared/refusals.ts";
import { rowsAs, rowsOf } from "../shared/rows.ts";
import type { StockRepo } from "./StockRepo.ts";

const RollGradeRow = Schema.Struct({
  code: Schema.String,
  description: Schema.String,
  lbPerMsf: Schema.Number,
  supplierCode: Schema.NullOr(Schema.String),
  /** The board grade of that name an item takes: the grade's own supplier's first. */
  supplierMaterialId: Schema.NullOr(Schema.Int),
  materialId: Schema.NullOr(Schema.Int),
  /** The grade's supplier can be given it: they are active, and nobody has retired it. */
  canAdd: Schema.Boolean,
});

export type RollGradeRow = typeof RollGradeRow.Type;
const readRows = rowsAs(RollGradeRow);
const readIds = rowsOf({ id: Schema.Int });

const exactly = (s: string) => s.trim().toLowerCase();
/** "40pt Chipboard", "40 pt. chip" and "40PT CHIP" are one grade. */
const loosely = (s: string) =>
  s
    .toLowerCase()
    .replace(/chip\s*board/g, "chip")
    .replace(/[^a-z0-9]/g, "");

/** Whether a board grade is the roll stock a quote names, but for how it is written. */
export const isRollStock = (grade: string, quoted: string) =>
  loosely(quoted) !== "" && loosely(grade) === loosely(quoted);

/**
 * The active roll grade (Setup > Roll grades) a quote's roll stock is, by its code: the same
 * name, else the only one that is the same but for case, spacing and chip or chipboard. Null
 * when none is, or when two are: someone picks it then.
 */
export const rollGradeNamed = Effect.fn("rollGradeNamed")(function* (
  sql: SqlClient.SqlClient,
  quoted: string,
) {
  if (loosely(quoted) === "") return null;
  const rows = yield* sql`
    SELECT g.code, g.description, g.lb_per_msf::float8 AS "lbPerMsf",
           g.supplier_code AS "supplierCode", own.id AS "supplierMaterialId",
           named.id AS "materialId",
           (own.id IS NULL AND gs.code IS NOT NULL AND NOT gs.inactive
             AND coalesce(named.active, true)
             AND NOT EXISTS (SELECT 1 FROM supplier_materials x
                             WHERE x.material_id = named.id AND x.supplier_code = gs.code))
             AS "canAdd"
    FROM roll_grades g
    LEFT JOIN suppliers gs ON gs.code = g.supplier_code
    LEFT JOIN LATERAL (
      SELECT m.id, m.active FROM materials m WHERE lower(m.grade) = lower(g.code)
      ORDER BY m.active DESC, m.id LIMIT 1
    ) named ON true
    LEFT JOIN LATERAL (
      SELECT sm.id FROM supplier_materials sm
      JOIN materials m ON m.id = sm.material_id
      JOIN suppliers su ON su.code = sm.supplier_code
      WHERE lower(m.grade) = lower(g.code) AND sm.active AND m.active AND NOT su.inactive
      ORDER BY (sm.supplier_code IS NOT DISTINCT FROM g.supplier_code) DESC, sm.supplier_code, sm.id
      LIMIT 1
    ) own ON true
    WHERE g.active
  `.pipe(readRows);
  const same = rows.find((r) => exactly(r.code) === exactly(quoted));
  if (same) return same;
  const alike = rows.filter((r) => loosely(r.code) === loosely(quoted));
  return alike.length === 1 ? alike[0]! : null;
});

/** Adds the stock part of a roll grade and width; gives its id. */
export const addRollPart = (
  stock: typeof StockRepo.Service,
  { grade, rollWidthIn, lbPerMsf }: Pick<RollNeed, "grade" | "rollWidthIn" | "lbPerMsf">,
) =>
  stock.createPart({ kind: "roll", grade, rollWidthIn, lbPerMsf }).pipe(
    Effect.map((part) => part.id),
    Effect.catchTag("AlreadyExists", (e) =>
      Effect.fail(
        invalid(`Part ${e.key} already exists as another part: add the roll on the Stock screen`),
      ),
    ),
  );

/**
 * The supplier's board grade an item of the roll grade names, which is how its jobs count in
 * roll demand and take a roll: the one there is, else (`canAdd`) one made from the roll grade's
 * code, weight and supplier. Null when there is none and none can be made.
 */
export const supplierMaterialOf = Effect.fn("supplierMaterialOf")(function* (
  sql: SqlClient.SqlClient,
  grade: RollGradeRow,
) {
  if (grade.supplierMaterialId !== null || !grade.canAdd) return grade.supplierMaterialId;
  let materialId = grade.materialId;
  if (materialId === null) {
    const [material] = yield* sql`
      INSERT INTO materials ${sql.insert({
        grade: grade.code,
        description: grade.description,
        lbs_per_msf: grade.lbPerMsf,
      })} RETURNING id
    `.pipe(readIds);
    materialId = material!.id;
  }
  const [row] = yield* sql`
    INSERT INTO supplier_materials (material_id, supplier_code, currency_code)
    SELECT ${materialId}::int, su.code, su.currency_code
    FROM suppliers su WHERE su.code = ${grade.supplierCode}
    RETURNING id
  `.pipe(readIds);
  return row!.id;
});
