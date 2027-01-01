import {
  NotFound,
  ProvinceTaxCode,
  ShipToTax,
  type TaxPlaceKey,
  taxPlaces,
  type UnknownReference,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { References } from "../shared/index.ts";
import { chosenTaxCodeProblem } from "./chosenTaxCode.ts";

const decodeRows = Schema.decodeUnknownEffect(Schema.Array(ProvinceTaxCode));
const decodeTax = Schema.decodeUnknownEffect(Schema.Array(ShipToTax));

/**
 * Setup > Tax by province: the tax code goods delivered to each province take. What a delivery
 * takes is worked out in the database, by `tax_for_place` and `ship_to_tax_code`, for shipments,
 * invoices and freight alike.
 */
export class ProvinceTaxRepo extends Context.Service<
  ProvinceTaxRepo,
  {
    readonly list: Effect.Effect<ReadonlyArray<ProvinceTaxCode>>;
    readonly save: (
      codes: ReadonlyArray<{ readonly place: TaxPlaceKey; readonly taxCode: string | null }>,
      by: string,
    ) => Effect.Effect<ReadonlyArray<ProvinceTaxCode>, UnknownReference>;
    readonly forShipTo: (input: {
      readonly customerCode: string;
      readonly region: string;
      readonly country: string;
      readonly taxCode?: string;
    }) => Effect.Effect<ShipToTax, NotFound>;
  }
>()("rl-one/reference/ProvinceTaxRepo") {
  static readonly layer = Layer.effect(
    ProvinceTaxRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const references = yield* References;

      const list = sql`
        SELECT p.place, p.tax_code AS "taxCode", p.updated_at AS "updatedAt", u.name AS "updatedBy"
        FROM province_tax_codes p
        LEFT JOIN auth_user u ON u.id = p.updated_by
      `.pipe(
        Effect.flatMap(decodeRows),
        Effect.orDie,
        Effect.map((rows) =>
          rows.toSorted((a, b) => taxPlaces.indexOf(a.place) - taxPlaces.indexOf(b.place)),
        ),
      );

      const save = Effect.fn("ProvinceTaxRepo.save")(
        function* (
          codes: ReadonlyArray<{ readonly place: TaxPlaceKey; readonly taxCode: string | null }>,
          by: string,
        ) {
          for (const { place, taxCode } of codes) {
            yield* references.check(place, "tax_code", taxCode);
            yield* sql`
              UPDATE province_tax_codes
              SET tax_code = ${taxCode}, updated_at = now(),
                  updated_by = (SELECT id FROM auth_user WHERE id = ${by})
              WHERE place = ${place}
            `;
          }
          return yield* list;
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const forShipTo = Effect.fn("ProvinceTaxRepo.forShipTo")(function* (input: {
        readonly customerCode: string;
        readonly region: string;
        readonly country: string;
        readonly taxCode?: string;
      }) {
        const region = input.region.trim().toUpperCase();
        const country = input.country.trim().toUpperCase();
        const own = input.taxCode ?? null;
        // An address's own code was chosen for it, so it may differ from the province's.
        const [tax] = yield* sql`
          SELECT coalesce(o.code, t.code) AS "taxCode", t.basis,
                 CASE WHEN o.code IS NULL THEN p.problem
                      ELSE ${sql.literal(chosenTaxCodeProblem("o.code", "p.problem"))} END AS problem,
                 p.place_code AS "placeTaxCode"
          FROM customers c
          CROSS JOIN (SELECT ${own}::text AS code) o
          CROSS JOIN LATERAL tax_for_place(c.code, ${region}, ${country}) t
          CROSS JOIN LATERAL
            tax_code_problem(coalesce(o.code, t.code), ${region}, ${country}) p
          WHERE c.code = ${input.customerCode}
        `.pipe(Effect.flatMap(decodeTax), Effect.orDie);
        if (!tax) return yield* new NotFound({ entity: "Customer", key: input.customerCode });
        return tax;
      });

      return ProvinceTaxRepo.of({ list, save, forShipTo });
    }),
  );
}
