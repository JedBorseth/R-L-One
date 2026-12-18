import {
  CompanySettings,
  type CurrentUser,
  type UpdateCompanySettingsPayload,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { actorId } from "../shared/Actor.ts";

const decodeSettings = Schema.decodeUnknownEffect(Schema.Array(CompanySettings));

const SELECT = `
  SELECT name, address_lines AS "addressLines", city, region, postcode, country, phone, email,
         tax_registrations AS "taxRegistrations",
         payment_instructions AS "paymentInstructions",
         revenue_per_labour_hour_target::float8 AS "revenuePerLabourHourTarget",
         stock_board_overage_pct::float8 AS "stockBoardOveragePct",
         yield_tolerance_pct::float8 AS "yieldTolerancePct",
         updated_at AS "updatedAt"
  FROM company_settings WHERE id`;

/** RL Packaging's own details for printed documents: one row (migration 20261221000000). */
export class CompanyRepo extends Context.Service<
  CompanyRepo,
  {
    readonly get: Effect.Effect<CompanySettings>;
    readonly update: (
      input: UpdateCompanySettingsPayload,
    ) => Effect.Effect<CompanySettings, ValidationFailed, CurrentUser>;
  }
>()("rl-one/company/CompanyRepo") {
  static readonly layer = Layer.effect(
    CompanyRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const get = sql`${sql.literal(SELECT)}`.pipe(
        Effect.flatMap(decodeSettings),
        Effect.map((rows) => rows[0]!),
        Effect.orDie,
        Effect.withSpan("CompanyRepo.get"),
      );

      const update = Effect.fn("CompanyRepo.update")(function* (
        input: UpdateCompanySettingsPayload,
      ) {
        const name = input.name.trim();
        if (name === "") {
          return yield* new ValidationFailed({ message: "The company needs a name" });
        }
        const names = input.taxRegistrations.map((r) => r.name.trim().toUpperCase());
        if (new Set(names).size !== names.length) {
          return yield* new ValidationFailed({
            message: "Each tax registration needs its own name",
          });
        }
        const registrations = input.taxRegistrations.map((r) => ({
          name: r.name.trim(),
          number: r.number.trim(),
        }));
        const updatedBy = yield* actorId;
        yield* sql`
          INSERT INTO company_settings (id, name, address_lines, city, region, postcode, country,
                                        phone, email, tax_registrations, payment_instructions,
                                        revenue_per_labour_hour_target, stock_board_overage_pct,
                                        yield_tolerance_pct, updated_at, updated_by)
          VALUES (true, ${name},
                  ${input.addressLines.map((l) => l.trim()).filter((l) => l !== "")},
                  ${input.city.trim()}, ${input.region.trim()}, ${input.postcode.trim()},
                  ${input.country.trim()}, ${input.phone.trim()}, ${input.email.trim()},
                  ${JSON.stringify(registrations)}::jsonb,
                  ${input.paymentInstructions?.trim() ?? ""},
                  ${input.revenuePerLabourHourTarget ?? null},
                  ${input.stockBoardOveragePct ?? 5}, ${input.yieldTolerancePct ?? 5}, now(),
                  ${updatedBy})
          ON CONFLICT (id) DO UPDATE SET
            name = excluded.name, address_lines = excluded.address_lines, city = excluded.city,
            region = excluded.region, postcode = excluded.postcode, country = excluded.country,
            phone = excluded.phone, email = excluded.email,
            tax_registrations = excluded.tax_registrations,
            payment_instructions = CASE WHEN ${input.paymentInstructions === undefined}
                                        THEN company_settings.payment_instructions
                                        ELSE excluded.payment_instructions END,
            revenue_per_labour_hour_target =
              CASE WHEN ${input.revenuePerLabourHourTarget === undefined}
                   THEN company_settings.revenue_per_labour_hour_target
                   ELSE excluded.revenue_per_labour_hour_target END,
            stock_board_overage_pct =
              CASE WHEN ${input.stockBoardOveragePct === undefined}
                   THEN company_settings.stock_board_overage_pct
                   ELSE excluded.stock_board_overage_pct END,
            yield_tolerance_pct =
              CASE WHEN ${input.yieldTolerancePct === undefined}
                   THEN company_settings.yield_tolerance_pct
                   ELSE excluded.yield_tolerance_pct END,
            updated_at = excluded.updated_at,
            updated_by = excluded.updated_by
        `.pipe(Effect.orDie);
        return yield* get;
      });

      return CompanyRepo.of({ get, update });
    }),
  );
}
