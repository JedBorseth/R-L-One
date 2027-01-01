import {
  type CreateDeliveryAddressInput,
  type CustomerCode,
  type CustomerNotFound,
  countryOfRegion,
  DeliveryAddress,
  type InvalidState,
  NotFound,
  regionCountryMismatch,
  regionProblem,
  type UnknownReference,
  type UpdateDeliveryAddressInput,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { withPin } from "../shared/addressPin.ts";
import { References } from "../shared/index.ts";
import { refuseChanged } from "../shared/openedWith.ts";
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
    ) => Effect.Effect<DeliveryAddress, CustomerNotFound | UnknownReference | ValidationFailed>;
    readonly update: (
      input: UpdateDeliveryAddressInput,
    ) => Effect.Effect<
      DeliveryAddress,
      InvalidState | NotFound | UnknownReference | ValidationFailed
    >;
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
               always_blind AS "alwaysBlind",
               delivery_restrictions AS "deliveryRestrictions", delivery_code AS "deliveryCode",
               zone_code AS "zoneCode", tax_code AS "taxCode", active,
               carrier_name AS "carrierName", freight_bill_to AS "freightBillTo",
               freight_class AS "freightClass",
               notify_before_shipping AS "notifyBeforeShipping",
               invoice_before_shipping AS "invoiceBeforeShipping", driver_note AS "driverNote",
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

      /**
       * A province or state and the country it is in go together, as on the account's own
       * address. Saved without a country, an address takes its province's or state's: a US
       * state is in the US, not the CA every address starts as, so its BOL prints the
       * country. A state given with the other country is refused, and so are two letters that
       * are no province or state. `region` is the one given,
       * or the one on file when only the country changes.
       */
      const placeCountry = (region: string | undefined, country: string | undefined) => {
        const unknown = regionProblem(region ?? "", country ?? "");
        if (unknown !== null) return Effect.fail(new ValidationFailed({ message: unknown }));
        if (country === undefined) {
          const within = region === undefined ? null : countryOfRegion(region);
          return Effect.succeed(within === null ? {} : { country: within });
        }
        const mismatch = regionCountryMismatch(region ?? "", country);
        return mismatch === null
          ? Effect.succeed({})
          : Effect.fail(new ValidationFailed({ message: mismatch }));
      };

      /** A blind BOL prints the address's own name, never the customer's, so it needs one. */
      const checkBlind = (address: { readonly alwaysBlind: boolean; readonly name: string }) =>
        address.alwaysBlind && address.name.trim() === ""
          ? Effect.fail(
              new ValidationFailed({
                message:
                  "An address that always ships blind needs a name: it is all a blind BOL prints",
              }),
            )
          : Effect.void;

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
          yield* checkBlind({ alwaysBlind: input.alwaysBlind === true, name: input.name ?? "" });
          const place = yield* placeCountry(input.region, input.country);
          // Locking the account serialises numbering of its addresses.
          yield* customers.ensureExists(input.customerCode, true);
          const [next] = yield* sql`
            SELECT coalesce(max(number), 0) + 1 AS number FROM delivery_addresses
            WHERE customer_code = ${input.customerCode}
          `.pipe(Effect.flatMap(decodeNumbers), Effect.orDie);
          const id = yield* firstId(sql`
            INSERT INTO delivery_addresses ${sql.insert({ ...columnsOf(input), ...place, number: next!.number })}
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
          yield* sql`SELECT id FROM delivery_addresses WHERE id = ${input.id} FOR UPDATE`;
          const current = yield* find(input.id);
          if (current) {
            const about = { entity: "DeliveryAddress", key: String(input.id) };
            yield* refuseChanged(about, input, current);
          }
          yield* checkCodes(input);
          // A country sent on its own is checked against the province or state on file.
          const region =
            input.region ?? (input.country === undefined ? undefined : current?.region);
          const columns: Record<string, unknown> = {
            ...columnsOf(withPin(input, current), ["id", "opened"]),
            ...(yield* placeCountry(region, input.country)),
          };
          if (Object.keys(columns).length > 0) {
            yield* sql`
              UPDATE delivery_addresses SET ${sql.update(columns)} WHERE id = ${input.id}
            `.pipe(Effect.orDie);
          }
          const address = yield* find(input.id);
          if (!address) {
            return yield* new NotFound({ entity: "DeliveryAddress", key: String(input.id) });
          }
          if (input.alwaysBlind !== undefined || input.name !== undefined) {
            yield* checkBlind(address);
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
