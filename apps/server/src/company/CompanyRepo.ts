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
         us_invoice_origin AS "usInvoiceOrigin", us_invoice_maker AS "usInvoiceMaker",
         revenue_per_labour_hour_target::float8 AS "revenuePerLabourHourTarget",
         stock_board_overage_pct::float8 AS "stockBoardOveragePct",
         yield_tolerance_pct::float8 AS "yieldTolerancePct",
         ink_count_days AS "inkCountDays",
         prepay_orders_default AS "prepayOrdersDefault",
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

      const update = Effect.fn("CompanyRepo.update")(
        function* (changes: UpdateCompanySettingsPayload) {
          yield* sql`SELECT 1 FROM company_settings FOR UPDATE`;
          const input = { ...(yield* get), ...changes };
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
            UPDATE company_settings SET
              name = ${name},
              address_lines = ${input.addressLines.map((l) => l.trim()).filter((l) => l !== "")},
              city = ${input.city.trim()}, region = ${input.region.trim()},
              postcode = ${input.postcode.trim()}, country = ${input.country.trim()},
              phone = ${input.phone.trim()}, email = ${input.email.trim()},
              tax_registrations = ${JSON.stringify(registrations)}::jsonb,
              payment_instructions = ${input.paymentInstructions.trim()},
              us_invoice_origin = ${input.usInvoiceOrigin.trim()},
              us_invoice_maker = ${input.usInvoiceMaker.trim()},
              revenue_per_labour_hour_target = ${input.revenuePerLabourHourTarget},
              stock_board_overage_pct = ${input.stockBoardOveragePct},
              yield_tolerance_pct = ${input.yieldTolerancePct},
              ink_count_days = ${input.inkCountDays},
              prepay_orders_default = ${input.prepayOrdersDefault},
              updated_at = now(), updated_by = ${updatedBy}
          `;
          return yield* get;
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      return CompanyRepo.of({ get, update });
    }),
  );
}
