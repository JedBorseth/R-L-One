import {
  AlreadyExists,
  businessDate,
  type CountInkInput,
  type CurrentUser,
  DEFAULT_INK_UNIT,
  defaultPailSize,
  Ink,
  InkOrderJob,
  InkOrderLine,
  InkOrderProposal,
  InvalidState,
  type IsoDate,
  inkToOrderQty,
  JobInk,
  JobInks,
  type ListInksQuery,
  NotFound,
  PlateInk,
  PlateInks,
  type PurchaseOrder,
  type RaiseInkOrderInput,
  type SetPlateInksInput,
  UnknownReference,
  type UpsertInkInput,
  unitCount,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { PurchasingRepo } from "../purchasing/PurchasingRepo.ts";
import { actorId } from "../shared/Actor.ts";
import { References } from "../shared/References.ts";
import { holdNumbers } from "../shared/Sequences.ts";
import { StockLedger } from "../shared/StockLedger.ts";
import {
  INK_BELOW_MIN,
  INK_BOOKED,
  INK_FIGURES,
  INK_JOB_WHERE,
  INK_JOBS_FROM,
  INK_SHORT_FOR_JOBS,
  INK_WAITING_FOR_ORDER,
  INKS_FROM,
} from "./inkSql.ts";
import { checkUnitChange } from "./unitChange.ts";

/**
 * Ink stock (docs/ink.md): the ink parts, the plate colours linked to them, what each job
 * prints with, the inks to order and the ink PO. An ink is an `other` part with an `ink_parts`
 * row, so stock, goods in, stocktakes and the valuation treat it as any stocked part.
 */

const InkRow = Schema.Struct({
  partId: Schema.Int,
  partNo: Schema.String,
  colour: Schema.String,
  inkType: Schema.Literals(["stock", "customer"]),
  customerCode: Schema.NullOr(Schema.String),
  customerName: Schema.NullOr(Schema.String),
  supplierCode: Schema.NullOr(Schema.String),
  supplierName: Schema.NullOr(Schema.String),
  price: Schema.NullOr(Schema.Number),
  priceUnitCode: Schema.NullOr(Schema.String),
  supplierRef: Schema.String,
  unitCode: Schema.String,
  pailSize: Schema.Number,
  minStock: Schema.Number,
  reorderLevel: Schema.Number,
  jobQty: Schema.Number,
  orderQty: Schema.Number,
  physical: Schema.Number,
  free: Schema.Number,
  onOrder: Schema.Number,
  usedLast90: Schema.Number,
  jobs: Schema.Int,
  demand: Schema.Number,
  plates: Schema.Array(Schema.String),
  belowMin: Schema.Boolean,
  shortForJobs: Schema.Boolean,
  waitingForOrder: Schema.Boolean,
  active: Schema.Boolean,
  lastCountedAt: Schema.NullOr(Schema.Date),
  lastCountedByName: Schema.NullOr(Schema.String),
});
type InkRow = typeof InkRow.Type;
const decodeInks = Schema.decodeUnknownEffect(Schema.Array(InkRow));

const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));
const decodeCodes = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ code: Schema.String })),
);
const PlateRow = Schema.Struct({
  id: Schema.Int,
  kind: Schema.String,
  number: Schema.String,
  colours: Schema.Array(Schema.String),
});
const decodePlates = Schema.decodeUnknownEffect(Schema.Array(PlateRow));
const LinkRow = Schema.Struct({
  colour: Schema.String,
  partId: Schema.Int,
  partNo: Schema.String,
  inkColour: Schema.String,
  inkType: Schema.Literals(["stock", "customer"]),
  unitCode: Schema.String,
});
const decodeLinks = Schema.decodeUnknownEffect(Schema.Array(LinkRow));
const JobPlateRow = Schema.Struct({
  woNo: Schema.Int,
  printRef: Schema.NullOr(Schema.String),
  toolingId: Schema.NullOr(Schema.Int),
  plateNumber: Schema.NullOr(Schema.String),
  colours: Schema.NullOr(Schema.Array(Schema.String)),
});
const decodeJobPlates = Schema.decodeUnknownEffect(Schema.Array(JobPlateRow));
const JobInkRow = Schema.Struct({
  partId: Schema.Int,
  partNo: Schema.String,
  colour: Schema.String,
  plateColour: Schema.String,
  inkType: Schema.Literals(["stock", "customer"]),
  unitCode: Schema.String,
  free: Schema.Number,
  onOrder: Schema.Number,
  jobQty: Schema.Number,
  bookedQty: Schema.Number,
  shortForJobs: Schema.Boolean,
  waitingForOrder: Schema.Boolean,
  poNo: Schema.NullOr(Schema.Int),
  dueOn: Schema.NullOr(Schema.String),
});
const decodeJobInks = Schema.decodeUnknownEffect(Schema.Array(JobInkRow));
const OrderJobRow = Schema.Struct({
  partId: Schema.Int,
  woNo: Schema.Int,
  customerName: Schema.NullOr(Schema.String),
  partNo: Schema.String,
  dueOn: Schema.String,
  runOn: Schema.NullOr(Schema.String),
});
const decodeOrderJobs = Schema.decodeUnknownEffect(Schema.Array(OrderJobRow));
const PartRow = Schema.Struct({
  partId: Schema.Int,
  partNo: Schema.String,
  unitCode: Schema.String,
  colour: Schema.String,
});
const decodeParts = Schema.decodeUnknownEffect(Schema.Array(PartRow));
const CountPalletRow = Schema.Struct({
  id: Schema.Int,
  quantity: Schema.Number,
  unitCost: Schema.Number,
  held: Schema.Boolean,
  createdAt: Schema.Date,
});
const decodeCountPallets = Schema.decodeUnknownEffect(Schema.Array(CountPalletRow));
const decodeCosts = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ cost: Schema.Number })),
);

/** A pallet quantity: two places, as the ledger keeps it. */
const round2 = (n: number) => Math.round(n * 100) / 100;
/** "40", "12.5": an amount for a count's reason. */
const amountText = (n: number) => String(round2(n));

/** The SELECT list behind `Ink`, over `INKS_FROM` with customer `c`, supplier `s`, price `spp`. */
const INK_SELECT = `
  SELECT i.part_id AS "partId", ip.part_no AS "partNo", i.colour, i.ink_type AS "inkType",
         i.customer_code AS "customerCode", c.name AS "customerName",
         i.supplier_code AS "supplierCode", s.name AS "supplierName",
         spp.price::float8 AS price, spp.unit_code AS "priceUnitCode",
         coalesce(spp.supplier_ref, '') AS "supplierRef", ip.unit_code AS "unitCode",
         i.pail_size::float8 AS "pailSize",
         ip.min_stock::float8 AS "minStock", ip.reorder_level::float8 AS "reorderLevel",
         i.job_qty::float8 AS "jobQty", i.order_qty::float8 AS "orderQty",
         f.physical, f.free, f.on_order AS "onOrder",
         coalesce((SELECT sum(mi.quantity) FROM material_issues mi
                   WHERE mi.part_id = i.part_id AND mi.issued_at >= now() - interval '90 days'),
                  0)::float8 AS "usedLast90",
         f.jobs, f.demand,
         array(SELECT DISTINCT t.number FROM plate_inks pi JOIN tooling t ON t.id = pi.tooling_id
               WHERE pi.part_id = i.part_id AND pi.colour = ANY (t.colours)
                 AND t.condition <> 'retired' ORDER BY t.number) AS plates,
         ${INK_BELOW_MIN} AS "belowMin", ${INK_SHORT_FOR_JOBS} AS "shortForJobs",
         ${INK_WAITING_FOR_ORDER} AS "waitingForOrder", ip.active,
         lc.counted_at AS "lastCountedAt", lc.counted_by_name AS "lastCountedByName"
  FROM ${INKS_FROM}
  LEFT JOIN customers c ON c.code = i.customer_code
  LEFT JOIN suppliers s ON s.code = i.supplier_code
  LEFT JOIN supplier_part_prices spp
    ON spp.part_id = i.part_id AND spp.supplier_code = i.supplier_code
  LEFT JOIN LATERAL (
    SELECT ic.counted_at, said_by(cu.name, ic.via_ai) AS counted_by_name
    FROM ink_counts ic
    LEFT JOIN auth_user cu ON cu.id = ic.counted_by
    WHERE ic.part_id = i.part_id ORDER BY ic.counted_at DESC, ic.id DESC LIMIT 1
  ) lc ON true`;

const toInk = (row: InkRow, showCosts: boolean) =>
  new Ink({ ...row, price: showCosts ? row.price : null });

const sortInks = `ORDER BY (i.ink_type = 'customer'), lower(i.colour), ip.part_no`;

/** "INK " and the colour, in capitals, as a part number (at most 30 characters). */
export const inkPartNo = (colour: string) =>
  `INK ${colour
    .toUpperCase()
    .replace(/[^A-Z0-9 .-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()}`
    .slice(0, 30)
    .trim();

export class InkRepo extends Context.Service<
  InkRepo,
  {
    readonly list: (
      input: ListInksQuery & { readonly showCosts: boolean },
    ) => Effect.Effect<ReadonlyArray<Ink>>;
    readonly upsert: (
      input: UpsertInkInput & { readonly showCosts: boolean },
    ) => Effect.Effect<
      Ink,
      NotFound | AlreadyExists | UnknownReference | ValidationFailed,
      CurrentUser
    >;
    readonly plateInks: (
      toolingId: number,
    ) => Effect.Effect<PlateInks, NotFound | ValidationFailed>;
    readonly setPlateInks: (
      input: SetPlateInksInput,
    ) => Effect.Effect<PlateInks, NotFound | ValidationFailed>;
    readonly jobInks: (woNo: number, asOf?: IsoDate) => Effect.Effect<JobInks, NotFound>;
    readonly toOrder: (input: {
      readonly showCosts: boolean;
    }) => Effect.Effect<ReadonlyArray<InkOrderProposal>>;
    readonly raise: (
      input: RaiseInkOrderInput,
    ) => Effect.Effect<
      PurchaseOrder,
      NotFound | UnknownReference | InvalidState | ValidationFailed,
      CurrentUser
    >;
    readonly count: (
      input: CountInkInput & { readonly showCosts: boolean },
    ) => Effect.Effect<Ink, NotFound | InvalidState | ValidationFailed, CurrentUser>;
  }
>()("rl-one/stock/InkRepo") {
  static readonly layer = Layer.effect(
    InkRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const references = yield* References;
      const purchasing = yield* PurchasingRepo;
      const ledger = yield* StockLedger;

      const list = Effect.fn("InkRepo.list")(function* (
        input: ListInksQuery & { readonly showCosts: boolean },
      ) {
        const where = [
          ...(input.includeInactive ? [] : [sql`ip.active`]),
          ...(input.inkType ? [sql`i.ink_type = ${input.inkType}`] : []),
        ];
        const rows = yield* sql`
          ${sql.literal(INK_SELECT)} WHERE ${sql.and(where)} ${sql.literal(sortInks)}
        `.pipe(Effect.flatMap(decodeInks), Effect.orDie);
        return rows.map((r) => toInk(r, input.showCosts));
      });

      const inkById = (partId: number, showCosts: boolean) =>
        sql`${sql.literal(INK_SELECT)} WHERE i.part_id = ${partId}`.pipe(
          Effect.flatMap(decodeInks),
          Effect.orDie,
          Effect.flatMap(([row]) =>
            row
              ? Effect.succeed(toInk(row, showCosts))
              : Effect.fail(new NotFound({ entity: "Ink", key: String(partId) })),
          ),
        );

      const checkAccount = Effect.fn("InkRepo.checkAccount")(function* (
        field: "customerCode" | "supplierCode",
        code: string,
      ) {
        const rows = yield* (
          field === "customerCode"
            ? sql`SELECT code FROM customers WHERE code = ${code}`
            : sql`SELECT code FROM suppliers WHERE code = ${code}`
        ).pipe(Effect.flatMap(decodeCodes), Effect.orDie);
        if (rows.length === 0) return yield* new UnknownReference({ field, value: code });
      });

      const upsert = Effect.fn("InkRepo.upsert")(
        function* (input: UpsertInkInput & { readonly showCosts: boolean }) {
          const colour = input.colour.trim();
          const isStock = input.inkType === "stock";
          if (isStock && input.customerCode) {
            return yield* new ValidationFailed({
              message: "Stock ink is kept for any job: only customer ink names a customer",
            });
          }
          if (input.price !== undefined && !input.showCosts) {
            return yield* new ValidationFailed({
              message: "Only staff who can see costs can set an ink's price",
            });
          }
          if (input.customerCode) yield* checkAccount("customerCode", input.customerCode);
          if (input.supplierCode) yield* checkAccount("supplierCode", input.supplierCode);
          if (input.unitCode !== undefined) {
            yield* references.check("unitCode", "unit", input.unitCode);
          }

          let partId = input.partId;
          if (partId === undefined) {
            const partNo = (input.partNo?.trim() || inkPartNo(colour)).slice(0, 30);
            const [clash] = yield* sql`
              SELECT id FROM parts WHERE upper(part_no) = upper(${partNo})
            `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
            if (clash) return yield* new AlreadyExists({ entity: "Part", key: partNo });
            const unitCode = input.unitCode ?? DEFAULT_INK_UNIT;
            const [made] = yield* sql`
              INSERT INTO parts ${sql.insert({
                part_no: partNo,
                kind: "other",
                description: colour,
                unit_code: unitCode,
                min_stock: isStock ? (input.minStock ?? 0) : 0,
                reorder_level: input.reorderLevel ?? 0,
                active: input.active ?? true,
              })}
              RETURNING id
            `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
            partId = made!.id;
            yield* sql`
              INSERT INTO ink_parts ${sql.insert({
                part_id: partId,
                ink_type: input.inkType,
                colour,
                customer_code: isStock ? null : (input.customerCode ?? null),
                supplier_code: input.supplierCode ?? null,
                job_qty: input.jobQty ?? 0,
                order_qty: input.orderQty ?? 0,
                pail_size: input.pailSize ?? defaultPailSize(unitCode),
              })}
            `.pipe(Effect.orDie);
          } else {
            const [existing] = yield* sql`
              SELECT p.id FROM parts p JOIN ink_parts i ON i.part_id = p.id
              WHERE p.id = ${partId} FOR UPDATE OF p
            `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
            if (!existing) return yield* new NotFound({ entity: "Ink", key: String(partId) });
            if (input.partNo !== undefined) {
              return yield* new ValidationFailed({
                message: "An ink's part number is set when it is added",
              });
            }
            if (input.unitCode !== undefined) yield* checkUnitChange(sql, partId, input.unitCode);
            const partChanges = {
              description: colour,
              ...(input.unitCode === undefined ? {} : { unit_code: input.unitCode }),
              ...(isStock
                ? input.minStock === undefined
                  ? {}
                  : { min_stock: input.minStock }
                : { min_stock: 0 }),
              ...(input.reorderLevel === undefined ? {} : { reorder_level: input.reorderLevel }),
              ...(input.active === undefined ? {} : { active: input.active }),
            };
            yield* sql`UPDATE parts SET ${sql.update(partChanges)} WHERE id = ${partId}`.pipe(
              Effect.orDie,
            );
            const inkChanges = {
              ink_type: input.inkType,
              colour,
              ...(isStock
                ? { customer_code: null }
                : input.customerCode === undefined
                  ? {}
                  : { customer_code: input.customerCode }),
              ...(input.supplierCode === undefined ? {} : { supplier_code: input.supplierCode }),
              ...(input.jobQty === undefined ? {} : { job_qty: input.jobQty }),
              ...(input.orderQty === undefined ? {} : { order_qty: input.orderQty }),
              ...(input.pailSize === undefined ? {} : { pail_size: input.pailSize }),
            };
            yield* sql`
              UPDATE ink_parts SET ${sql.update(inkChanges)}, updated_at = now()
              WHERE part_id = ${partId}
            `.pipe(Effect.orDie);
          }

          // The price on file, per the ink's own unit, for its supplier.
          if (input.price !== undefined || input.supplierRef !== undefined) {
            const [ink] = yield* sql`
              SELECT i.supplier_code AS code FROM ink_parts i
              WHERE i.part_id = ${partId} AND i.supplier_code IS NOT NULL
            `.pipe(Effect.flatMap(decodeCodes), Effect.orDie);
            if (!ink) {
              if (input.price !== null && input.price !== undefined) {
                return yield* new ValidationFailed({
                  message: "Name the supplier before giving the ink's price",
                });
              }
            } else if (input.price === null) {
              yield* sql`
                DELETE FROM supplier_part_prices
                WHERE supplier_code = ${ink.code} AND part_id = ${partId}
              `.pipe(Effect.orDie);
            } else {
              const [unit] = yield* sql`
                SELECT unit_code AS code FROM parts WHERE id = ${partId}
              `.pipe(Effect.flatMap(decodeCodes), Effect.orDie);
              const actor = yield* actorId;
              if (input.price !== undefined) {
                yield* sql`
                  INSERT INTO supplier_part_prices ${sql.insert({
                    supplier_code: ink.code,
                    part_id: partId,
                    price: input.price,
                    unit_code: unit!.code,
                    supplier_ref: input.supplierRef?.trim() ?? "",
                    updated_by: actor,
                  })}
                  ON CONFLICT (supplier_code, part_id) DO UPDATE
                  SET price = EXCLUDED.price, unit_code = EXCLUDED.unit_code,
                      supplier_ref = ${
                        input.supplierRef === undefined
                          ? sql`supplier_part_prices.supplier_ref`
                          : sql`EXCLUDED.supplier_ref`
                      },
                      updated_by = EXCLUDED.updated_by, updated_at = now()
                `.pipe(Effect.orDie);
              } else {
                yield* sql`
                  UPDATE supplier_part_prices
                  SET supplier_ref = ${input.supplierRef?.trim() ?? ""}, updated_by = ${actor},
                      updated_at = now()
                  WHERE supplier_code = ${ink.code} AND part_id = ${partId}
                `.pipe(Effect.orDie);
              }
            }
          }
          // A changed unit applies to the price on file too: it is always per the ink's unit.
          if (input.unitCode !== undefined) {
            yield* sql`
              UPDATE supplier_part_prices SET unit_code = ${input.unitCode}
              WHERE part_id = ${partId}
            `.pipe(Effect.orDie);
          }
          return yield* inkById(partId, input.showCosts);
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const plate = Effect.fn("InkRepo.plate")(function* (toolingId: number) {
        const [row] = yield* sql`
          SELECT id, kind, number, colours FROM tooling WHERE id = ${toolingId}
        `.pipe(Effect.flatMap(decodePlates), Effect.orDie);
        if (!row) return yield* new NotFound({ entity: "Tooling", key: String(toolingId) });
        if (row.kind !== "plate") {
          return yield* new ValidationFailed({ message: "Only print plates have ink colours" });
        }
        return row;
      });

      const plateInks = Effect.fn("InkRepo.plateInks")(function* (toolingId: number) {
        const row = yield* plate(toolingId);
        const links = yield* sql`
          SELECT pi.colour, i.part_id AS "partId", ip.part_no AS "partNo",
                 i.colour AS "inkColour", i.ink_type AS "inkType", ip.unit_code AS "unitCode"
          FROM plate_inks pi
          JOIN ink_parts i ON i.part_id = pi.part_id
          JOIN parts ip ON ip.id = i.part_id
          WHERE pi.tooling_id = ${toolingId}
        `.pipe(Effect.flatMap(decodeLinks), Effect.orDie);
        const byColour = new Map(links.map((l) => [l.colour, l]));
        return new PlateInks({
          toolingId: row.id,
          number: row.number,
          colours: row.colours.map((colour) => {
            const link = byColour.get(colour);
            return new PlateInk({
              colour,
              partId: link?.partId ?? null,
              partNo: link?.partNo ?? null,
              inkColour: link?.inkColour ?? null,
              inkType: link?.inkType ?? null,
              unitCode: link?.unitCode ?? null,
            });
          }),
        });
      });

      const setPlateInks = Effect.fn("InkRepo.setPlateInks")(
        function* (input: SetPlateInksInput) {
          const row = yield* plate(input.toolingId);
          const seen = new Set<string>();
          for (const link of input.links) {
            if (!row.colours.includes(link.colour)) {
              return yield* new ValidationFailed({
                message: `Plate ${row.number} has no colour ${link.colour}`,
              });
            }
            if (seen.has(link.colour)) {
              return yield* new ValidationFailed({
                message: `${link.colour} is given twice`,
              });
            }
            seen.add(link.colour);
          }
          const partIds = [
            ...new Set(input.links.flatMap((l) => (l.partId === null ? [] : [l.partId]))),
          ];
          if (partIds.length > 0) {
            const inks = yield* sql`
              SELECT part_id AS id FROM ink_parts WHERE part_id IN ${sql.in(partIds)}
            `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
            const missing = partIds.find((id) => !inks.some((i) => i.id === id));
            if (missing !== undefined) {
              return yield* new NotFound({ entity: "Ink", key: String(missing) });
            }
          }
          // Links for colours no longer on the plate go.
          yield* sql`
            DELETE FROM plate_inks
            WHERE tooling_id = ${row.id} AND NOT (colour = ANY (${row.colours}::text[]))
          `.pipe(Effect.orDie);
          for (const link of input.links) {
            if (link.partId === null) {
              yield* sql`
                DELETE FROM plate_inks WHERE tooling_id = ${row.id} AND colour = ${link.colour}
              `.pipe(Effect.orDie);
            } else {
              yield* sql`
                INSERT INTO plate_inks (tooling_id, colour, part_id)
                VALUES (${row.id}, ${link.colour}, ${link.partId})
                ON CONFLICT (tooling_id, colour) DO UPDATE SET part_id = EXCLUDED.part_id
              `.pipe(Effect.orDie);
            }
          }
          return yield* plateInks(row.id);
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const jobInks = Effect.fn("InkRepo.jobInks")(function* (woNo: number, asOf?: IsoDate) {
        const today = asOf ?? businessDate();
        const [job] = yield* sql`
          SELECT w.wo_no AS "woNo", nullif(btrim(v.print_ref), '') AS "printRef",
                 t.id AS "toolingId", t.number AS "plateNumber", t.colours
          FROM works_orders w
          JOIN parts p ON p.id = w.part_id
          LEFT JOIN LATERAL job_design(p.spec_version_id, w.kept_design) v ON true
          LEFT JOIN tooling t ON t.kind = 'plate' AND t.condition <> 'retired'
            AND v.print_ref <> '' AND upper(t.number) = upper(btrim(v.print_ref))
          WHERE w.wo_no = ${woNo}
        `.pipe(Effect.flatMap(decodeJobPlates), Effect.orDie);
        if (!job) return yield* new NotFound({ entity: "WorksOrder", key: String(woNo) });
        if (job.toolingId === null) {
          return new JobInks({
            woNo,
            plateNumber: job.printRef,
            plateFound: false,
            unlinkedColours: [],
            inks: [],
          });
        }
        const rows = yield* sql`
          SELECT i.part_id AS "partId", ip.part_no AS "partNo", i.colour,
                 min(pi.colour) AS "plateColour", i.ink_type AS "inkType",
                 ip.unit_code AS "unitCode", f.free, f.on_order AS "onOrder",
                 i.job_qty::float8 AS "jobQty", ${sql.literal(INK_BOOKED("w"))} AS "bookedQty",
                 ${sql.literal(INK_SHORT_FOR_JOBS)} AS "shortForJobs",
                 ${sql.literal(INK_WAITING_FOR_ORDER)} AS "waitingForOrder",
                 f.next_po_no AS "poNo", f.next_due_on::text AS "dueOn"
          FROM plate_inks pi
          JOIN ink_parts i ON i.part_id = pi.part_id
          JOIN parts ip ON ip.id = i.part_id
          ${sql.literal(INK_FIGURES)}
          CROSS JOIN (SELECT ${woNo}::int AS wo_no) w
          WHERE pi.tooling_id = ${job.toolingId} AND pi.colour = ANY (${job.colours ?? []}::text[])
          GROUP BY i.part_id, ip.part_no, i.colour, i.ink_type, ip.unit_code, f.free, f.on_order,
                   i.job_qty, f.jobs, f.next_po_no, f.next_due_on, w.wo_no
          ORDER BY min(array_position(${job.colours ?? []}::text[], pi.colour))
        `.pipe(Effect.flatMap(decodeJobInks), Effect.orDie);
        const linked = new Set(rows.map((r) => r.plateColour));
        const allLinked = yield* sql`
          SELECT colour AS code FROM plate_inks WHERE tooling_id = ${job.toolingId}
        `.pipe(Effect.flatMap(decodeCodes), Effect.orDie);
        for (const l of allLinked) linked.add(l.code);
        return new JobInks({
          woNo,
          plateNumber: job.plateNumber,
          plateFound: true,
          unlinkedColours: (job.colours ?? []).filter((c) => !linked.has(c)),
          inks: rows.map((r) => {
            const state =
              r.bookedQty > 0
                ? "booked"
                : r.shortForJobs
                  ? "to_order"
                  : r.waitingForOrder
                    ? r.dueOn !== null && r.dueOn < today
                      ? "late"
                      : "on_order"
                    : "in";
            const onOrder = state === "on_order" || state === "late";
            return new JobInk({
              partId: r.partId,
              partNo: r.partNo,
              colour: r.colour,
              plateColour: r.plateColour,
              inkType: r.inkType,
              unitCode: r.unitCode,
              free: r.free,
              onOrder: r.onOrder,
              jobQty: r.jobQty,
              bookedQty: r.bookedQty,
              state,
              poNo: onOrder ? r.poNo : null,
              dueOn: onOrder ? (r.dueOn as IsoDate | null) : null,
            });
          }),
        });
      });

      const toOrder = Effect.fn("InkRepo.toOrder")(function* (input: {
        readonly showCosts: boolean;
      }) {
        const rows = yield* sql`
          ${sql.literal(INK_SELECT)}
          WHERE ip.active AND (${sql.literal(INK_BELOW_MIN)} OR ${sql.literal(INK_SHORT_FOR_JOBS)})
          ${sql.literal(sortInks)}
        `.pipe(Effect.flatMap(decodeInks), Effect.orDie);
        if (rows.length === 0) return [];
        const jobs = yield* sql`
          SELECT i.part_id AS "partId", jw.wo_no AS "woNo", jc.name AS "customerName",
                 jp.part_no AS "partNo", jw.due_on::text AS "dueOn", jr.run_on::text AS "runOn"
          FROM ink_parts i CROSS JOIN ${sql.literal(INK_JOBS_FROM)}
          LEFT JOIN customers jc ON jc.code = jp.customer_code
          CROSS JOIN LATERAL (
            SELECT min(jo.planned_on) AS run_on FROM job_operations jo
            WHERE jo.wo_no = jw.wo_no AND jo.completed_at IS NULL
          ) jr
          WHERE i.part_id IN ${sql.in(rows.map((r) => r.partId))}
            AND ${sql.literal(INK_JOB_WHERE)}
          ORDER BY coalesce(jr.run_on, jw.due_on), jw.wo_no
        `.pipe(Effect.flatMap(decodeOrderJobs), Effect.orDie);
        const groups = new Map<
          string,
          { code: string | null; name: string | null; lines: InkOrderLine[] }
        >();
        for (const r of rows) {
          const key = r.supplierCode ?? "";
          const group = groups.get(key) ?? {
            code: r.supplierCode,
            name: r.supplierName,
            lines: [],
          };
          groups.set(key, group);
          group.lines.push(
            new InkOrderLine({
              partId: r.partId,
              partNo: r.partNo,
              colour: r.colour,
              inkType: r.inkType,
              customerName: r.customerName,
              unitCode: r.unitCode,
              pailSize: r.pailSize,
              physical: r.physical,
              free: r.free,
              onOrder: r.onOrder,
              minStock: r.minStock,
              demand: r.demand,
              belowMin: r.belowMin,
              shortForJobs: r.shortForJobs,
              lastCountedAt: r.lastCountedAt,
              lastCountedByName: r.lastCountedByName,
              jobs: jobs
                .filter((j) => j.partId === r.partId)
                .map(
                  (j) =>
                    new InkOrderJob({
                      woNo: j.woNo,
                      customerName: j.customerName,
                      partNo: j.partNo,
                      dueOn: j.dueOn as IsoDate,
                      runOn: j.runOn as IsoDate | null,
                    }),
                ),
              quantity: inkToOrderQty(r),
              price: input.showCosts ? r.price : null,
            }),
          );
        }
        // Suppliers by name; inks with no supplier on file last.
        return [...groups.values()]
          .sort((a, b) =>
            a.code === null ? 1 : b.code === null ? -1 : (a.name ?? "").localeCompare(b.name ?? ""),
          )
          .map(
            (g) =>
              new InkOrderProposal({ supplierCode: g.code, supplierName: g.name, lines: g.lines }),
          );
      });

      const raise = Effect.fn("InkRepo.raise")(
        function* (input: RaiseInkOrderInput) {
          yield* holdNumbers(sql, "purchase");
          const ids = input.lines.map((l) => l.partId);
          if (new Set(ids).size !== ids.length) {
            return yield* new ValidationFailed({ message: "Each ink goes on one line" });
          }
          const parts = yield* sql`
            SELECT ip.id AS "partId", ip.part_no AS "partNo", ip.unit_code AS "unitCode",
                   i.colour
            FROM ink_parts i JOIN parts ip ON ip.id = i.part_id
            WHERE ip.id IN ${sql.in(ids)}
          `.pipe(Effect.flatMap(decodeParts), Effect.orDie);
          const lines = [];
          for (const line of input.lines) {
            const part = parts.find((p) => p.partId === line.partId);
            if (!part) return yield* new NotFound({ entity: "Ink", key: String(line.partId) });
            lines.push({
              partId: part.partId,
              quantity: line.quantity,
              // The ink's own unit, so the price on file (kept per that unit) applies.
              unitCode: part.unitCode,
              ...(line.price === undefined ? {} : { price: line.price }),
              ...(input.dueOn === undefined ? {} : { dueOn: input.dueOn }),
            });
          }
          const notes = [
            `Ink order: ${lines.length} ${lines.length === 1 ? "ink" : "inks"}, to stock.`,
            ...(input.notes?.trim() ? [input.notes.trim()] : []),
          ].join("\n");
          const po = yield* purchasing
            .createPurchaseOrder({
              type: "sundry",
              supplierCode: input.supplierCode,
              notes,
              lines,
            })
            .pipe(Effect.catchTag("NotLatestSpecVersion", Effect.die));
          // An ink with no supplier on file is bought from this one from now on.
          yield* sql`
            UPDATE ink_parts SET supplier_code = ${input.supplierCode}, updated_at = now()
            WHERE part_id IN ${sql.in(ids)} AND supplier_code IS NULL
          `.pipe(Effect.orDie);
          return po;
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      /**
       * A count of an ink on the shelf: on hand becomes what was counted. Less than on hand
       * comes off free pallets oldest first, then pallets held for a job; more goes on the
       * newest free pallet (at its cost), or a new one at the last cost paid. Each change is an
       * adjustment in the stock ledger whose reason gives the old and new amounts; the count is
       * kept in `ink_counts`, even when it finds what was on hand. Material already booked to
       * jobs, and so their cost, is left alone.
       */
      const count = Effect.fn("InkRepo.count")(
        function* (input: CountInkInput & { readonly showCosts: boolean }) {
          const [part] = yield* sql`
            SELECT ip.id AS "partId", ip.part_no AS "partNo", ip.unit_code AS "unitCode",
                   i.colour
            FROM ink_parts i JOIN parts ip ON ip.id = i.part_id
            WHERE i.part_id = ${input.partId}
            FOR UPDATE OF ip
          `.pipe(Effect.flatMap(decodeParts), Effect.orDie);
          if (!part) return yield* new NotFound({ entity: "Ink", key: String(input.partId) });
          const counted = round2(input.quantity);
          // Locked in id order, the order every other stock change locks them in.
          const pallets = yield* sql`
            SELECT id, quantity::float8 AS quantity, unit_cost::float8 AS "unitCost",
                   works_order_no IS NOT NULL AS held, created_at AS "createdAt"
            FROM pallets WHERE part_id = ${part.partId} AND quantity > 0
            ORDER BY id FOR UPDATE
          `.pipe(Effect.flatMap(decodeCountPallets), Effect.orDie);
          const onHand = round2(pallets.reduce((sum, p) => sum + p.quantity, 0));
          if (Math.abs(onHand - round2(input.was)) >= 0.005) {
            return yield* new InvalidState({
              entity: "Ink",
              key: part.partNo,
              message: `${part.colour} now has ${amountText(onHand)} ${unitCount(part.unitCode, onHand)} on hand, not ${amountText(input.was)}: stock moved since the count was typed. Check it and save the count again`,
            });
          }
          const note = input.note?.trim() ?? "";
          const reasonText = [
            `Ink count: was ${amountText(onHand)} ${unitCount(part.unitCode, onHand)}, counted ${amountText(counted)} ${unitCount(part.unitCode, counted)}`,
            ...(note ? [note] : []),
          ].join(". ");
          const movement = { reference: "Ink count", reasonText, type: "adjustment" as const };
          const delta = round2(counted - onHand);
          const byAge = [...pallets].sort(
            (a, b) =>
              Number(a.held) - Number(b.held) ||
              a.createdAt.getTime() - b.createdAt.getTime() ||
              a.id - b.id,
          );
          if (delta < 0) {
            let left = -delta;
            for (const pallet of byAge) {
              if (left <= 0) break;
              const take = round2(Math.min(left, pallet.quantity));
              yield* ledger
                .take({ ...movement, palletId: pallet.id, quantity: take })
                .pipe(Effect.orDie);
              left = round2(left - take);
            }
          } else if (delta > 0) {
            const newest = byAge.filter((p) => !p.held).at(-1);
            if (newest) {
              yield* ledger
                .addToPallet({ ...movement, palletId: newest.id, quantity: delta })
                .pipe(Effect.orDie);
            } else {
              // The last cost paid for it, else the price on file, else nothing known.
              const [last] = yield* sql`
                SELECT cost FROM (
                  SELECT unit_cost::float8 AS cost, 1 AS rank, id FROM pallets
                  WHERE part_id = ${part.partId}
                  UNION ALL
                  SELECT spp.price::float8, 2, 0 FROM ink_parts i
                  JOIN supplier_part_prices spp
                    ON spp.part_id = i.part_id AND spp.supplier_code = i.supplier_code
                  WHERE i.part_id = ${part.partId}
                ) c ORDER BY rank, id DESC LIMIT 1
              `.pipe(Effect.flatMap(decodeCosts), Effect.orDie);
              yield* ledger.receive({
                ...movement,
                partId: part.partId,
                quantity: delta,
                unitCost: last?.cost ?? 0,
              });
            }
          }
          const countedBy = yield* actorId;
          yield* sql`
            INSERT INTO ink_counts ${sql.insert({
              part_id: part.partId,
              old_qty: onHand,
              new_qty: counted,
              note,
              counted_by: countedBy,
            })}
          `.pipe(Effect.orDie);
          return yield* inkById(part.partId, input.showCosts);
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      return InkRepo.of({
        list,
        upsert,
        plateInks,
        setPlateInks,
        jobInks,
        toOrder,
        raise,
        count,
      });
    }),
  );
}
