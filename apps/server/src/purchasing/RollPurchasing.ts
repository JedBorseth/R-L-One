import {
  AlreadyExists,
  type CurrentUser,
  convertPrice,
  HOME_PRICE_CURRENCY,
  InvalidState,
  type IsoDate,
  LB_PER_TON,
  type NotFound,
  type PurchaseOrder,
  type QuoteTypeId,
  RollNeed,
  RollNeeds,
  RollNeedsBreak,
  roundPrice,
  type UnknownReference,
  ValidationFailed,
} from "@rl-one/domain";
import type { CalcColumn, RollOrder } from "@rl-one/domain/quoting";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { QuoteEngines } from "../quoting/QuoteEngines.ts";
import { QuoteRepo } from "../quoting/QuoteRepo.ts";
import { holdNumbers } from "../shared/Sequences.ts";
import { type RollGradeRow, rollGradeNamed } from "../stock/rollGrades.ts";
import { StockRepo } from "../stock/StockRepo.ts";
import { supplierCurrency } from "./buyingRate.ts";
import { PurchasingRepo } from "./PurchasingRepo.ts";

export interface RollSourceInput {
  readonly quoteNo?: number;
  readonly specNo?: string;
  readonly breakSeq?: number;
}

export interface RaiseRollPurchaseOrderInput extends RollSourceInput {
  readonly supplierCode: string;
  readonly pricePerTon?: number;
  readonly dueOn?: IsoDate;
  readonly notes?: string;
}

const QuoteNoRow = Schema.Struct({ quoteNo: Schema.Int });
const QuantityRow = Schema.Struct({ quantity: Schema.Number });
const RollPartRow = Schema.Struct({
  id: Schema.Int,
  partNo: Schema.String,
  lbPerMsf: Schema.Number,
  freeLbs: Schema.Number,
  onOrderLbs: Schema.Number,
});
const decodeQuoteNos = Schema.decodeUnknownEffect(Schema.Array(QuoteNoRow));
const decodeGrades = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ grade: Schema.String })),
);
const decodeQuantities = Schema.decodeUnknownEffect(Schema.Array(QuantityRow));
const decodeRollParts = Schema.decodeUnknownEffect(Schema.Array(RollPartRow));

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const r3 = (v: number) => Math.round(v * 1000) / 1000;
const widthText = (inches: number) => String(r3(inches));
const intText = (v: number) => Math.round(v).toLocaleString("en-CA");

/** The engine's roll lines grouped by grade and roll width, as one need each. */
const groupRolls = (rolls: ReadonlyArray<RollOrder>) => {
  const groups = new Map<
    string,
    {
      grade: string;
      rollWidthIn: number;
      pieces: Array<string>;
      sheets: number;
      linFt: number;
      msf: number;
      lbPerMsf: number;
      perTon: number;
    }
  >();
  for (const r of rolls) {
    const key = `${r.grade.trim().toLowerCase()}|${r3(r.rollW)}`;
    const g = groups.get(key);
    if (g) {
      g.pieces.push(r.label);
      g.sheets += r.sheets;
      g.linFt += r.linFt;
      g.msf += r.msf;
    } else {
      groups.set(key, {
        grade: r.grade.trim(),
        rollWidthIn: r3(r.rollW),
        pieces: [r.label],
        sheets: r.sheets,
        linFt: r.linFt,
        msf: r.msf,
        lbPerMsf: r.lbPerMsf,
        perTon: r.perTon,
      });
    }
  }
  return [...groups.values()];
};

/**
 * Chipboard roll purchasing (rl-erp CONTRACT-10 round 22, "Create roll PO"): the rolls a
 * won chipboard partition or sheeter quote needs, and a board PO for them in one action. Rolls are
 * bought by the ton and go to general stock; each roll part's width and basis weight turn
 * the MSF the job needs into pounds to order.
 */
export class RollPurchasing extends Context.Service<
  RollPurchasing,
  {
    readonly needs: (
      input: RollSourceInput,
    ) => Effect.Effect<RollNeeds, NotFound | InvalidState | ValidationFailed, CurrentUser>;
    readonly raise: (
      input: RaiseRollPurchaseOrderInput,
    ) => Effect.Effect<
      PurchaseOrder,
      NotFound | UnknownReference | InvalidState | ValidationFailed,
      CurrentUser
    >;
  }
>()("rl-one/purchasing/RollPurchasing") {
  static readonly layer = Layer.effect(
    RollPurchasing,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const quotes = yield* QuoteRepo;
      const engines = yield* QuoteEngines;
      const stock = yield* StockRepo;
      const purchasing = yield* PurchasingRepo;

      const quoteNoOf = Effect.fn("RollPurchasing.quoteNoOf")(function* (input: RollSourceInput) {
        if ((input.quoteNo === undefined) === (input.specNo === undefined)) {
          return yield* new ValidationFailed({ message: "Give either a quote or an item" });
        }
        if (input.quoteNo !== undefined) return input.quoteNo;
        const [row] = yield* sql`
          SELECT q.quote_no AS "quoteNo" FROM quotes q JOIN specs s ON s.id = q.spec_id
          WHERE s.item_no = ${input.specNo!}
          ORDER BY q.quote_no DESC LIMIT 1
        `.pipe(Effect.flatMap(decodeQuoteNos), Effect.orDie);
        if (!row) {
          return yield* new InvalidState({
            entity: "Spec",
            key: input.specNo!,
            message: "The item was not made from a quote: order its rolls from purchasing",
          });
        }
        return row.quoteNo;
      });

      /** The roll part of a grade and width: an active one first. */
      const rollPart = (grade: string, widthIn: number) =>
        sql`
          SELECT p.id, p.part_no AS "partNo", p.lb_per_msf::float8 AS "lbPerMsf",
                 (SELECT coalesce(sum(pl.quantity), 0) FROM pallets pl
                   WHERE pl.part_id = p.id AND pl.quantity > 0
                     AND pl.works_order_no IS NULL)::float8 AS "freeLbs",
                 (SELECT coalesce(sum(greatest(ol.quantity - ol.received_qty, 0)), 0)
                   FROM purchase_order_lines ol
                   WHERE ol.part_id = p.id AND ol.status IN ('open', 'part_received'))::float8
                   AS "onOrderLbs"
          FROM parts p
          WHERE p.kind = 'roll' AND p.roll_width_in = ${widthIn}
            AND lower(p.roll_grade) = lower(${grade})
          ORDER BY p.active DESC, p.id
          LIMIT 1
        `.pipe(
          Effect.flatMap(decodeRollParts),
          Effect.orDie,
          Effect.map((rows) => rows[0]),
        );

      /**
       * The roll grade to buy: the one the item was given when the quote was converted (or
       * since), else the one the quote's roll stock matches, so its rolls are the roll parts
       * its jobs count against. Null when neither is a roll grade.
       */
      const gradeToBuy = Effect.fn("RollPurchasing.gradeToBuy")(function* (
        specNo: string | null,
        quoted: string,
      ) {
        const [item] =
          specNo === null
            ? []
            : yield* sql`
                SELECT g.code AS grade
                FROM specs s
                JOIN spec_versions v ON v.spec_id = s.id
                JOIN supplier_materials sm ON sm.id = v.supplier_material_id
                JOIN materials m ON m.id = sm.material_id
                JOIN roll_grades g ON g.active AND lower(g.code) = lower(m.grade)
                WHERE s.item_no = ${specNo}
                ORDER BY v.version_no DESC LIMIT 1
              `.pipe(Effect.flatMap(decodeGrades), Effect.orDie);
        return yield* rollGradeNamed(sql, item?.grade ?? quoted);
      });

      const needs = Effect.fn("RollPurchasing.needs")(function* (input: RollSourceInput) {
        const quoteNo = yield* quoteNoOf(input);
        const quote = yield* quotes.get(quoteNo);
        const key = quote.reference;
        if (quote.status !== "won") {
          return yield* new InvalidState({
            entity: "Quote",
            key,
            message: "Mark the quote won before ordering its rolls",
          });
        }
        const columns: ReadonlyArray<CalcColumn> =
          isRecord(quote.results) && Array.isArray(quote.results.columns)
            ? (quote.results.columns as ReadonlyArray<CalcColumn>)
            : [];
        const breaks = quote.breaks.filter((b) => columns[b.seq - 1] !== undefined);
        if (breaks.length === 0) {
          return yield* new InvalidState({
            entity: "Quote",
            key,
            message: "The quote has no priced breaks",
          });
        }

        let chosen = breaks[0]!;
        if (input.breakSeq !== undefined) {
          const b = breaks.find((x) => x.seq === input.breakSeq);
          if (!b) {
            return yield* new ValidationFailed({
              message: `The quote has no break ${input.breakSeq}`,
            });
          }
          chosen = b;
        } else if (quote.salesOrderNo !== null) {
          // The break nearest what was ordered.
          const [line] = yield* sql`
            SELECT quantity::float8 AS quantity FROM sales_order_lines
            WHERE order_no = ${quote.salesOrderNo} ORDER BY line_no LIMIT 1
          `.pipe(Effect.flatMap(decodeQuantities), Effect.orDie);
          if (line) {
            chosen = breaks.reduce((best, b) =>
              Math.abs(b.quantity - line.quantity) < Math.abs(best.quantity - line.quantity)
                ? b
                : best,
            );
          }
        }

        const ctx = yield* quotes.context(quote);
        const quoteType = quote.quoteType as QuoteTypeId;
        const run = engines.run(quoteType, quote.inputs, ctx);
        const draft = engines.toSpec(quoteType, run.inputs, columns[chosen.seq - 1]!, ctx);
        const groups = groupRolls(draft?.rolls ?? []);
        if (groups.length === 0) {
          return yield* new InvalidState({
            entity: "Quote",
            key,
            message:
              "The quote needs no rolls: only a chipboard partition, a sheeter quote or a pad on roll stock is cut from them",
          });
        }

        const rolls: Array<RollNeed> = [];
        for (const g of groups) {
          const setUp: RollGradeRow | null = yield* gradeToBuy(quote.specNo, g.grade);
          const grade = setUp?.code ?? g.grade;
          const part = yield* rollPart(grade, g.rollWidthIn);
          const lbPerMsf = part?.lbPerMsf ?? setUp?.lbPerMsf ?? g.lbPerMsf;
          const lbs = Math.ceil(g.msf * lbPerMsf);
          rolls.push(
            new RollNeed({
              grade,
              rollWidthIn: g.rollWidthIn,
              pieces: g.pieces,
              sheets: g.sheets,
              linFt: g.linFt,
              msf: r3(g.msf),
              lbPerMsf,
              lbs,
              tons: r3(lbs / LB_PER_TON),
              quotedPerTon: g.perTon,
              partId: part?.id ?? null,
              partNo: part?.partNo ?? null,
              freeLbs: part?.freeLbs ?? 0,
              onOrderLbs: part?.onOrderLbs ?? 0,
            }),
          );
        }
        return new RollNeeds({
          quoteNo: quote.quoteNo,
          quoteReference: quote.reference,
          specNo: quote.specNo,
          salesOrderNo: quote.salesOrderNo,
          breakSeq: chosen.seq,
          quantity: chosen.quantity,
          breaks: breaks.map((b) => new RollNeedsBreak({ seq: b.seq, quantity: b.quantity })),
          rolls,
        });
      });

      const raise = Effect.fn("RollPurchasing.raise")(
        function* (input: RaiseRollPurchaseOrderInput) {
          yield* holdNumbers(sql, "purchase");
          const need = yield* needs(input);
          // The quote's price is in Canadian dollars, the PO in the supplier's currency.
          const currency = yield* supplierCurrency(sql, input.supplierCode);
          const lines = [];
          for (const roll of need.rolls) {
            let partId = roll.partId;
            if (partId === null) {
              const part = yield* stock
                .createPart({
                  kind: "roll",
                  grade: roll.grade,
                  rollWidthIn: roll.rollWidthIn,
                  lbPerMsf: roll.lbPerMsf,
                })
                .pipe(
                  Effect.catchIf(
                    (e): e is AlreadyExists => e instanceof AlreadyExists,
                    (e) =>
                      Effect.fail(
                        new ValidationFailed({
                          message: `Part ${e.key} already exists as another part: add the roll on the Stock screen`,
                        }),
                      ),
                  ),
                );
              partId = part.id;
            }
            const price =
              input.pricePerTon ?? convertPrice(roll.quotedPerTon, HOME_PRICE_CURRENCY, currency);
            if (price === null) {
              return yield* new ValidationFailed({
                message: `Enter the price per ton: there is no exchange rate to put the quote's in ${currency.currencyCode} at`,
              });
            }
            lines.push({
              partId,
              quantity: roll.lbs,
              price: roundPrice(price),
              priceBasis: "per_ton" as const,
              description: `${roll.grade} roll ${widthText(roll.rollWidthIn)}" wide: ${r3(roll.msf)} MSF, ${intText(roll.linFt)} lin ft (${roll.pieces.join(", ").toLowerCase()})`,
              ...(input.dueOn === undefined ? {} : { dueOn: input.dueOn }),
            });
          }
          const source = [
            `quote ${need.quoteReference}`,
            ...(need.specNo === null ? [] : [`item ${need.specNo}`]),
            ...(need.salesOrderNo === null ? [] : [`sales order ${need.salesOrderNo}`]),
          ].join(", ");
          const notes = [
            `Chipboard rolls for ${source} (${intText(need.quantity)} off), for general stock.`,
            ...(input.notes?.trim() ? [input.notes.trim()] : []),
          ].join("\n");
          return yield* purchasing
            .createPurchaseOrder({
              type: "board",
              supplierCode: input.supplierCode,
              notes,
              lines,
            })
            // Only stocked-product lines check spec versions; a board PO never does.
            .pipe(Effect.catchTag("NotLatestSpecVersion", Effect.die));
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      return RollPurchasing.of({ needs, raise });
    }),
  );
}
