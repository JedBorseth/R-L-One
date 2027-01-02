import {
  type CreateDeliveryAddressInput,
  type CustomerRpcs,
  DeliveryAddress,
  type UpdateDeliveryAddressInput,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { withPin } from "../shared/addressPin.ts";
import { checkedBy } from "../shared/atOnce.ts";
import { References } from "../shared/index.ts";
import { refuseChanged } from "../shared/openedWith.ts";
import type { Payloads } from "../shared/payload.ts";
import { invalid, notFound } from "../shared/refusals.ts";
import { atomic, rowAs, rowsAs } from "../shared/rows.ts";
import { oneOr } from "../shared/sqlParts.ts";
import { CustomerRepo } from "./CustomerRepo.ts";
import { placeCountry } from "./placeCountry.ts";
import { columnsOf, firstId, pageOf } from "./sqlHelpers.ts";

const readAddresses = rowsAs(DeliveryAddress);
const readNumber = rowAs(Schema.Struct({ number: Schema.Int }));

/**
 * Numbered delivery addresses of a customer. Number 0 is reserved for the account's own
 * address and never created here; new addresses take the next free number from 1.
 */
export class DeliveryAddressRepo extends Context.Service<DeliveryAddressRepo>()(
  "rl-one/DeliveryAddressRepo",
  {
    make: Effect.gen(function* () {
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

      const find = (id: number) => sql`${select} WHERE id = ${id}`.pipe(readAddresses);
      const get = (id: number) => find(id).pipe(oneOr(notFound("DeliveryAddress", id)));

      const checkCodes = Effect.fn("DeliveryAddressRepo.checkCodes")(function* (fields: {
        readonly deliveryCode?: string | null;
        readonly zoneCode?: string | null;
        readonly taxCode?: string | null;
      }) {
        yield* references.check("deliveryCode", "delivery_code", fields.deliveryCode);
        yield* references.check("zoneCode", "zone", fields.zoneCode);
        yield* references.check("taxCode", "tax_code", fields.taxCode);
      });

      /** A blind BOL prints the address's own name, never the customer's, so it needs one. */
      const checkBlind = (address: { readonly alwaysBlind: boolean; readonly name: string }) =>
        address.alwaysBlind && address.name.trim() === ""
          ? Effect.fail(
              invalid(
                "An address that always ships blind needs a name: it is all a blind BOL prints",
              ),
            )
          : Effect.void;

      /** Only one default address per customer. */
      const clearOtherDefaults = (customerCode: string, id: number) =>
        sql`
          UPDATE delivery_addresses SET is_default = false
          WHERE customer_code = ${customerCode} AND id <> ${id} AND is_default
        `.pipe(Effect.asVoid, Effect.orDie);

      const list = Effect.fn("DeliveryAddressRepo.list")(function* (
        input: Payloads<typeof CustomerRpcs>["listDeliveryAddresses"],
      ) {
        const { limit, offset } = pageOf(input);
        return yield* sql`
          ${select}
          WHERE customer_code = ${input.customerCode} AND (${input.includeInactive ?? false} OR active)
          ORDER BY number
          LIMIT ${limit} OFFSET ${offset}
        `.pipe(readAddresses, checkedBy(customers.ensureExists(input.customerCode)));
      });

      const create = Effect.fn("DeliveryAddressRepo.create")(function* (
        input: CreateDeliveryAddressInput,
      ) {
        yield* checkCodes(input);
        yield* checkBlind({ alwaysBlind: input.alwaysBlind === true, name: input.name ?? "" });
        const place = yield* placeCountry(input.region, input.country);
        // Locking the account serialises numbering of its addresses.
        yield* customers.ensureExists(input.customerCode, true);
        const next = yield* sql`
            SELECT coalesce(max(number), 0) + 1 AS number FROM delivery_addresses
            WHERE customer_code = ${input.customerCode}
          `.pipe(readNumber);
        const columns = { ...columnsOf(input), ...place, number: next.number };
        const id = yield* firstId(
          sql`INSERT INTO delivery_addresses ${sql.insert(columns)} RETURNING id`,
        );
        if (input.isDefault) yield* clearOtherDefaults(input.customerCode, id);
        return yield* Effect.orDie(get(id));
      }, atomic(sql));

      const update = Effect.fn("DeliveryAddressRepo.update")(function* (
        input: UpdateDeliveryAddressInput,
      ) {
        yield* sql`SELECT id FROM delivery_addresses WHERE id = ${input.id} FOR UPDATE`;
        const [current] = yield* find(input.id);
        if (current) {
          const about = { entity: "DeliveryAddress", key: String(input.id) };
          yield* refuseChanged(about, input, current);
        }
        yield* checkCodes(input);
        // A country sent on its own is checked against the province or state on file.
        const region = input.region ?? (input.country === undefined ? undefined : current?.region);
        const columns = {
          ...columnsOf(withPin(input, current), ["id", "opened"]),
          ...(yield* placeCountry(region, input.country)),
        };
        if (Object.keys(columns).length > 0) {
          yield* sql`
              UPDATE delivery_addresses SET ${sql.update(columns)} WHERE id = ${input.id}
            `.pipe(Effect.orDie);
        }
        const address = yield* get(input.id);
        if (input.alwaysBlind !== undefined || input.name !== undefined) {
          yield* checkBlind(address);
        }
        if (input.isDefault) yield* clearOtherDefaults(address.customerCode, address.id);
        return address;
      }, atomic(sql));

      return { list, create, update };
    }),
  },
) {
  static readonly layer = Layer.effect(DeliveryAddressRepo, DeliveryAddressRepo.make);
}
