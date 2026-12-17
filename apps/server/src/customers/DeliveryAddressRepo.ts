import {
  type CreateDeliveryAddressInput,
  type CustomerCode,
  type CustomerNotFound,
  DeliveryAddress,
  NotFound,
  type UnknownReference,
  type UpdateDeliveryAddressInput,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { References } from "../shared/index.ts";
import { CustomerRepo } from "./CustomerRepo.ts";
import { columnsOf, firstId, pageOf } from "./sqlHelpers.ts";

const decodeAddresses = Schema.decodeUnknownEffect(Schema.Array(DeliveryAddress));
const decodeNumbers = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ number: Schema.Int })),
);

export interface ListDeliveryAddressesInput {
  readonly customerCode: CustomerCode;
  readonly includeInactive?: boolean;
  readonly limit?: number;
  readonly offset?: number;
}

/**
 * Numbered delivery addresses of a customer. Number 0 is reserved for the account's own
 * address and never created here; new addresses take the next free number from 1.
 */
export class DeliveryAddressRepo extends Context.Service<
  DeliveryAddressRepo,
  {
    readonly list: (
      input: ListDeliveryAddressesInput,
    ) => Effect.Effect<ReadonlyArray<DeliveryAddress>, CustomerNotFound>;
    readonly create: (
      input: CreateDeliveryAddressInput,
    ) => Effect.Effect<DeliveryAddress, CustomerNotFound | UnknownReference>;
    readonly update: (
      input: UpdateDeliveryAddressInput,
    ) => Effect.Effect<DeliveryAddress, NotFound | UnknownReference>;
  }
>()("rl-one/DeliveryAddressRepo") {
  static readonly layer = Layer.effect(
    DeliveryAddressRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const references = yield* References;
      const customers = yield* CustomerRepo;

      const select = sql`
        SELECT id, customer_code AS "customerCode", number, name, short_name AS "shortName", address_lines AS "addressLines",
               city, region, country, postcode, phone, contact_name AS "contactName",
               contact_email AS "contactEmail", is_default AS "isDefault", trade_delivery AS "tradeDelivery",
               delivery_restrictions AS "deliveryRestrictions", delivery_code AS "deliveryCode",
               zone_code AS "zoneCode", tax_code AS "taxCode", active,
               CASE WHEN latitude IS NULL THEN NULL
                    ELSE json_build_object('lat', latitude::float8, 'lng', longitude::float8)
               END AS location
        FROM delivery_addresses
      `;

      const find = (id: number) =>
        sql`${select} WHERE id = ${id}`.pipe(
          Effect.flatMap(decodeAddresses),
          Effect.map((rows) => rows[0]),
          Effect.orDie,
        );

      const checkCodes = Effect.fn("DeliveryAddressRepo.checkCodes")(function* (fields: {
        readonly deliveryCode?: string | null;
        readonly zoneCode?: string | null;
        readonly taxCode?: string | null;
      }) {
        yield* references.check("deliveryCode", "delivery_code", fields.deliveryCode);
        yield* references.check("zoneCode", "zone", fields.zoneCode);
        yield* references.check("taxCode", "tax_code", fields.taxCode);
      });

      /** Only one default address per customer. */
      const clearOtherDefaults = (customerCode: string, id: number) =>
        sql`
          UPDATE delivery_addresses SET is_default = false
          WHERE customer_code = ${customerCode} AND id <> ${id} AND is_default
        `.pipe(Effect.asVoid, Effect.orDie);

      const list = Effect.fn("DeliveryAddressRepo.list")(function* (
        input: ListDeliveryAddressesInput,
      ) {
        yield* customers.ensureExists(input.customerCode);
        const { limit, offset } = pageOf(input);
        return yield* sql`
          ${select}
          WHERE customer_code = ${input.customerCode} AND (${input.includeInactive ?? false} OR active)
          ORDER BY number
          LIMIT ${limit} OFFSET ${offset}
        `.pipe(Effect.flatMap(decodeAddresses), Effect.orDie);
      });

      const create = Effect.fn("DeliveryAddressRepo.create")(
        function* (input: CreateDeliveryAddressInput) {
          yield* checkCodes(input);
          // Locking the account serialises numbering of its addresses.
          yield* customers.ensureExists(input.customerCode, true);
          const [next] = yield* sql`
            SELECT coalesce(max(number), 0) + 1 AS number FROM delivery_addresses
            WHERE customer_code = ${input.customerCode}
          `.pipe(Effect.flatMap(decodeNumbers), Effect.orDie);
          const id = yield* firstId(sql`
            INSERT INTO delivery_addresses ${sql.insert({ ...columnsOf(input), number: next!.number })}
            RETURNING id
          `).pipe(Effect.orDie);
          if (input.isDefault) yield* clearOtherDefaults(input.customerCode, id);
          return (yield* find(id))!;
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const update = Effect.fn("DeliveryAddressRepo.update")(
        function* (input: UpdateDeliveryAddressInput) {
          yield* checkCodes(input);
          const columns = columnsOf(input, ["id"]);
          if (Object.keys(columns).length > 0) {
            yield* sql`
              UPDATE delivery_addresses SET ${sql.update(columns)} WHERE id = ${input.id}
            `.pipe(Effect.orDie);
          }
          const address = yield* find(input.id);
          if (!address) {
            return yield* new NotFound({ entity: "DeliveryAddress", key: String(input.id) });
          }
          if (input.isDefault) yield* clearOtherDefaults(address.customerCode, address.id);
          return address;
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      return DeliveryAddressRepo.of({ list, create, update });
    }),
  );
}
