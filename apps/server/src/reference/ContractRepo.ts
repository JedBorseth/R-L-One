import {
  NotFound,
  OutsideProcessContract,
  UnknownReference,
  type UpsertOutsideProcessContractInput,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

const decodeContracts = Schema.decodeUnknownEffect(Schema.Array(OutsideProcessContract));

/**
 * Supplier contracts per outside process (`outside_process_contracts`): who does the work, at
 * what cost per unit, and which supplier is preferred (OrderlineBOX `WIPm007l`).
 */
export class ContractRepo extends Context.Service<
  ContractRepo,
  {
    readonly list: (
      processCode: string | undefined,
    ) => Effect.Effect<ReadonlyArray<OutsideProcessContract>>;
    readonly upsert: (
      input: UpsertOutsideProcessContractInput,
    ) => Effect.Effect<OutsideProcessContract, UnknownReference | ValidationFailed>;
    readonly remove: (processCode: string, supplierCode: string) => Effect.Effect<void, NotFound>;
  }
>()("rl-one/ContractRepo") {
  static readonly layer = Layer.effect(
    ContractRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const select = (where: Statement.Fragment) =>
        sql`
          SELECT c.process_code AS "processCode", c.supplier_code AS "supplierCode",
                 s.name AS "supplierName", c.cost::float8 AS cost,
                 s.currency_code AS "currencyCode", c.unit_code AS "unitCode", c.preferred,
                 c.blanket_po AS "blanketPo", c.updated_at AS "updatedAt"
          FROM outside_process_contracts c
          JOIN suppliers s ON s.code = c.supplier_code
          WHERE ${where}
          ORDER BY c.process_code, c.preferred DESC, lower(s.name), c.supplier_code
        `.pipe(Effect.flatMap(decodeContracts), Effect.orDie);

      const list = Effect.fn("ContractRepo.list")(function* (processCode: string | undefined) {
        return yield* select(
          processCode === undefined ? sql`true` : sql`c.process_code = ${processCode}`,
        );
      });

      const upsert = Effect.fn("ContractRepo.upsert")(
        function* (input: UpsertOutsideProcessContractInput) {
          const unitCode = input.unitCode ?? "EAC";
          const process = yield* sql`
            SELECT 1 AS ok FROM reference_codes
            WHERE kind = 'outside_process' AND code = ${input.processCode} AND active
          `;
          if (process.length === 0) {
            return yield* new UnknownReference({ field: "processCode", value: input.processCode });
          }
          const supplier = yield* sql`
            SELECT 1 AS ok FROM suppliers WHERE code = ${input.supplierCode} AND NOT inactive
          `;
          if (supplier.length === 0) {
            return yield* new UnknownReference({
              field: "supplierCode",
              value: input.supplierCode,
            });
          }
          const unit = yield* sql`
            SELECT 1 AS ok FROM reference_codes
            WHERE kind = 'unit' AND code = ${unitCode} AND active
          `;
          if (unit.length === 0) {
            return yield* new UnknownReference({ field: "unitCode", value: unitCode });
          }
          if (!Number.isFinite(input.cost)) {
            return yield* new ValidationFailed({ message: "Enter the cost per unit." });
          }
          if (input.create) {
            const held = yield* sql`
              SELECT 1 AS ok FROM outside_process_contracts
              WHERE process_code = ${input.processCode} AND supplier_code = ${input.supplierCode}
            `;
            if (held.length > 0) {
              return yield* new ValidationFailed({
                message: `${input.supplierCode} already has a contract for ${input.processCode}: use Edit on its row to change it.`,
              });
            }
          }
          const blanketPo = (input.blanketPo ?? "").trim();
          if (input.preferred === true) {
            yield* sql`
              UPDATE outside_process_contracts SET preferred = false, updated_at = now()
              WHERE process_code = ${input.processCode} AND supplier_code <> ${input.supplierCode}
                AND preferred
            `;
          }
          yield* sql`
            INSERT INTO outside_process_contracts
              (process_code, supplier_code, cost, unit_code, preferred, blanket_po)
            VALUES (${input.processCode}, ${input.supplierCode}, ${input.cost}, ${unitCode},
                    ${input.preferred ?? false}, ${blanketPo})
            ON CONFLICT (process_code, supplier_code) DO UPDATE
              SET cost = EXCLUDED.cost,
                  unit_code = EXCLUDED.unit_code,
                  preferred = coalesce(${input.preferred ?? null}::boolean,
                                       outside_process_contracts.preferred),
                  blanket_po = coalesce(${input.blanketPo === undefined ? null : blanketPo},
                                        outside_process_contracts.blanket_po),
                  updated_at = now()
          `;
          const [saved] = yield* select(
            sql`c.process_code = ${input.processCode} AND c.supplier_code = ${input.supplierCode}`,
          );
          return saved!;
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const remove = Effect.fn("ContractRepo.remove")(function* (
        processCode: string,
        supplierCode: string,
      ) {
        const rows = yield* sql`
          DELETE FROM outside_process_contracts
          WHERE process_code = ${processCode} AND supplier_code = ${supplierCode}
          RETURNING 1 AS ok
        `.pipe(Effect.orDie);
        if (rows.length === 0) {
          return yield* new NotFound({
            entity: "OutsideProcessContract",
            key: `${processCode}/${supplierCode}`,
          });
        }
      });

      return ContractRepo.of({ list, upsert, remove });
    }),
  );
}
