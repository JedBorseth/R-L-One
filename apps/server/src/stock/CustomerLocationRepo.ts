import {
  type CurrentUser,
  CustomerLocationStockLine,
  type CustomerLocationTransferLine,
  InsufficientStock,
  LocatedStockLine,
  NotFound,
  type StockClass,
  type UnknownReference,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { containsPattern } from "../customers/sqlHelpers.ts";
import { References } from "../shared/References.ts";
import { StockLedger } from "../shared/StockLedger.ts";

export interface CustomerLocationStockInput {
  readonly customerCode?: string;
  readonly areaFrom?: string;
  readonly areaTo?: string;
  readonly locationFrom?: string;
  readonly locationTo?: string;
  readonly customerLocationsOnly?: boolean;
  readonly limit?: number;
  readonly offset?: number;
}

export interface LocatedStockInput {
  readonly stockClass?: StockClass;
  readonly warehouseCode?: string;
  readonly locationCode?: string;
  readonly customerCode?: string;
  readonly search?: string;
  readonly limit?: number;
  readonly offset?: number;
}

export interface TransferCustomerLocationStockInput {
  readonly customerCode: string;
  readonly lines: ReadonlyArray<CustomerLocationTransferLine>;
}

const decodeCustomerLines = Schema.decodeUnknownEffect(Schema.Array(CustomerLocationStockLine));
const decodeLocatedLines = Schema.decodeUnknownEffect(Schema.Array(LocatedStockLine));
const decodePart = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      id: Schema.Int,
      partNo: Schema.String,
      kind: Schema.String,
      customerCode: Schema.NullOr(Schema.String),
    }),
  ),
);
const decodeLocations = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ code: Schema.String, customerCode: Schema.NullOr(Schema.String) })),
);
const decodePallets = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      id: Schema.Int,
      quantity: Schema.Number,
      unitCost: Schema.Number,
      worksOrderNo: Schema.NullOr(Schema.Int),
      warehouseCode: Schema.NullOr(Schema.String),
      palletTypeCode: Schema.NullOr(Schema.String),
      reference: Schema.String,
      firstSplit: Schema.Int,
    }),
  ),
);

/** List paging: `limit` defaults to 100 and is capped at 500. */
const pageOf = (input: { readonly limit?: number; readonly offset?: number }) => ({
  limit: Math.min(input.limit ?? 100, 500),
  offset: input.offset ?? 0,
});

/** Quantities are held to two decimals; compare them in hundredths. */
const cents = (n: number) => Math.round(n * 100);

/**
 * Stock by location for customers (Customer Location Stock `PCKp048`, Transfer Customer
 * Location Stock `PCKt019`) and by warehouse bin (Located Stock `PCKp078`). A customer location
 * is a `location` code whose attributes name a customer: one stock system, with some locations
 * at customers' own sites.
 */
export class CustomerLocationRepo extends Context.Service<
  CustomerLocationRepo,
  {
    readonly customerLocationStock: (
      input: CustomerLocationStockInput,
    ) => Effect.Effect<ReadonlyArray<CustomerLocationStockLine>>;
    readonly locatedStock: (
      input: LocatedStockInput,
    ) => Effect.Effect<ReadonlyArray<LocatedStockLine>>;
    readonly transfer: (
      input: TransferCustomerLocationStockInput,
    ) => Effect.Effect<
      ReadonlyArray<CustomerLocationStockLine>,
      NotFound | UnknownReference | ValidationFailed | InsufficientStock,
      CurrentUser
    >;
  }
>()("rl-one/stock/CustomerLocationRepo") {
  static readonly layer = Layer.effect(
    CustomerLocationRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const references = yield* References;
      const ledger = yield* StockLedger;

      /** A range on a text column: inclusive, case ignored, "to" taking codes it starts. */
      const rangeWhere = (column: string, from?: string, to?: string) => {
        const f = from?.trim().toUpperCase() ?? "";
        const t = to?.trim().toUpperCase() ?? "";
        const col = sql.literal(column);
        return [
          ...(f ? [sql`upper(${col}) COLLATE "C" >= ${f} COLLATE "C"`] : []),
          ...(t ? [sql`left(upper(${col}), ${t.length}) COLLATE "C" <= ${t} COLLATE "C"`] : []),
        ];
      };

      const customerLocationStock = Effect.fn("CustomerLocationRepo.customerLocationStock")(
        function* (input: CustomerLocationStockInput) {
          const { limit, offset } = pageOf(input);
          const where = [
            sql`pl.quantity > 0`,
            sql`p.kind = 'finished'`,
            ...(input.customerCode ? [sql`c.code = ${input.customerCode}`] : []),
            ...(input.areaFrom || input.areaTo
              ? [
                  sql`c.area_code IS NOT NULL`,
                  ...rangeWhere("c.area_code", input.areaFrom, input.areaTo),
                ]
              : []),
            ...rangeWhere("pl.location_code", input.locationFrom, input.locationTo),
            ...(input.customerLocationsOnly ? [sql`l.attributes ? 'customerCode'`] : []),
          ];
          return yield* sql`
            SELECT c.code AS "customerCode", c.name AS "customerName", c.area_code AS "areaCode",
                   p.id AS "partId", p.part_no AS "partNo",
                   coalesce(nullif(p.description, ''), v.description, '') AS description,
                   coalesce(v.customer_ref, '') AS "customerRef", p.unit_code AS "unitCode",
                   pl.location_code AS "locationCode",
                   coalesce(l.description, '') AS "locationDescription",
                   l.attributes ->> 'customerCode' AS "locationCustomerCode",
                   count(*)::int AS pallets, sum(pl.quantity)::float8 AS physical,
                   coalesce(sum(pl.quantity) FILTER (WHERE pl.works_order_no IS NOT NULL), 0)::float8
                     AS allocated,
                   coalesce(sum(pl.quantity) FILTER (WHERE pl.works_order_no IS NULL), 0)::float8
                     AS free
            FROM pallets pl
            JOIN parts p ON p.id = pl.part_id
            JOIN customers c ON c.code = p.customer_code
            LEFT JOIN spec_versions v ON v.id = p.spec_version_id
            LEFT JOIN reference_codes l ON l.kind = 'location' AND l.code = pl.location_code
            WHERE ${sql.and(where)}
            GROUP BY c.code, p.id, v.description, v.customer_ref, pl.location_code,
                     l.description, l.attributes
            ORDER BY c.code, p.part_no, pl.location_code
            LIMIT ${limit} OFFSET ${offset}
          `.pipe(Effect.flatMap(decodeCustomerLines), Effect.orDie);
        },
      );

      const locatedStock = Effect.fn("CustomerLocationRepo.locatedStock")(function* (
        input: LocatedStockInput,
      ) {
        const { limit, offset } = pageOf(input);
        // Pallets with no warehouse are in the default one.
        const warehouse = sql`coalesce(pl.warehouse_code, (
          SELECT code FROM reference_codes
          WHERE kind = 'warehouse' AND attributes @> '{"isDefault": true}' LIMIT 1))`;
        const where = [
          sql`pl.quantity > 0`,
          ...(input.stockClass === "finished"
            ? [sql`p.kind = 'finished'`]
            : input.stockClass === "material"
              ? [sql`p.kind <> 'finished'`]
              : []),
          ...(input.warehouseCode ? [sql`${warehouse} = ${input.warehouseCode}`] : []),
          ...(input.locationCode ? [sql`pl.location_code = ${input.locationCode}`] : []),
          ...(input.customerCode ? [sql`p.customer_code = ${input.customerCode}`] : []),
          ...(input.search
            ? [
                sql`(p.part_no ILIKE ${containsPattern(input.search)} OR p.description ILIKE ${containsPattern(input.search)}
                     OR v.description ILIKE ${containsPattern(input.search)})`,
              ]
            : []),
        ];
        return yield* sql`
          SELECT ${warehouse} AS "warehouseCode", pl.location_code AS "locationCode",
                 coalesce(l.description, '') AS "locationDescription",
                 l.attributes ->> 'customerCode' AS "locationCustomerCode",
                 p.id AS "partId", p.part_no AS "partNo", p.kind,
                 coalesce(nullif(p.description, ''), v.description, '') AS description,
                 p.customer_code AS "customerCode",
                 (SELECT cn.name FROM customers cn WHERE cn.code = p.customer_code) AS "customerName",
                 p.unit_code AS "unitCode",
                 count(*)::int AS pallets, sum(pl.quantity)::float8 AS physical,
                 coalesce(sum(pl.quantity) FILTER (WHERE pl.works_order_no IS NOT NULL), 0)::float8
                   AS allocated,
                 coalesce(sum(pl.quantity) FILTER (WHERE pl.works_order_no IS NULL), 0)::float8
                   AS free,
                 min(src.created_at) AS "oldestPalletAt"
          FROM pallets pl
          JOIN pallets src ON src.id = coalesce(pl.split_from, pl.id)
          JOIN parts p ON p.id = pl.part_id
          LEFT JOIN spec_versions v ON v.id = p.spec_version_id
          LEFT JOIN reference_codes l ON l.kind = 'location' AND l.code = pl.location_code
          WHERE ${sql.and(where)}
          GROUP BY 1, pl.location_code, l.description, l.attributes, p.id, v.description
          ORDER BY 1 NULLS FIRST, pl.location_code, p.part_no
          LIMIT ${limit} OFFSET ${offset}
        `.pipe(Effect.flatMap(decodeLocatedLines), Effect.orDie);
      });

      const transfer = Effect.fn("CustomerLocationRepo.transfer")(
        function* (input: TransferCustomerLocationStockInput) {
          const [customer] = yield* sql`
            SELECT code FROM customers WHERE code = ${input.customerCode}
          `.pipe(Effect.orDie);
          if (!customer) {
            return yield* new NotFound({ entity: "Customer", key: input.customerCode });
          }
          const codes = [
            ...new Set(input.lines.flatMap((l) => [l.fromLocationCode, l.toLocationCode])),
          ];
          for (const code of codes) yield* references.check("locationCode", "location", code);
          const locations = yield* sql`
            SELECT code, attributes ->> 'customerCode' AS "customerCode" FROM reference_codes
            WHERE kind = 'location' AND code IN ${sql.in(codes)}
          `.pipe(Effect.flatMap(decodeLocations), Effect.orDie);
          const ownerOf = new Map(locations.map((l) => [l.code, l.customerCode]));

          for (const [index, line] of input.lines.entries()) {
            const row = `Line ${index + 1}`;
            if (line.fromLocationCode === line.toLocationCode) {
              return yield* new ValidationFailed({
                message: `${row}: the stock is already at ${line.toLocationCode}`,
              });
            }
            const owner = ownerOf.get(line.toLocationCode) ?? null;
            if (owner !== null && owner !== input.customerCode) {
              return yield* new ValidationFailed({
                message: `${row}: ${line.toLocationCode} is a location of customer ${owner}, not ${input.customerCode}`,
              });
            }
            const [part] = yield* sql`
              SELECT id, part_no AS "partNo", kind, customer_code AS "customerCode"
              FROM parts WHERE id = ${line.partId}
            `.pipe(Effect.flatMap(decodePart), Effect.orDie);
            if (!part) return yield* new NotFound({ entity: "Part", key: String(line.partId) });
            if (part.kind !== "finished" || part.customerCode !== input.customerCode) {
              return yield* new ValidationFailed({
                message: `${row}: ${part.partNo} is not a finished part of customer ${input.customerCode}`,
              });
            }

            // Free pallets first, then pallets held for a job; oldest first, a split pallet as
            // old as the one it came off.
            const pallets = yield* sql`
              SELECT pl.id, pl.quantity::float8 AS quantity, pl.unit_cost::float8 AS "unitCost",
                     pl.works_order_no AS "worksOrderNo", pl.warehouse_code AS "warehouseCode",
                     pl.pallet_type_code AS "palletTypeCode", pl.reference,
                     src.id AS "firstSplit"
              FROM pallets pl JOIN pallets src ON src.id = coalesce(pl.split_from, pl.id)
              WHERE pl.part_id = ${part.id} AND pl.location_code = ${line.fromLocationCode}
                AND pl.quantity > 0
              ORDER BY (pl.works_order_no IS NOT NULL), src.created_at, pl.id
              FOR UPDATE OF pl
            `.pipe(Effect.flatMap(decodePallets), Effect.orDie);
            const available = pallets.reduce((sum, p) => sum + cents(p.quantity), 0);
            let remaining = cents(line.quantity);
            if (available < remaining) {
              return yield* new InsufficientStock({
                partNo: part.partNo,
                requested: line.quantity,
                available: available / 100,
              });
            }
            const out = `To ${line.toLocationCode}`;
            const into = `From ${line.fromLocationCode}`;
            for (const pallet of pallets) {
              if (remaining === 0) break;
              const whole = cents(pallet.quantity);
              if (remaining >= whole) {
                // The whole pallet moves and keeps its history.
                yield* ledger
                  .relocate(pallet.id, line.toLocationCode, { reference: out, toReference: into })
                  .pipe(Effect.orDie);
                remaining -= whole;
              } else {
                // Part of a pallet: split it onto a new pallet at the new location.
                const quantity = remaining / 100;
                yield* ledger
                  .take({ type: "transfer_out", palletId: pallet.id, quantity, reference: out })
                  .pipe(Effect.orDie);
                yield* ledger.receive({
                  type: "transfer_in",
                  partId: part.id,
                  quantity,
                  unitCost: pallet.unitCost,
                  locationCode: line.toLocationCode,
                  warehouseCode: pallet.warehouseCode,
                  palletTypeCode: pallet.palletTypeCode,
                  worksOrderNo: pallet.worksOrderNo,
                  reference: into,
                  palletReference: pallet.reference,
                  splitFrom: pallet.firstSplit,
                });
                remaining = 0;
              }
            }
          }
          return yield* customerLocationStock({
            customerCode: input.customerCode,
            limit: 500,
          }).pipe(
            Effect.map((lines) =>
              lines.filter((l) => input.lines.some((t) => t.partId === l.partId)),
            ),
          );
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      return CustomerLocationRepo.of({ customerLocationStock, locatedStock, transfer });
    }),
  );
}
