import {
  BoardSupplierRule,
  BoardSupplierRuleRpcs,
  type CurrentUser,
  isSizedRule,
  NotFound,
  rulesOverlap,
  type SaveBoardSupplierRulePayload,
  UnknownReference,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { decodeRows } from "../estimating/sqlSupport.ts";
import { actorId } from "../shared/Actor.ts";

const decodeRules = decodeRows(BoardSupplierRule);
const decodeGrades = decodeRows(Schema.Struct({ grade: Schema.String }));
const decodeSuppliers = decodeRows(Schema.Struct({ name: Schema.String, sells: Schema.Boolean }));
const decodeIds = decodeRows(Schema.Struct({ id: Schema.Int }));

/** The rules of these grades, or of every grade. */
export const boardSupplierRules = (sql: SqlClient.SqlClient, materialIds?: ReadonlyArray<number>) =>
  decodeRules(sql`
    SELECT r.id, r.material_id AS "materialId", m.grade, r.supplier_code AS "supplierCode",
           s.name AS "supplierName", r.min_width_16ths AS "minWidth16ths",
           r.max_width_16ths AS "maxWidth16ths", r.min_length_16ths AS "minLength16ths",
           r.max_length_16ths AS "maxLength16ths", r.notes,
           (NOT s.inactive AND EXISTS (
             SELECT 1 FROM supplier_materials sm
             WHERE sm.material_id = r.material_id AND sm.supplier_code = r.supplier_code
               AND sm.active)) AS sells,
           u.name AS "updatedBy",
           to_char(r.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "updatedAt"
    FROM board_supplier_rules r
    JOIN materials m ON m.id = r.material_id
    JOIN suppliers s ON s.code = r.supplier_code
    LEFT JOIN auth_user u ON u.id = r.updated_by
    ${materialIds === undefined ? sql`` : sql`WHERE r.material_id IN ${sql.in(materialIds)}`}
    ORDER BY m.grade, r.min_width_16ths NULLS FIRST, r.min_length_16ths NULLS FIRST, r.id
  `);

/** Who board of a grade is bought from first (Setup > Board grades > Preferred suppliers). */
export class BoardSupplierRules extends Context.Service<
  BoardSupplierRules,
  {
    readonly list: Effect.Effect<ReadonlyArray<BoardSupplierRule>>;
    readonly save: (
      input: SaveBoardSupplierRulePayload,
    ) => Effect.Effect<
      BoardSupplierRule,
      NotFound | UnknownReference | ValidationFailed,
      CurrentUser
    >;
    readonly remove: (id: number) => Effect.Effect<void, NotFound>;
  }
>()("rl-one/purchasing/BoardSupplierRules") {
  static readonly layer = Layer.effect(
    BoardSupplierRules,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const save = Effect.fn("BoardSupplierRules.save")(
        function* (input: SaveBoardSupplierRulePayload) {
          const pairs = [
            ["width", input.minWidth16ths, input.maxWidth16ths],
            ["length", input.minLength16ths, input.maxLength16ths],
          ] as const;
          for (const [side, min, max] of pairs) {
            if (min !== null && max !== null && min > max) {
              return yield* new ValidationFailed({
                message: `The smallest ${side} is more than the largest`,
              });
            }
          }
          // Locked, so two people can't each add a rule for the same sheets.
          const [material] = yield* decodeGrades(
            sql`SELECT grade FROM materials WHERE id = ${input.materialId} FOR UPDATE`,
          );
          if (!material) {
            return yield* new UnknownReference({
              field: "materialId",
              value: String(input.materialId),
            });
          }
          const [supplier] = yield* decodeSuppliers(sql`
            SELECT s.name, (NOT s.inactive AND EXISTS (
                     SELECT 1 FROM supplier_materials sm
                     WHERE sm.material_id = ${input.materialId} AND sm.supplier_code = s.code
                       AND sm.active)) AS sells
            FROM suppliers s WHERE s.code = ${input.supplierCode}
          `);
          if (!supplier) {
            return yield* new UnknownReference({
              field: "supplierCode",
              value: input.supplierCode,
            });
          }
          if (!supplier.sells) {
            return yield* new ValidationFailed({
              message: `${supplier.name} doesn't sell ${material.grade}: add its supplier price first`,
            });
          }
          const others = (yield* boardSupplierRules(sql, [input.materialId])).filter(
            (r) => r.id !== input.id,
          );
          // A rule for some sheets goes before the one for every size, so those two may both be.
          const clash = others.find(
            (r) => isSizedRule(r) === isSizedRule(input) && rulesOverlap(r, input),
          );
          if (clash) {
            return yield* new ValidationFailed({
              message: `${material.grade} already has a rule for ${
                isSizedRule(input) ? "some of these sheet sizes" : "every size"
              } (${clash.supplierName}): change that one`,
            });
          }
          const by = yield* actorId;
          const values = {
            material_id: input.materialId,
            supplier_code: input.supplierCode,
            min_width_16ths: input.minWidth16ths,
            max_width_16ths: input.maxWidth16ths,
            min_length_16ths: input.minLength16ths,
            max_length_16ths: input.maxLength16ths,
            notes: input.notes.trim(),
            updated_by: by,
          };
          const [row] = yield* decodeIds(
            input.id === undefined
              ? sql`INSERT INTO board_supplier_rules ${sql.insert(values)} RETURNING id`
              : sql`
                  UPDATE board_supplier_rules SET ${sql.update(values)}, updated_at = now()
                  WHERE id = ${input.id} RETURNING id
                `,
          );
          if (!row) {
            return yield* new NotFound({
              entity: "Preferred supplier rule",
              key: String(input.id),
            });
          }
          const saved = yield* boardSupplierRules(sql, [input.materialId]);
          return saved.find((r) => r.id === row.id)!;
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const remove = Effect.fn("BoardSupplierRules.remove")(function* (id: number) {
        const removed = yield* decodeIds(
          sql`DELETE FROM board_supplier_rules WHERE id = ${id} RETURNING id`,
        );
        if (removed.length === 0) {
          return yield* new NotFound({ entity: "Preferred supplier rule", key: String(id) });
        }
      });

      return { list: boardSupplierRules(sql), save, remove };
    }),
  );
}

export const BoardSupplierRuleHandlers = BoardSupplierRuleRpcs.toLayer(
  Effect.gen(function* () {
    const rules = yield* BoardSupplierRules;
    return {
      listBoardSupplierRules: () => rules.list,
      saveBoardSupplierRule: (input) => rules.save(input),
      removeBoardSupplierRule: ({ id }) => rules.remove(id),
    };
  }),
).pipe(Layer.provide(BoardSupplierRules.layer));
