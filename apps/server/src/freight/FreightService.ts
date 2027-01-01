import {
  AlreadyExists,
  DeliveryPostCode,
  type FreightEstimate,
  type FreightLineInput,
  type FreightLineMethod,
  type FreightMethod,
  type FreightProposalResult,
  type FreightRateCard,
  type FreightServiceLevel,
  FreightSettings,
  FreightTerms,
  FreightZone,
  freightZoneText,
  InvalidState,
  LB_PER_TON,
  NotFound,
  normaliseCity,
  normalisePostCode,
  othersPayFreight,
  othersPayFreightText,
  type ProposeDespatchFreightPayload,
  type ProposeFreightPayload,
  type SaveDeliveryPostCodePayload,
  type SaveFreightZonePayload,
  type UnknownReference,
  type UpdateFreightSettingsPayload,
  ValidationFailed,
  zoneFreight,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { InvoiceStore } from "../invoicing/InvoiceStore.ts";
import { amountIn, isForeign } from "../sales/currency.ts";
import { References } from "../shared/References.ts";

/**
 * Freight on a despatch (docs/transport.md, "Freight"): the freight method and default
 * delivery costs (PCKm019), the post codes mapped to zones (PCKm020), the freight a despatch
 * would get from the delivery code (PCKm017) or zone (PCKm027) prices, and the freight line
 * on a despatch's pending invoice.
 */

const decodeSettings = Schema.decodeUnknownEffect(Schema.Array(FreightSettings));
const decodePostCodes = Schema.decodeUnknownEffect(Schema.Array(DeliveryPostCode));

const SETTINGS_SELECT = `
  SELECT method, single_wall_cost::float8 AS "singleWallCost",
         double_wall_cost::float8 AS "doubleWallCost", single_wall_qty AS "singleWallQty",
         double_wall_qty AS "doubleWallQty", pallet_length_in::float8 AS "palletLengthIn",
         pallet_width_in::float8 AS "palletWidthIn", fuel_pct::float8 AS "fuelPct",
         updated_at AS "updatedAt"
  FROM freight_settings`;

const POST_CODE_SELECT = `
  SELECT p.postcode, p.all_codes AS "allCodes", p.zone_code AS "zoneCode",
         coalesce(z.description, '') AS "zoneDescription", p.price::float8 AS price,
         p.price_unit AS "priceUnit", p.colour
  FROM delivery_post_codes p
  LEFT JOIN reference_codes z ON z.kind = 'zone' AND z.code = p.zone_code`;

const decodeZones = Schema.decodeUnknownEffect(Schema.Array(FreightZone));
const ZONE_SELECT = `
  SELECT f.zone_code AS "zoneCode", coalesce(z.description, '') AS "zoneName",
         f.rate_per AS "ratePer", f.minimum::float8 AS minimum, f.cities,
         coalesce((SELECT json_agg(json_build_object(
                             'fromPallets', r.from_pallets, 'standard', r.standard::float8,
                             'heavy', r.heavy::float8, 'rush', r.rush::float8)
                           ORDER BY r.from_pallets)
                   FROM freight_zone_rates r WHERE r.zone_code = f.zone_code),
                  '[]'::json) AS rates
  FROM freight_zones f
  LEFT JOIN reference_codes z ON z.kind = 'zone' AND z.code = f.zone_code`;

/** Where a despatch goes and what it carries: what freight is worked out from. */
const Shipment = Schema.Struct({
  applyDeliveryCharge: Schema.Boolean,
  customerName: Schema.String,
  addressFound: Schema.Boolean,
  deliveryCode: Schema.NullOr(Schema.String),
  zoneCode: Schema.NullOr(Schema.String),
  postcode: Schema.String,
  city: Schema.String,
});
const decodeShipments = Schema.decodeUnknownEffect(Schema.Array(Shipment));

const PricedCode = Schema.Struct({
  code: Schema.String,
  description: Schema.String,
  price: Schema.NullOr(Schema.Number),
  priceUnit: Schema.NullOr(Schema.String),
});
const decodePricedCodes = Schema.decodeUnknownEffect(Schema.Array(PricedCode));

const Unit = Schema.Struct({
  code: Schema.String,
  description: Schema.String,
  unitType: Schema.NullOr(Schema.String),
  perValue: Schema.NullOr(Schema.Number),
});
const decodeUnits = Schema.decodeUnknownEffect(Schema.Array(Unit));

const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));
const decodeWalls = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ doubleWall: Schema.Boolean })),
);

const StoredDespatch = Schema.Struct({
  status: Schema.String,
  customerCode: Schema.String,
  deliveryAddressId: Schema.NullOr(Schema.Int),
  palletCount: Schema.NullOr(Schema.Int),
  grossWeight: Schema.NullOr(Schema.Number),
  volume: Schema.NullOr(Schema.Number),
  freightLineId: Schema.NullOr(Schema.Int),
  freightTerms: FreightTerms,
  freightReason: Schema.String,
  invoiceId: Schema.NullOr(Schema.Int),
  invoiceNo: Schema.NullOr(Schema.Int),
  invoiceStatus: Schema.NullOr(Schema.String),
  salesOrderNo: Schema.NullOr(Schema.Int),
  customerPo: Schema.NullOr(Schema.String),
  taxCode: Schema.NullOr(Schema.String),
  lines: Schema.Array(
    Schema.Struct({
      salesOrderLineId: Schema.Int,
      quantity: Schema.Number,
      palletCount: Schema.NullOr(Schema.Int),
    }),
  ),
});
const decodeStored = Schema.decodeUnknownEffect(Schema.Array(StoredDespatch));

const roundCents = (value: number) => Math.round(value * 100) / 100;
/** The currency and rate of the orders a despatch ships (`SaleCurrency`). */
const decodeCurrencies = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ code: Schema.String, rate: Schema.NullOr(Schema.Number) })),
);
const money = (value: number) => value.toFixed(2);
const count = (value: number, one: string, many = `${one}s`) =>
  `${value.toLocaleString("en-CA")} ${value === 1 ? one : many}`;

/** Why there is no freight per pallet yet, when the pallets are not known. */
const palletsMissing = (load: Load, priced: string) =>
  load.somePallets
    ? "Enter the pallets on every line, or for the whole shipment, to see the freight: a line left blank is counted from the stock pallets it ships on"
    : `Enter how many pallets the shipment goes on: ${priced}`;

/**
 * Pounds in one of each weight unit: a BOL's gross weight is in pounds. A weight unit not here
 * is priced by the pound.
 */
const WEIGHT_UNITS: Readonly<Record<string, { readonly lb: number; readonly label: string }>> = {
  LB: { lb: 1, label: "lb" },
  LBS: { lb: 1, label: "lb" },
  KG: { lb: 2.204_622_6, label: "kg" },
  KGS: { lb: 2.204_622_6, label: "kg" },
  TON: { lb: LB_PER_TON, label: "tons" },
  TNE: { lb: 2204.622_6, label: "tonnes" },
};
/** Litres in a cubic foot, which a BOL's volume is in. */
const LITRES_PER_FT3 = 28.316_847;

type Proposal = { readonly amount: number; readonly basis: string } | { readonly reason: string };

/** What a despatch carries, for a price per unit. */
interface Load {
  readonly quantity: number;
  /** Null when not known: none typed, or only some lines' (`somePallets`). */
  readonly pallets: number | null;
  readonly somePallets: boolean;
  readonly grossWeight: number | null;
  readonly volume: number | null;
}

export type ProposalInput = Omit<ProposeDespatchFreightPayload, "lines"> & {
  readonly lines: ReadonlyArray<{
    readonly salesOrderLineId: number;
    readonly quantity: number;
    readonly palletCount?: number | null | undefined;
  }>;
};

/** The freight worked out for a despatch, with its line method and invoice description. */
export interface WorkedFreight {
  readonly method: FreightMethod;
  readonly line: {
    readonly method: FreightLineMethod;
    readonly description: string;
    readonly amount: number;
    readonly basis: string;
  } | null;
  readonly reason: string;
}

export class FreightService extends Context.Service<
  FreightService,
  {
    readonly settings: Effect.Effect<FreightSettings>;
    readonly updateSettings: (
      input: UpdateFreightSettingsPayload,
    ) => Effect.Effect<FreightSettings>;
    readonly listPostCodes: Effect.Effect<ReadonlyArray<DeliveryPostCode>>;
    readonly savePostCode: (
      input: SaveDeliveryPostCodePayload,
    ) => Effect.Effect<DeliveryPostCode, AlreadyExists | UnknownReference | ValidationFailed>;
    readonly deletePostCode: (postcode: string) => Effect.Effect<void, NotFound>;
    readonly rateCard: Effect.Effect<FreightRateCard>;
    readonly saveZone: (
      input: SaveFreightZonePayload,
    ) => Effect.Effect<FreightZone, UnknownReference | ValidationFailed>;
    readonly deleteZone: (zoneCode: string) => Effect.Effect<void, NotFound>;
    /** The rate card's freight for a delivery to a customer, whatever the freight method. */
    readonly estimate: (input: ProposeFreightPayload) => Effect.Effect<FreightEstimate, NotFound>;
    /** The freight the settings give for a despatch about to be made. */
    readonly propose: (input: ProposalInput) => Effect.Effect<WorkedFreight, NotFound>;
    /**
     * Put a freight line on a despatch's pending invoice, replacing any it has: `freight` as
     * given, null for none, undefined for what the settings give. On a new despatch
     * (`creating`) a despatch without an invoice is skipped; otherwise it is refused. On a load
     * whose freight somebody else pays (`othersPayFreight`) it needs a `reason`, and a new one gets
     * none from the settings.
     */
    readonly applyToDespatch: (
      despatchNo: number,
      freight: FreightLineInput | null | undefined,
      options?: { readonly creating?: boolean; readonly reason?: string },
    ) => Effect.Effect<void, NotFound | InvalidState | ValidationFailed>;
  }
>()("rl-one/freight/FreightService") {
  static readonly layer = Layer.effect(
    FreightService,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const references = yield* References;
      const invoices = yield* InvoiceStore;

      const settings = sql`${sql.literal(SETTINGS_SELECT)}`.pipe(
        Effect.flatMap(decodeSettings),
        Effect.map((rows) => rows[0]!),
        Effect.orDie,
        Effect.withSpan("FreightService.settings"),
      );

      const updateSettings = Effect.fn("FreightService.updateSettings")(function* (
        input: UpdateFreightSettingsPayload,
      ) {
        const kept = <A>(value: A | undefined, column: string) =>
          value === undefined ? sql.literal(column) : sql`${value}`;
        yield* sql`
          UPDATE freight_settings
          SET method = ${kept(input.method, "method")},
              single_wall_cost = ${kept(input.singleWallCost, "single_wall_cost")},
              double_wall_cost = ${kept(input.doubleWallCost, "double_wall_cost")},
              single_wall_qty = ${kept(input.singleWallQty, "single_wall_qty")},
              double_wall_qty = ${kept(input.doubleWallQty, "double_wall_qty")},
              pallet_length_in = ${kept(input.palletLengthIn, "pallet_length_in")},
              pallet_width_in = ${kept(input.palletWidthIn, "pallet_width_in")},
              fuel_pct = ${kept(input.fuelPct, "fuel_pct")},
              updated_at = now()
        `.pipe(Effect.orDie);
        return yield* settings;
      });

      const postCode = (postcode: string) =>
        sql`${sql.literal(POST_CODE_SELECT)} WHERE p.postcode = ${postcode}`.pipe(
          Effect.flatMap(decodePostCodes),
          Effect.map((rows) => rows[0]),
          Effect.orDie,
        );

      const listPostCodes = sql`${sql.literal(POST_CODE_SELECT)} ORDER BY p.postcode`.pipe(
        Effect.flatMap(decodePostCodes),
        Effect.orDie,
        Effect.withSpan("FreightService.listPostCodes"),
      );

      const savePostCode = Effect.fn("FreightService.savePostCode")(function* (
        input: SaveDeliveryPostCodePayload,
      ) {
        const code = normalisePostCode(input.postcode);
        if (code.length === 0 || code.length > 10) {
          return yield* new ValidationFailed({ message: "Give a post code of 1 to 10 letters" });
        }
        const existing = yield* postCode(code);
        const price = input.price === undefined ? (existing?.price ?? null) : input.price;
        const priceUnit =
          input.priceUnit === undefined ? (existing?.priceUnit ?? null) : input.priceUnit;
        if ((price === null) !== (priceUnit === null)) {
          return yield* new ValidationFailed({
            message: "Give the price with the unit it is per, or neither",
          });
        }
        const zoneCode = input.zoneCode ?? existing?.zoneCode;
        if (zoneCode === undefined) {
          return yield* new ValidationFailed({ message: "Pick the zone" });
        }
        yield* references.checkAll([
          ["zoneCode", "zone", zoneCode],
          ["priceUnit", "unit", priceUnit],
        ]);
        const allCodes = input.allCodes ?? existing?.allCodes ?? false;
        const colour = input.colour === undefined ? (existing?.colour ?? null) : input.colour;
        const saved = yield* sql`
          INSERT INTO delivery_post_codes (postcode, all_codes, zone_code, price, price_unit,
                                           colour)
          VALUES (${code}, ${allCodes}, ${zoneCode}, ${price}, ${priceUnit}, ${colour})
          ON CONFLICT (postcode) ${
            input.create
              ? sql`DO NOTHING`
              : sql`DO UPDATE
                SET all_codes = EXCLUDED.all_codes, zone_code = EXCLUDED.zone_code,
                    price = EXCLUDED.price, price_unit = EXCLUDED.price_unit,
                    colour = EXCLUDED.colour, updated_at = now()`
          }
          RETURNING postcode
        `.pipe(Effect.orDie);
        if (saved.length === 0) {
          return yield* new AlreadyExists({ entity: "DeliveryPostCode", key: code });
        }
        return (yield* postCode(code))!;
      });

      const deletePostCode = Effect.fn("FreightService.deletePostCode")(function* (
        postcode: string,
      ) {
        const code = normalisePostCode(postcode);
        const rows = yield* sql`
          DELETE FROM delivery_post_codes WHERE postcode = ${code} RETURNING postcode
        `.pipe(Effect.orDie);
        if (rows.length === 0) {
          return yield* new NotFound({ entity: "DeliveryPostCode", key: code });
        }
      });

      const zones = sql`${sql.literal(ZONE_SELECT)} ORDER BY f.zone_code`.pipe(
        Effect.flatMap(decodeZones),
        Effect.orDie,
      );

      const rateCard = Effect.gen(function* () {
        return { fuelPct: (yield* settings).fuelPct, zones: yield* zones };
      }).pipe(Effect.withSpan("FreightService.rateCard"));

      const saveZone = Effect.fn("FreightService.saveZone")(function* (
        input: SaveFreightZonePayload,
      ) {
        yield* references.checkAll([["zoneCode", "zone", input.zoneCode]]);
        const bands = new Set(input.rates.map((r) => r.fromPallets));
        if (bands.size !== input.rates.length) {
          return yield* new ValidationFailed({
            message: "Two rows start at the same number of pallets",
          });
        }
        if (input.rates.some((r) => r.standard === null && r.heavy === null && r.rush === null)) {
          return yield* new ValidationFailed({ message: "Give each row at least one rate" });
        }
        const cities = new Map(
          input.cities.map((c) => [normaliseCity(c), c.trim()] as const).filter(([key]) => key),
        );
        for (const other of yield* zones) {
          const taken =
            other.zoneCode === input.zoneCode
              ? undefined
              : other.cities.find((c) => cities.has(normaliseCity(c)));
          if (taken !== undefined) {
            return yield* new ValidationFailed({
              message: `${taken} is already in zone ${other.zoneCode}`,
            });
          }
        }
        yield* Effect.gen(function* () {
          yield* sql`
            INSERT INTO freight_zones (zone_code, rate_per, minimum, cities)
            VALUES (${input.zoneCode}, ${input.ratePer}, ${input.minimum}, ${[...cities.values()]}::text[])
            ON CONFLICT (zone_code) DO UPDATE
            SET rate_per = EXCLUDED.rate_per, minimum = EXCLUDED.minimum,
                cities = EXCLUDED.cities, updated_at = now()
          `;
          yield* sql`
            DELETE FROM freight_zone_rates
            WHERE zone_code = ${input.zoneCode} AND NOT ${sql.in("from_pallets", [...bands])}
          `;
          for (const r of input.rates) {
            yield* sql`
              INSERT INTO freight_zone_rates (zone_code, from_pallets, standard, heavy, rush)
              VALUES (${input.zoneCode}, ${r.fromPallets}, ${r.standard}, ${r.heavy}, ${r.rush})
              ON CONFLICT (zone_code, from_pallets) DO UPDATE
              SET standard = EXCLUDED.standard, heavy = EXCLUDED.heavy, rush = EXCLUDED.rush
            `;
          }
        }).pipe(sql.withTransaction, Effect.orDie);
        return (yield* zones).find((z) => z.zoneCode === input.zoneCode)!;
      });

      const deleteZone = Effect.fn("FreightService.deleteZone")(function* (zoneCode: string) {
        const rows = yield* sql`
          DELETE FROM freight_zones WHERE zone_code = ${zoneCode} RETURNING zone_code
        `.pipe(Effect.orDie);
        if (rows.length === 0) return yield* new NotFound({ entity: "FreightZone", key: zoneCode });
      });

      const pricedCode = (kind: "delivery_code" | "zone", code: string) =>
        sql`
          SELECT code, description, (attributes->>'price')::float8 AS price,
                 attributes->>'priceUnit' AS "priceUnit"
          FROM reference_codes WHERE kind = ${kind} AND code = ${code}
        `.pipe(
          Effect.flatMap(decodePricedCodes),
          Effect.map((rows) => rows[0]),
          Effect.orDie,
        );

      /**
       * The post code entry for `postcode`: the one for exactly that post code, else the
       * longest that covers every code starting with it.
       */
      const postCodeFor = (postcode: string) =>
        Effect.gen(function* () {
          const code = normalisePostCode(postcode);
          if (code === "") return undefined;
          const rows = yield* sql`
            ${sql.literal(POST_CODE_SELECT)}
            WHERE p.postcode = ${code}
               OR (p.all_codes AND ${code} LIKE p.postcode || '%')
            ORDER BY (p.postcode = ${code}) DESC, length(p.postcode) DESC
            LIMIT 1
          `.pipe(Effect.flatMap(decodePostCodes), Effect.orDie);
          return rows[0];
        });

      /** A price per unit over the despatch's load. */
      const charge = Effect.fn("FreightService.charge")(function* (
        price: number,
        unitCode: string | null,
        load: Load,
      ) {
        const [unit] =
          unitCode === null
            ? []
            : yield* sql`
                SELECT code, description, attributes->>'unitType' AS "unitType",
                       (attributes->>'perValue')::float8 AS "perValue"
                FROM reference_codes WHERE kind = 'unit' AND code = ${unitCode}
              `.pipe(Effect.flatMap(decodeUnits), Effect.orDie);
        const per = `${money(price)}${unit ? ` per ${unit.description || unit.code}` : ""}`;
        // No unit, a lot unit (per-value 0) or a unit we can't measure the load in: once per
        // despatch.
        const perValue = unit?.perValue ?? 0;
        if (!unit || perValue === 0) {
          return { amount: roundCents(price), basis: `${money(price)} per delivery` } as Proposal;
        }
        const measured = (amount: number | null, what: string, missing: string): Proposal =>
          amount === null
            ? { reason: missing }
            : {
                amount: roundCents((amount / perValue) * price),
                basis: `${what} at ${per}`,
              };
        const number = (value: number) =>
          value.toLocaleString("en-CA", { maximumFractionDigits: 2 });
        const weight = WEIGHT_UNITS[unit.code] ?? { lb: 1, label: "lb" };
        const weighed = load.grossWeight === null ? null : load.grossWeight / weight.lb;
        const litres = unit.code === "LTR";
        const volume =
          load.volume === null ? null : litres ? load.volume * LITRES_PER_FT3 : load.volume;
        // The pound came in as a unit chipboard rolls are bought by, not marked as a weight.
        switch (unit.code in WEIGHT_UNITS ? "weight" : unit.unitType) {
          case "pallet":
            return measured(
              load.pallets,
              count(load.pallets ?? 0, "pallet"),
              palletsMissing(load, "the freight is priced per pallet"),
            );
          case "weight":
            return measured(
              weighed,
              `${number(weighed ?? 0)} ${weight.label}`,
              "Enter the gross weight: the freight is priced by weight",
            );
          case "volume":
            return measured(
              volume,
              `${number(volume ?? 0)} ${litres ? "litres" : "ft³"}`,
              "Enter the volume: the freight is priced by volume",
            );
          case "quantity":
            return measured(load.quantity, count(load.quantity, "unit"), "");
          default:
            return { amount: roundCents(price), basis: `${per}, charged once` } as Proposal;
        }
      });

      /** Where a delivery goes: one of the customer's addresses, or the account's own (null). */
      const shipmentTo = Effect.fn("FreightService.shipmentTo")(function* (
        customerCode: string,
        addressId: number | null,
      ) {
        const [shipment] = yield* sql`
          SELECT c.apply_delivery_charge AS "applyDeliveryCharge", c.name AS "customerName",
                 (a.id IS NOT NULL) AS "addressFound",
                 CASE WHEN a.id IS NULL THEN c.delivery_code
                      ELSE coalesce(a.delivery_code, c.delivery_code) END AS "deliveryCode",
                 CASE WHEN a.id IS NULL THEN c.zone_code
                      ELSE coalesce(a.zone_code, c.zone_code) END AS "zoneCode",
                 CASE WHEN a.id IS NULL THEN c.postcode ELSE a.postcode END AS postcode,
                 CASE WHEN a.id IS NULL THEN c.city ELSE a.city END AS city
          FROM customers c
          LEFT JOIN delivery_addresses a ON a.id = ${addressId} AND a.customer_code = c.code
          WHERE c.code = ${customerCode}
        `.pipe(Effect.flatMap(decodeShipments), Effect.orDie);
        if (!shipment) return yield* new NotFound({ entity: "Customer", key: customerCode });
        if (addressId !== null && !shipment.addressFound) {
          return yield* new NotFound({ entity: "DeliveryAddress", key: String(addressId) });
        }
        return shipment;
      });

      /**
       * The rate card's freight for a delivery: the zone of its post code, else the zone its
       * city is listed in, else the zone on the address or account.
       */
      const fromRateCard = Effect.fn("FreightService.fromRateCard")(function* (
        shipment: typeof Shipment.Type,
        pallets: number | null,
        service: FreightServiceLevel,
      ) {
        const card = yield* rateCard;
        const none = (reason: string, zoneCode: string | null = null): FreightEstimate => ({
          zoneCode,
          description: "",
          amount: null,
          basis: "",
          reason,
        });
        if (card.zones.length === 0) {
          return none("The freight rate card is empty: Setup > Freight adds zones to it.");
        }
        const entry = yield* postCodeFor(shipment.postcode);
        const city = normaliseCity(shipment.city);
        const byCity =
          city === ""
            ? undefined
            : card.zones.find((z) => z.cities.some((c) => normaliseCity(c) === city));
        const zoneCode = entry?.zoneCode ?? byCity?.zoneCode ?? shipment.zoneCode;
        if (zoneCode === null) {
          const place = [shipment.city, shipment.postcode].map((t) => t.trim()).filter(Boolean);
          return none(
            place.length === 0
              ? "The delivery address has no city or post code."
              : `${place.join(" ")} is in no freight zone (Setup > Freight).`,
          );
        }
        const zone = card.zones.find((z) => z.zoneCode === zoneCode);
        if (!zone) return none(`Zone ${zoneCode} is not on the freight rate card.`, zoneCode);
        const worked = zoneFreight(zone, service, pallets, card.fuelPct);
        return "reason" in worked
          ? none(worked.reason, zoneCode)
          : {
              zoneCode,
              description: `Freight: ${zone.zoneName || freightZoneText(zone)}`,
              amount: worked.amount,
              basis: worked.basis,
              reason: "",
            };
      });

      const estimate = Effect.fn("FreightService.estimate")(function* (
        input: ProposeFreightPayload,
      ) {
        let addressId = input.deliveryAddressId;
        if (addressId === undefined) {
          const [main] = yield* sql`
            SELECT id FROM delivery_addresses
            WHERE customer_code = ${input.customerCode} AND is_default AND active
          `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
          addressId = main?.id ?? null;
        }
        const shipment = yield* shipmentTo(input.customerCode, addressId);
        return yield* fromRateCard(shipment, input.pallets ?? null, input.service ?? "standard");
      });

      /** The first order shipped that already bills freight as a charge of its own. */
      const chargedOnOrder = (lineIds: ReadonlyArray<number>) =>
        lineIds.length === 0
          ? Effect.succeed(undefined)
          : sql`
              SELECT ch.order_no AS id FROM sales_order_charges ch
              WHERE (ch.description ~* '^freight\\M' OR ch.charge_type IN (
                  SELECT code FROM reference_codes
                  WHERE kind = 'charge_type' AND attributes -> 'quoteCharges' @> '["freight"]'))
                AND ch.order_no IN (
                SELECT order_no FROM sales_order_lines WHERE id IN ${sql.in(lineIds)})
              ORDER BY ch.order_no LIMIT 1
            `.pipe(
              Effect.flatMap(decodeIds),
              Effect.map((rows) => rows[0]?.id),
              Effect.orDie,
            );

      /** Freight as the settings work it out, in Canadian dollars. */
      const proposeCad = Effect.fn("FreightService.proposeCad")(function* (input: ProposalInput) {
        const current = yield* settings;
        const result = (line: WorkedFreight["line"], reason = ""): WorkedFreight => ({
          method: current.method,
          line,
          reason,
        });
        if (current.method === "none") {
          return result(null, "No automatic freight: Setup > Freight sets how it is worked out.");
        }
        const addressId = input.deliveryAddressId ?? null;
        const shipment = yield* shipmentTo(input.customerCode, addressId);
        if (!shipment.applyDeliveryCharge) {
          return result(
            null,
            `${shipment.customerName} does not have Apply Delivery Charge ticked, so no freight is added.`,
          );
        }
        // Pallets typed on some lines only are not the shipment's: the rest go on some too.
        const linePallets = input.lines.flatMap((l) =>
          l.palletCount == null ? [] : [l.palletCount],
        );
        const pallets =
          input.palletCount ??
          (linePallets.length > 0 && linePallets.length === input.lines.length
            ? linePallets.reduce((sum, p) => sum + p, 0)
            : null);
        const load: Load = {
          quantity: input.lines.reduce((sum, l) => sum + l.quantity, 0),
          pallets,
          somePallets: pallets === null && linePallets.length > 0,
          grossWeight: input.grossWeight ?? null,
          volume: input.volume ?? null,
        };
        const lineOf = (
          method: FreightLineMethod,
          description: string,
          proposal: Proposal,
          basisPrefix: string,
        ) =>
          "reason" in proposal
            ? result(null, proposal.reason)
            : result({
                method,
                description,
                amount: proposal.amount,
                basis: `${basisPrefix}: ${proposal.basis}`,
              });

        const charged = yield* chargedOnOrder(input.lines.map((l) => l.salesOrderLineId));
        if (charged !== undefined) {
          return result(null, `Order ${charged} already bills freight as a charge.`);
        }
        switch (current.method) {
          case "rate_card": {
            const worked = yield* fromRateCard(shipment, load.pallets, "standard");
            return worked.amount === null
              ? result(null, worked.reason)
              : result({
                  method: "rate_card",
                  description: worked.description,
                  amount: worked.amount,
                  basis: worked.basis,
                });
          }
          case "delivery_code": {
            if (shipment.deliveryCode === null) {
              return result(
                null,
                "Neither the delivery address nor the account has a delivery code.",
              );
            }
            const code = yield* pricedCode("delivery_code", shipment.deliveryCode);
            if (!code || code.price === null) {
              return result(null, `Delivery code ${shipment.deliveryCode} has no delivery price.`);
            }
            return lineOf(
              "delivery_code",
              `Freight: ${code.description || code.code}`,
              yield* charge(code.price, code.priceUnit, load),
              `Delivery code ${code.code}`,
            );
          }
          case "zone": {
            const entry = yield* postCodeFor(shipment.postcode);
            const zoneCode = entry?.zoneCode ?? shipment.zoneCode;
            if (zoneCode === null) {
              return result(
                null,
                shipment.postcode.trim() === ""
                  ? "The delivery address has no post code and no zone."
                  : `Post code ${shipment.postcode} is in no zone (Setup > Freight), and the address has no zone.`,
              );
            }
            const zone = yield* pricedCode("zone", zoneCode);
            const where = entry
              ? `Zone ${zoneCode} from post code ${entry.postcode}`
              : `Zone ${zoneCode}`;
            if (entry && entry.price !== null) {
              return lineOf(
                "zone",
                `Freight: ${zone?.description || zoneCode}`,
                yield* charge(entry.price, entry.priceUnit, load),
                `Post code ${entry.postcode} (zone ${zoneCode})`,
              );
            }
            if (!zone || zone.price === null) {
              return result(null, `Zone ${zoneCode} has no delivery price.`);
            }
            return lineOf(
              "zone",
              `Freight: ${zone.description || zone.code}`,
              yield* charge(zone.price, zone.priceUnit, load),
              where,
            );
          }
          case "default_cost": {
            if (load.pallets === null || load.pallets === 0) {
              return result(
                null,
                `${palletsMissing(load, "the default delivery cost is per pallet")}.`,
              );
            }
            const ids = input.lines.map((l) => l.salesOrderLineId);
            const [wall] = yield* sql`
              SELECT coalesce(bool_or(m.board_type IN ('double', 'triple')), false)
                       AS "doubleWall"
              FROM sales_order_lines sol
              JOIN parts p ON p.id = sol.part_id
              LEFT JOIN spec_versions v ON v.id = p.spec_version_id
              LEFT JOIN supplier_materials sm ON sm.id = v.supplier_material_id
              LEFT JOIN materials m ON m.id = sm.material_id
              WHERE sol.id IN ${sql.in(ids)}
            `.pipe(Effect.flatMap(decodeWalls), Effect.orDie);
            const double = wall?.doubleWall ?? false;
            const cost = double ? current.doubleWallCost : current.singleWallCost;
            const label = double ? "double wall" : "single wall";
            if (cost === null || cost === 0) {
              return result(null, `No default delivery cost is set for a ${label} pallet.`);
            }
            return result({
              method: "default_cost",
              description: "Freight",
              amount: roundCents(load.pallets * cost),
              basis: `Default delivery cost: ${count(load.pallets, "pallet")} of ${label} at ${money(cost)}`,
            });
          }
        }
      });

      /**
       * The freight line in the currency of the orders shipped: the settings' Canadian dollar
       * amount ÷ the order's rate for a US dollar order (docs/sales.md, "Orders in US dollars").
       */
      const propose = Effect.fn("FreightService.propose")(function* (input: ProposalInput) {
        const worked = yield* proposeCad(input);
        if (worked.line === null || input.lines.length === 0) return worked;
        const [currency] = yield* sql`
          SELECT so.currency_code AS code, so.exchange_rate::float8 AS rate
          FROM sales_order_lines sol JOIN sales_orders so ON so.order_no = sol.order_no
          WHERE sol.id IN ${sql.in(input.lines.map((l) => l.salesOrderLineId))}
          ORDER BY so.order_no DESC LIMIT 1
        `.pipe(Effect.flatMap(decodeCurrencies), Effect.orDie);
        if (!isForeign(currency)) return worked;
        const amount = amountIn(worked.line.amount, currency);
        return {
          ...worked,
          line: {
            ...worked.line,
            amount,
            basis: `${worked.line.basis} = C$${money(worked.line.amount)} ÷ ${currency.rate} = ${currency.code} ${money(amount)}`,
          },
        } satisfies WorkedFreight;
      });

      const applyToDespatch = Effect.fn("FreightService.applyToDespatch")(function* (
        despatchNo: number,
        freight: FreightLineInput | null | undefined,
        options: { readonly creating?: boolean; readonly reason?: string } = {},
      ) {
        const [stored] = yield* sql`
          SELECT d.status, d.customer_code AS "customerCode",
                 d.delivery_address_id AS "deliveryAddressId", d.pallet_count AS "palletCount",
                 d.gross_weight::float8 AS "grossWeight", d.volume::float8 AS volume,
                 d.freight_invoice_line_id AS "freightLineId",
                 d.freight_terms AS "freightTerms", d.freight_reason AS "freightReason",
                 i.id AS "invoiceId", i.invoice_no AS "invoiceNo", i.status AS "invoiceStatus",
                 i.sales_order_no AS "salesOrderNo", i.customer_po AS "customerPo",
                 ship_to_tax_code(c.code, d.delivery_address_id) AS "taxCode",
                 coalesce((SELECT json_agg(json_build_object(
                                    'salesOrderLineId', dl.sales_order_line_id,
                                    'quantity', dl.quantity::float8,
                                    'palletCount', dl.pallet_count) ORDER BY dl.id)
                           FROM despatch_lines dl WHERE dl.despatch_no = d.despatch_no),
                          '[]'::json) AS lines
          FROM despatch_notes d
          JOIN customers c ON c.code = d.customer_code
          LEFT JOIN invoices i ON i.despatch_no = d.despatch_no AND i.type = 'invoice'
                              AND i.status <> 'void'
          WHERE d.despatch_no = ${despatchNo}
          FOR UPDATE OF d
        `.pipe(Effect.flatMap(decodeStored), Effect.orDie);
        if (!stored) return yield* new NotFound({ entity: "Despatch", key: String(despatchNo) });
        const refuse = (message: string) =>
          options.creating
            ? Effect.void
            : Effect.fail(
                new InvalidState({ entity: "Despatch", key: String(despatchNo), message }),
              );
        if (stored.status !== "confirmed") return yield* refuse("The shipment is cancelled");
        if (stored.invoiceId === null) {
          return yield* refuse("The shipment raised no invoice, so it has no freight to bill");
        }
        // Lock the invoice and read its status again: an issue committing meanwhile must not
        // have freight added to (or taken off) an invoice already sent.
        const invoice = yield* invoices.lock(stored.invoiceNo!).pipe(Effect.orDie);
        if (invoice.status !== "pending") {
          return yield* refuse(
            `Invoice ${stored.invoiceNo} is already issued: bill freight on a manual invoice or credit it`,
          );
        }
        let line: { method: FreightLineMethod; description: string; amount: number } | null;
        const othersPay = othersPayFreight(stored.freightTerms);
        const reason = othersPay ? (options.reason?.trim() ?? "") || stored.freightReason : "";
        if (freight === undefined) {
          if (
            stored.lines.length === 0 ||
            (othersPay && reason === "" && stored.freightLineId === null)
          ) {
            line = null;
          } else {
            const worked = yield* propose({
              customerCode: stored.customerCode as ProposalInput["customerCode"],
              deliveryAddressId: stored.deliveryAddressId,
              lines: stored.lines,
              ...(stored.palletCount === null ? {} : { palletCount: stored.palletCount }),
              ...(stored.grossWeight === null ? {} : { grossWeight: stored.grossWeight }),
              ...(stored.volume === null ? {} : { volume: stored.volume }),
            }).pipe(Effect.catchTag("NotFound", () => Effect.succeed(null)));
            line = worked?.line ?? null;
          }
        } else if (freight === null) {
          line = null;
        } else {
          line = {
            method: "manual",
            description: freight.description.trim(),
            amount: freight.amount,
          };
        }
        if (freight && freight.amount > 0 && othersPay && reason === "") {
          return yield* new ValidationFailed({
            message: `${othersPayFreightText(stored.freightTerms)}: say why it is billed all the same, or leave it off`,
          });
        }
        // Nothing to bill and nothing billed: leave a new despatch as it is.
        if (line === null && stored.freightLineId === null && options.creating) return;

        if (stored.freightLineId !== null) {
          yield* sql`DELETE FROM invoice_lines WHERE id = ${stored.freightLineId}`.pipe(
            Effect.orDie,
          );
        }
        let lineId: number | null = null;
        if (line !== null) {
          const [next] = yield* sql`
            SELECT coalesce(max(line_no), 0)::int + 1 AS id FROM invoice_lines
            WHERE invoice_id = ${stored.invoiceId}
          `.pipe(
            Effect.flatMap(
              Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int }))),
            ),
            Effect.orDie,
          );
          lineId = yield* invoices.insertLine({
            invoiceId: stored.invoiceId,
            lineNo: next!.id,
            salesOrderNo: stored.salesOrderNo,
            customerPo: stored.customerPo ?? "",
            description: line.description,
            quantity: 1,
            price: line.amount,
            priceUnitCode: "EAC",
            goodsValue: line.amount,
            taxCode: stored.taxCode,
            taxRatePct: yield* invoices.taxRate(stored.taxCode),
            costPrice: 0,
            isCharge: true,
            chargeFor: "freight",
          });
        }
        yield* sql`
          UPDATE despatch_notes
          SET freight_method = ${line?.method ?? null},
              freight_description = ${line?.description ?? null},
              freight_amount = ${line?.amount ?? null},
              freight_invoice_line_id = ${lineId},
              freight_reason = ${line === null ? "" : reason}
          WHERE despatch_no = ${despatchNo}
        `.pipe(Effect.orDie);
        yield* invoices.applyDeposits(stored.invoiceId);
      });

      return FreightService.of({
        settings,
        updateSettings,
        listPostCodes,
        savePostCode,
        deletePostCode,
        rateCard,
        saveZone,
        deleteZone,
        estimate,
        propose,
        applyToDespatch,
      });
    }),
  );
}

/** The proposal as the RPC returns it, amounts blanked without `prices.view`. */
export const proposalResult = (worked: WorkedFreight, prices: boolean): FreightProposalResult => ({
  method: worked.method,
  proposal:
    worked.line === null
      ? null
      : {
          method: worked.line.method,
          description: worked.line.description,
          amount: prices ? worked.line.amount : null,
          basis: prices ? worked.line.basis : "",
        },
  reason: worked.reason,
});
