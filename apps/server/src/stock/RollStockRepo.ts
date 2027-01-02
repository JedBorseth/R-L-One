import {
  AlreadyExists,
  convertPrice,
  DEFAULT_TRUCK_ROLLS,
  type PriceCurrency,
  proposeTruck,
  type RaiseRollStockOrderInput,
  RollOnHand,
  RollOrderLine,
  RollOrderProposal,
  RollStock,
  RollSupplierRule,
  RollWidthStock,
  rollFigures,
  roundPrice,
  type SetRollSupplierRuleInput,
  type UpsertRollGradeInput,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as SqlClient from "effect/sql/SqlClient";
import { columnsOf } from "../customers/sqlHelpers.ts";
import { buyingRates, supplierCurrency } from "../purchasing/buyingRate.ts";
import { PurchasingRepo } from "../purchasing/PurchasingRepo.ts";
import { requireAccount } from "../purchasing/sqlParts.ts";
import { invalid, notFound } from "../shared/refusals.ts";
import { atomic, rowsAs, rowsOf } from "../shared/rows.ts";
import { holdNumbers } from "../shared/Sequences.ts";
import {
  GRADES_SQL,
  jobDemandOf,
  gradeWidthKey as keyOf,
  readGrades,
  rollDemandJobs,
  rollGrades,
  rollHoldsByJob,
  widthText,
} from "./rollDemand.ts";
import { StockRepo } from "./StockRepo.ts";

/**
 * Roll stock (Trello card 72, docs/roll-stock.md): the roll grades and the conversions they drive,
 * each roll supplier's truck, the rolls in stock, the job demand on them and the truck to order.
 */

const readRules = rowsOf({ ...RollSupplierRule.fields, currencyCode: Schema.String });
const readRolls = rowsOf(
  Struct.omit(RollOnHand.fields, ["tons", "linFt", "sqFt", "heldLinFt", "heldFor"]),
);
const RollPart = Schema.Struct({
  id: Schema.Int,
  partNo: Schema.String,
  grade: Schema.String,
  widthIn: Schema.Number,
  lbPerMsf: Schema.Number,
  active: Schema.Boolean,
  onOrderLbs: Schema.Number,
  usedLbs: Schema.Number,
  lastPricePerTon: Schema.NullOr(Schema.Number),
  /** The currency of the PO it was paid on, and that PO's own rate. */
  lastPriceCurrency: Schema.NullOr(Schema.String),
  lastPriceRate: Schema.NullOr(Schema.Number),
});
type RollPart = typeof RollPart.Type;
const readParts = rowsAs(RollPart);
const readIds = rowsOf({ id: Schema.Int });

const r3 = (v: number) => Math.round(v * 1000) / 1000;
const r1 = (v: number) => Math.round(v * 10) / 10;
const intText = (v: number) => Math.round(v).toLocaleString("en-CA");

/** How long back the top-up looks at what each width was used for. */
const USAGE_DAYS = 90;

/** A grade and width with nothing of it counted yet. */
const noRolls = (grade: string, widthIn: number, lbPerMsf: number) => ({
  grade,
  widthIn,
  lbPerMsf,
  rolls: 0,
  lbs: 0,
  onOrderLbs: 0,
  usedLbs: 0,
  demandLbs: 0,
  heldLbs: 0,
  minRolls: 0,
  rollLbs: null as number | null,
  parts: [] as Array<RollPart>,
});

/** Short now: below its minimum, or demand over stock. */
const isShort = (a: { readonly belowMin: boolean; readonly demandOverStock: boolean }) =>
  a.belowMin || a.demandOverStock;

export class RollStockRepo extends Context.Service<RollStockRepo>()("rl-one/stock/RollStockRepo", {
  make: Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const stockRepo = yield* StockRepo;
    const purchasing = yield* PurchasingRepo;

    const grades = () => rollGrades(sql);

    const upsertGrade = Effect.fn("RollStockRepo.upsertGrade")(function* (
      input: UpsertRollGradeInput,
    ) {
      const [old] =
        input.id === undefined
          ? []
          : yield* sql<{ id: number; code: string }>`
              SELECT id, code FROM roll_grades WHERE id = ${input.id} FOR UPDATE
            `;
      if (input.id !== undefined && !old) return yield* notFound("RollGrade", input.id);
      const code = (input.code ?? old?.code ?? "").trim();
      if (code === "" || (!old && input.lbPerMsf === undefined)) {
        return yield* invalid("A roll grade needs its code and basis weight");
      }
      const seen = new Set<number>();
      for (const w of input.widths ?? []) {
        const k = r3(w.widthIn);
        if (seen.has(k)) return yield* invalid(`Width ${widthText(k)} is listed twice`);
        seen.add(k);
      }
      yield* requireAccount(sql, "supplierCode", input.supplierCode);
      const clash = yield* sql`
            SELECT id FROM roll_grades
            WHERE lower(code) = lower(${code}) AND id IS DISTINCT FROM ${input.id ?? null}
          `;
      if (clash.length > 0) return yield* new AlreadyExists({ entity: "RollGrade", key: code });

      const columns = columnsOf({
        ...Struct.omit(input, ["id", "widths"]),
        code,
        description: input.description?.trim(),
      });
      const [saved] = yield* (
        old
          ? sql`
              UPDATE roll_grades SET ${sql.update(columns)}, updated_at = now()
              WHERE id = ${old.id} RETURNING id
            `
          : sql`INSERT INTO roll_grades ${sql.insert(columns)} RETURNING id`
      ).pipe(readIds);
      const { id } = saved!;
      if (old && old.code !== code) {
        // A renamed grade keeps its roll parts.
        yield* sql`
              UPDATE parts SET roll_grade = ${code}
              WHERE kind = 'roll' AND lower(roll_grade) = lower(${old.code})
            `;
      }
      // The grade's basis weight is what every roll of it converts at.
      yield* sql`
            UPDATE parts SET lb_per_msf = g.lb_per_msf
            FROM roll_grades g
            WHERE g.id = ${id} AND parts.kind = 'roll' AND lower(parts.roll_grade) = lower(g.code)
              AND parts.lb_per_msf IS DISTINCT FROM g.lb_per_msf
          `;
      if (input.widths) {
        yield* sql`DELETE FROM roll_grade_widths WHERE grade_id = ${id}`;
        for (const w of input.widths) {
          yield* sql`
                INSERT INTO roll_grade_widths ${sql.insert({
                  grade_id: id,
                  width_in: r3(w.widthIn),
                  min_rolls: w.minRolls,
                  roll_lbs: r1(w.rollLbs),
                })}
              `;
        }
      }
      const [grade] = yield* sql`${sql.literal(GRADES_SQL)} WHERE g.id = ${id}`.pipe(readGrades);
      return grade!;
    }, atomic(sql));

    const deleteGrade = Effect.fn("RollStockRepo.deleteGrade")(function* (id: number) {
      const rows = yield* sql`DELETE FROM roll_grades WHERE id = ${id} RETURNING id`.pipe(readIds);
      if (rows.length === 0) return yield* notFound("RollGrade", id);
    });

    /** Suppliers with a rule, or named on a grade. */
    const ruleRows = (supplierCode?: string) =>
      sql`
          SELECT su.code AS "supplierCode", su.name AS "supplierName",
                 su.currency_code AS "currencyCode",
                 coalesce(r.min_rolls, ${DEFAULT_TRUCK_ROLLS})::int AS "minRolls",
                 r.min_rolls IS NOT NULL AS saved, r.max_rolls AS "maxRolls", r.max_lbs::float8 AS "maxLbs",
                 coalesce((SELECT array_agg(g.code || ' ' || trim_scale(gw.width_in)::text || '"'
                                            ORDER BY lower(g.code), gw.width_in)
                           FROM roll_grades g JOIN roll_grade_widths gw ON gw.grade_id = g.id
                           WHERE g.supplier_code = su.code AND g.active), '{}') AS widths
          FROM suppliers su
          LEFT JOIN roll_supplier_rules r ON r.supplier_code = su.code
          WHERE (r.supplier_code IS NOT NULL
                 OR EXISTS (SELECT 1 FROM roll_grades g WHERE g.supplier_code = su.code))
            ${supplierCode === undefined ? sql`` : sql`AND su.code = ${supplierCode}`}
          ORDER BY su.name, su.code
        `.pipe(readRules);

    const rules = () =>
      ruleRows().pipe(Effect.map((rows) => rows.map((row) => new RollSupplierRule(row))));

    const setRule = Effect.fn("RollStockRepo.setRule")(function* (input: SetRollSupplierRuleInput) {
      if (input.maxRolls != null && input.maxRolls < input.minRolls) {
        return yield* invalid("The most rolls a truck takes cannot be less than a full truck");
      }
      yield* requireAccount(sql, "supplierCode", input.supplierCode);
      yield* sql`
            INSERT INTO roll_supplier_rules ${sql.insert({
              supplier_code: input.supplierCode,
              min_rolls: input.minRolls,
              max_rolls: input.maxRolls ?? null,
              max_lbs: input.maxLbs ?? null,
            })}
            ON CONFLICT (supplier_code) DO UPDATE SET
              min_rolls = EXCLUDED.min_rolls, max_rolls = EXCLUDED.max_rolls,
              max_lbs = EXCLUDED.max_lbs, updated_at = now()
          `;
      const [row] = yield* ruleRows(input.supplierCode);
      return new RollSupplierRule(row!);
    }, atomic(sql));

    const rollParts = () =>
      sql`
          SELECT p.id, p.part_no AS "partNo", coalesce(p.roll_grade, '') AS grade,
                 p.roll_width_in::float8 AS "widthIn", p.lb_per_msf::float8 AS "lbPerMsf",
                 p.active,
                 (SELECT coalesce(sum(greatest(ol.quantity - ol.received_qty, 0)), 0)
                  FROM purchase_order_lines ol
                  WHERE ol.part_id = p.id AND ol.status IN ('open', 'part_received'))::float8
                   AS "onOrderLbs",
                 (SELECT coalesce(sum(mi.quantity), 0) FROM material_issues mi
                  WHERE mi.part_id = p.id
                    AND mi.issued_at >= now() - make_interval(days => ${USAGE_DAYS}))::float8
                   AS "usedLbs",
                 last.price::float8 AS "lastPricePerTon",
                 last.currency_code AS "lastPriceCurrency",
                 last.exchange_rate::float8 AS "lastPriceRate"
          FROM parts p
          -- The newest line's price and its PO's currency. Aggregated, not ORDER BY ol.id DESC
          -- LIMIT 1: for that Postgres can walk every purchase order line backwards for each
          -- roll that was never ordered.
          LEFT JOIN LATERAL (
            SELECT (array_agg(ol.price ORDER BY ol.id DESC))[1] AS price,
                   (array_agg(po.currency_code ORDER BY ol.id DESC))[1] AS currency_code,
                   (array_agg(po.exchange_rate ORDER BY ol.id DESC))[1] AS exchange_rate
            FROM purchase_order_lines ol JOIN purchase_orders po ON po.po_no = ol.po_no
            WHERE ol.part_id = p.id AND ol.price_basis = 'per_ton' AND ol.status <> 'cancelled'
          ) last ON true
          WHERE p.kind = 'roll'
          ORDER BY p.active DESC, p.id
        `.pipe(readParts);

    /**
     * The last price paid for a roll, in the currency of the PO it is wanted for: what was paid
     * came to at its own PO's rate, at today's. Null when it was never bought, or there is no
     * rate.
     */
    const lastPriceIn = (
      part: RollPart | undefined,
      currencyCode: string,
      rates: (currencyCode: string) => PriceCurrency,
    ) => {
      if (part?.lastPricePerTon == null || part.lastPriceCurrency === null) return null;
      const today = rates(part.lastPriceCurrency);
      const paid = { ...today, exchangeRate: part.lastPriceRate ?? today.exchangeRate };
      const price = convertPrice(part.lastPricePerTon, paid, rates(currencyCode));
      return price === null ? null : roundPrice(price);
    };

    const rollsOnHand = () =>
      sql`
          SELECT pl.id AS "palletId", p.id AS "partId", p.part_no AS "partNo",
                 coalesce(p.roll_grade, '') AS grade, p.roll_width_in::float8 AS "widthIn",
                 p.lb_per_msf::float8 AS "lbPerMsf", pl.quantity::float8 AS lbs,
                 pl.location_code AS "locationCode",
                 (pl.created_at AT TIME ZONE 'America/Vancouver')::date::text AS "receivedOn",
                 pl.po_ref AS "poRef", pl.works_order_no AS "worksOrderNo"
          FROM pallets pl JOIN parts p ON p.id = pl.part_id
          WHERE p.kind = 'roll' AND pl.quantity > 0
          ORDER BY lower(coalesce(p.roll_grade, '')), p.roll_width_in, pl.created_at, pl.id
        `.pipe(readRolls);

    const jobDemand = Effect.fn("RollStockRepo.jobDemand")(function* () {
      const all = yield* grades();
      const { byJob } = yield* rollHoldsByJob(sql);
      return jobDemandOf(yield* rollDemandJobs(sql), all, byJob);
    });

    /** Every grade and width with stock, a roll part, a setup width or demand. */
    const widthFigures = Effect.fn("RollStockRepo.widthFigures")(function* () {
      const [all, parts, rolls, held, jobs] = yield* Effect.all([
        grades(),
        rollParts(),
        rollsOnHand(),
        rollHoldsByJob(sql),
        rollDemandJobs(sql),
      ]);
      const demand = jobDemandOf(jobs, all, held.byJob);
      const gradeOf = new Map(all.map((g) => [g.code.trim().toLowerCase(), g]));
      const acc = new Map<string, ReturnType<typeof noRolls>>();
      const entry = (grade: string, widthIn: number, lbPerMsf: number) => {
        const k = keyOf(grade, widthIn);
        const g = gradeOf.get(grade.trim().toLowerCase());
        const a = acc.get(k) ?? noRolls(g?.code ?? grade, r3(widthIn), g?.lbPerMsf ?? lbPerMsf);
        acc.set(k, a);
        return a;
      };
      for (const g of all) {
        if (!g.active) continue;
        for (const w of g.widths) {
          const a = entry(g.code, w.widthIn, g.lbPerMsf);
          a.minRolls = w.minRolls;
          a.rollLbs = w.rollLbs;
        }
      }
      for (const p of parts) {
        const a = entry(p.grade, p.widthIn, p.lbPerMsf);
        a.onOrderLbs += p.onOrderLbs;
        a.usedLbs += p.usedLbs;
        a.parts.push(p);
      }
      for (const r of rolls) {
        const a = entry(r.grade, r.widthIn, r.lbPerMsf);
        a.rolls += 1;
        a.lbs += r.lbs;
        // Feet planned past what the roll holds are still to come off another: demand.
        const planned = (held.byPallet.get(r.palletId) ?? []).reduce((sum, h) => sum + h.lbs, 0);
        a.heldLbs += Math.min(planned, r.lbs);
        a.demandLbs += Math.max(0, planned - r.lbs);
      }
      for (const d of demand) {
        if (d.widthIn === null) continue;
        const g = gradeOf.get(d.grade.trim().toLowerCase())!;
        entry(g.code, d.widthIn, g.lbPerMsf).demandLbs += d.remainingLbs;
      }
      const entries = [...acc.values()].map((a) => {
        // Held feet are stock spoken for: they count once, against what is on hand.
        const cover = a.lbs + a.onOrderLbs;
        return {
          ...a,
          belowMin: a.rollLbs !== null && cover + 1e-6 < a.minRolls * a.rollLbs,
          demandOverStock: a.demandLbs + a.heldLbs > cover + 1e-6,
        };
      });
      return { all, gradeOf, rolls, held: held.byPallet, entries };
    });

    const stock = Effect.fn("RollStockRepo.stock")(function* () {
      const { gradeOf, rolls, held, entries } = yield* widthFigures();
      const widths = entries
        .filter((a) => a.rolls > 0 || a.onOrderLbs > 0 || a.demandLbs > 0 || a.rollLbs !== null)
        .sort(
          (a, b) =>
            a.grade.toLowerCase().localeCompare(b.grade.toLowerCase()) || a.widthIn - b.widthIn,
        )
        .map((a) => {
          const g = gradeOf.get(a.grade.trim().toLowerCase());
          const f = rollFigures(a.lbs, a.widthIn, a.lbPerMsf);
          const d = rollFigures(a.demandLbs, a.widthIn, a.lbPerMsf);
          const h = rollFigures(a.heldLbs, a.widthIn, a.lbPerMsf);
          return new RollWidthStock({
            ...a,
            gradeId: g?.id ?? null,
            supplierCode: g?.supplierCode ?? null,
            lbs: r1(a.lbs),
            tons: r3(f.tons),
            linFt: r1(f.linFt),
            sqFt: r1(f.msf * 1000),
            onOrderLbs: r1(a.onOrderLbs),
            demandLbs: r1(a.demandLbs),
            demandLinFt: r1(d.linFt),
            heldLbs: r1(a.heldLbs),
            heldLinFt: r1(h.linFt),
          });
        });
      return new RollStock({
        widths,
        rolls: rolls.map((r) => {
          const f = rollFigures(r.lbs, r.widthIn, r.lbPerMsf);
          const on = held.get(r.palletId) ?? [];
          return new RollOnHand({
            ...r,
            heldLinFt: r1(
              Math.min(
                f.linFt,
                on.reduce((sum, x) => sum + x.linFt, 0),
              ),
            ),
            heldFor: [...new Set(on.map((x) => x.woNo))],
            tons: r3(f.tons),
            linFt: r1(f.linFt),
            sqFt: r1(f.msf * 1000),
          });
        }),
      });
    });

    const toOrder = Effect.fn("RollStockRepo.toOrder")(function* (input: {
      readonly supplierCode?: string;
      readonly showCosts: boolean;
    }) {
      const [{ all, entries }, suppliers] = yield* Effect.all([
        widthFigures(),
        ruleRows(input.supplierCode),
      ]);
      const byKey = new Map(entries.map((a) => [keyOf(a.grade, a.widthIn), a]));
      const rates = yield* buyingRates(sql);
      return suppliers.map((s) => {
        // The supplier's stocked widths: those set up on its active grades.
        const widths = all
          .filter((g) => g.active && g.supplierCode === s.supplierCode)
          .flatMap((g) => g.widths.map((w) => byKey.get(keyOf(g.code, w.widthIn))!));
        const truck = proposeTruck(
          widths.map((a) => ({
            key: keyOf(a.grade, a.widthIn),
            rollLbs: a.rollLbs ?? 0,
            onHandLbs: a.lbs,
            onOrderLbs: a.onOrderLbs,
            // Feet held on rolls are spoken for: on hand still counts them, so they are
            // demand too, once.
            demandLbs: a.demandLbs + a.heldLbs,
            minRolls: a.minRolls,
            usageLbs: Math.max(0, a.usedLbs) + a.demandLbs + a.heldLbs,
          })),
          s,
        );
        const lines = widths.map((a, i) => {
          const t = truck.lines[i]!;
          const part = a.parts.find((p) => p.active) ?? a.parts[0];
          return new RollOrderLine({
            ...a,
            ...t,
            rollLbs: a.rollLbs ?? 0,
            onHandLbs: r1(a.lbs),
            onOrderLbs: r1(a.onOrderLbs),
            demandLbs: r1(a.demandLbs + a.heldLbs),
            usageLbs: r1(Math.max(0, a.usedLbs) + a.demandLbs + a.heldLbs),
            shortLbs: r1(t.shortLbs),
            lbs: r1(t.lbs),
            partId: part?.id ?? null,
            partNo: part?.partNo ?? null,
            lastPricePerTon: input.showCosts ? lastPriceIn(part, s.currencyCode, rates) : null,
          });
        });
        return new RollOrderProposal({
          ...s,
          lines,
          rolls: truck.rolls,
          lbs: r1(truck.lbs),
          shortWidths: widths.filter(isShort).length,
          warnings: truck.warnings,
        });
      });
    });

    /** Grade widths short now: below their minimum, or demand over stock (the dashboard). */
    const countToOrder = Effect.fn("RollStockRepo.countToOrder")(function* () {
      return (yield* widthFigures()).entries.filter(isShort).length;
    });

    const raise = Effect.fn("RollStockRepo.raise")(function* (input: RaiseRollStockOrderInput) {
      yield* holdNumbers(sql, "purchase");
      const all = yield* grades();
      const parts = yield* rollParts();
      const rates = yield* buyingRates(sql);
      const { currencyCode } = yield* supplierCurrency(sql, input.supplierCode);
      const lines = [];
      let totalRolls = 0;
      for (const line of input.lines) {
        const grade = all.find((g) => g.code.toLowerCase() === line.grade.trim().toLowerCase());
        if (!grade) {
          return yield* invalid(`Set up roll grade ${line.grade} first (Setup, Roll grades)`);
        }
        if (grade.supplierCode !== null && grade.supplierCode !== input.supplierCode) {
          return yield* invalid(
            `${grade.code} rolls come from ${grade.supplierCode}, not ${input.supplierCode}`,
          );
        }
        const width = grade.widths.find((w) => r3(w.widthIn) === r3(line.widthIn));
        const lbs = line.lbs ?? (width ? line.rolls * width.rollLbs : undefined);
        if (lbs === undefined) {
          return yield* invalid(
            `Give the pounds for ${grade.code} ${widthText(line.widthIn)}: the width has no full-roll weight set up`,
          );
        }
        const k = keyOf(grade.code, line.widthIn);
        const matching = parts.filter((p) => keyOf(p.grade, p.widthIn) === k);
        const part = matching.find((p) => p.active) ?? matching[0];
        const { id: partId } =
          part ??
          (yield* stockRepo
            .createPart({
              kind: "roll",
              grade: grade.code,
              rollWidthIn: r3(line.widthIn),
              lbPerMsf: grade.lbPerMsf,
            })
            .pipe(
              Effect.catchTag("AlreadyExists", (e) =>
                Effect.fail(
                  invalid(
                    `Part ${e.key} already exists as another part: add the roll on the Stock screen`,
                  ),
                ),
              ),
            ));
        totalRolls += line.rolls;
        const f = rollFigures(lbs, line.widthIn, grade.lbPerMsf);
        lines.push({
          partId,
          quantity: Math.round(lbs),
          price: input.pricePerTon ?? lastPriceIn(part, currencyCode, rates) ?? 0,
          priceBasis: "per_ton" as const,
          description: `${line.rolls} ${line.rolls === 1 ? "roll" : "rolls"} ${grade.code} ${widthText(line.widthIn)} wide: ${r3(f.tons)} t, ${intText(f.linFt)} lin ft`,
          ...(input.dueOn === undefined ? {} : { dueOn: input.dueOn }),
        });
      }
      return yield* purchasing
        .createPurchaseOrder({
          type: "board",
          supplierCode: input.supplierCode,
          notes: [
            `Roll stock truck: ${totalRolls} ${totalRolls === 1 ? "roll" : "rolls"}, for general stock.`,
            input.notes?.trim(),
          ]
            .filter(Boolean)
            .join("\n"),
          lines,
        })
        .pipe(Effect.catchTag("NotLatestSpecVersion", Effect.die));
    }, atomic(sql));

    return {
      grades,
      upsertGrade,
      deleteGrade,
      rules,
      setRule,
      stock,
      jobDemand,
      toOrder,
      countToOrder,
      raise,
    };
  }),
}) {
  static readonly layer = Layer.effect(RollStockRepo, RollStockRepo.make);
}
