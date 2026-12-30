import {
  type ConfirmedKitPartLine,
  type CurrentUser,
  convertPrice,
  HOME_CURRENCY,
  HOME_PRICE_CURRENCY,
  InvalidState,
  type IsoDate,
  KitPartProposal,
  kitPartBuyQty,
  kitPartPriceEach,
  moneyText,
  type NewPurchaseOrderLine,
  type NotFound,
  type PurchaseOrder,
  roundPrice,
  type UnknownReference,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { componentsFor } from "../production/kitCosting.ts";
import { HELD_QTY, ON_ORDER_QTY, USED_QTY } from "../production/kitRows.ts";
import { holdNumbers } from "../shared/Sequences.ts";
import { buyingRates, supplierCurrency } from "./buyingRate.ts";
import { PurchasingRepo } from "./PurchasingRepo.ts";

export interface RaiseKitPartsInput {
  readonly lines: ReadonlyArray<ConfirmedKitPartLine>;
  readonly notes?: string;
}

const { exchangeRate: _rate, ...ProposalFields } = KitPartProposal.fields;
const NeedRow = Schema.Struct({
  ...ProposalFields,
  /** The unit cost is a cost on the kit, in Canadian dollars: not the supplier's own price. */
  costed: Schema.Boolean,
  requiredBy: Schema.String,
  kind: Schema.String,
  used: Schema.Number,
  held: Schema.Number,
  onOrder: Schema.Number,
});
const decodeNeeds = Schema.decodeUnknownEffect(Schema.Array(NeedRow));

const round2 = (value: number) => Math.round(value * 100) / 100;

/**
 * Purchasing for a kit's bought-in components (docs/departures.md, "Kits"). As with
 * job board (`BoardPurchasing`), RL One proposes a PO line for what each open kit job is short
 * of, and a buyer confirms the lines to raise. The lines name the kit job, so what arrives is
 * held for the kit.
 */
export class KitPartPurchasing extends Context.Service<
  KitPartPurchasing,
  {
    readonly proposals: () => Effect.Effect<ReadonlyArray<KitPartProposal>>;
    readonly raise: (
      input: RaiseKitPartsInput,
    ) => Effect.Effect<
      ReadonlyArray<PurchaseOrder>,
      NotFound | UnknownReference | InvalidState | ValidationFailed,
      CurrentUser
    >;
  }
>()("rl-one/purchasing/KitPartPurchasing") {
  static readonly layer = Layer.effect(
    KitPartPurchasing,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const purchasing = yield* PurchasingRepo;

      /** What open kit jobs, or the given ones, are short of, with the kind of each part. */
      const build = Effect.fn("KitPartPurchasing.build")(function* (
        kitWoNos?: ReadonlyArray<number>,
      ) {
        const needs = yield* sql`
          SELECT k.kit_wo_no AS "kitWoNo", l.order_no AS "salesOrderNo", l.line_no AS "lineNo",
                 coalesce(nullif(l.customer_po, ''), so.customer_po, '') AS "customerPo",
                 c.code AS "customerCode", c.name AS "customerName", kp.part_no AS "kitPartNo",
                 coalesce(nullif(l.description, ''), nullif(kp.description, ''), kv.description, '')
                   AS "kitDescription",
                 p.id AS "partId", p.part_no AS "partNo", p.kind,
                 coalesce(nullif(p.description, ''), v.description, '') AS description,
                 w.quantity::float8 AS "kitQuantity", k.qty_per_kit::float8 AS "qtyPerKit",
                 0::float8 AS "requiredQty", 0::float8 AS quantity,
                 coalesce((SELECT min(o.planned_on) FROM job_operations o
                           WHERE o.wo_no = w.wo_no AND o.completed_at IS NULL), w.due_on)::text
                   AS "requiredBy",
                 k.supplier_code AS "supplierCode",
                 -- What the supplier charges for one today, else the cost the kit was made up at.
                 coalesce(sp.price, k.unit_cost)::float8 AS "unitCost", sp.price IS NULL AS costed,
                 coalesce((SELECT su.currency_code FROM suppliers su WHERE su.code = k.supplier_code),
                          ${HOME_CURRENCY}) AS "currencyCode",
                 -- The part's buying terms on the kit's spec version (rl-erp's kit template).
                 coalesce(sc.moq, 0)::float8 AS moq, coalesce(sc.overs_pct, 0)::float8 AS "oversPct",
                 coalesce(sc.setup_cost, 0)::float8 AS "setupCost",
                 ${sql.literal(USED_QTY)} AS used, ${sql.literal(HELD_QTY)} AS held,
                 ${sql.literal(ON_ORDER_QTY)} AS "onOrder"
          FROM kit_job_components k
          JOIN works_orders w ON w.wo_no = k.kit_wo_no
          JOIN parts p ON p.id = k.part_id
          LEFT JOIN spec_versions v ON v.id = p.spec_version_id
          LEFT JOIN supplier_part_prices sp
            ON sp.part_id = k.part_id AND sp.supplier_code = k.supplier_code
               AND sp.unit_code = 'EAC'
          JOIN parts kp ON kp.id = w.part_id
          LEFT JOIN LATERAL job_design(kp.spec_version_id, w.kept_design) kv ON true
          LEFT JOIN spec_components sc ON sc.spec_version_id = kp.spec_version_id
                                      AND sc.seq = k.seq
          LEFT JOIN sales_order_lines l ON l.id = job_line_id(w.sales_order_line_id, w.split_from_wo_no)
          LEFT JOIN sales_orders so ON so.order_no = l.order_no
          LEFT JOIN customers c ON c.code = coalesce(so.customer_code, kp.customer_code)
          WHERE k.bought_in AND w.status IN ('open', 'in_progress')
            ${kitWoNos === undefined ? sql`` : sql`AND k.kit_wo_no IN ${sql.in(kitWoNos)}`}
          ORDER BY "requiredBy", k.kit_wo_no, k.seq
        `.pipe(Effect.flatMap(decodeNeeds), Effect.orDie);
        const rates = yield* buyingRates(sql);
        return needs.flatMap(({ kind, used, held, onOrder, costed, ...need }) => {
          const requiredQty = componentsFor(need.kitQuantity, need.qtyPerKit);
          const short = round2(requiredQty - used - held - onOrder);
          if (short <= 0) return [];
          // Bought on the part's terms: the overs on top, and at least the minimum order.
          const quantity = kitPartBuyQty(short, need);
          const currency = rates(need.currencyCode);
          const unitCost =
            need.unitCost === null || !costed
              ? need.unitCost
              : convertPrice(need.unitCost, HOME_PRICE_CURRENCY, currency);
          const proposal = new KitPartProposal({
            ...need,
            ...currency,
            unitCost: unitCost === null ? null : roundPrice(unitCost),
            requiredBy: need.requiredBy as IsoDate,
            requiredQty,
            quantity,
          });
          return [{ kind, proposal }];
        });
      });

      const proposals = Effect.fn("KitPartPurchasing.proposals")(function* () {
        return (yield* build()).map((need) => need.proposal);
      });

      const raise = Effect.fn("KitPartPurchasing.raise")(
        function* (input: RaiseKitPartsInput) {
          yield* holdNumbers(sql, "purchase");
          const keyOf = (line: { readonly kitWoNo: number; readonly partId: number }) =>
            `${line.kitWoNo}/${line.partId}`;
          if (new Set(input.lines.map(keyOf)).size !== input.lines.length) {
            return yield* new ValidationFailed({ message: "a kit's part appears on two lines" });
          }
          const kitWoNos = [...new Set(input.lines.map((l) => l.kitWoNo))];
          // Lock the kit jobs so two buyers confirming at once cannot order the same part twice.
          yield* sql`
            SELECT wo_no FROM works_orders WHERE wo_no IN ${sql.in(kitWoNos)}
            ORDER BY wo_no FOR UPDATE
          `.pipe(Effect.orDie);
          const current = new Map(
            (yield* build(kitWoNos)).map((need) => [keyOf(need.proposal), need]),
          );

          interface Group {
            readonly supplierCode: string;
            readonly type: "stocked_product" | "sundry";
            readonly lines: Array<NewPurchaseOrderLine>;
            readonly kits: Set<number>;
            readonly orders: Set<number | null>;
            readonly setups: Array<string>;
          }
          const groups = new Map<string, Group>();
          for (const line of input.lines) {
            const need = current.get(keyOf(line));
            if (!need) {
              return yield* new InvalidState({
                entity: "WorksOrder",
                key: String(line.kitWoNo),
                message:
                  "the kit no longer needs this part: it is closed, or has the part on hand or on order",
              });
            }
            const { kind, proposal } = need;
            const currency = yield* supplierCurrency(sql, line.supplierCode);
            const proposed = kitPartPriceEach(proposal, currency, line.quantity);
            const price = line.price ?? proposed;
            if (price === null) {
              return yield* new ValidationFailed({
                message: `enter a price for ${proposal.partNo}`,
              });
            }
            // A bought-in spec is a finished part; anything else bought in is an `other` part.
            const type = kind === "finished" ? "stocked_product" : "sundry";
            const key = `${line.supplierCode}/${type}`;
            const group: Group = groups.get(key) ?? {
              supplierCode: line.supplierCode,
              type,
              lines: [],
              kits: new Set(),
              orders: new Set(),
              setups: [],
            };
            group.lines.push({
              partId: proposal.partId,
              description: proposal.description,
              quantity: line.quantity,
              unitCode: "EAC",
              price,
              worksOrderNo: line.kitWoNo,
              dueOn: line.dueOn ?? proposal.requiredBy,
              // The kit job fixed the version when it was ordered, so that is the one to buy.
              ...(type === "stocked_product" ? { acceptOlderVersion: true } : {}),
            });
            const setup = convertPrice(proposal.setupCost, HOME_PRICE_CURRENCY, currency);
            if (setup !== null && setup > 0 && price === proposed) {
              group.setups.push(
                `${proposal.partNo}'s price includes its one-time set-up of ${moneyText(setup, currency.currencyCode)}.`,
              );
            }
            group.kits.add(line.kitWoNo);
            group.orders.add(proposal.salesOrderNo);
            groups.set(key, group);
          }

          const orders: Array<PurchaseOrder> = [];
          for (const group of groups.values()) {
            const [salesOrderNo] = group.orders;
            const kits = [...group.kits];
            orders.push(
              yield* purchasing
                .createPurchaseOrder({
                  type: group.type,
                  category: "bought_in",
                  supplierCode: group.supplierCode,
                  notes: [
                    `Parts for kit ${kits.length === 1 ? "job" : "jobs"} ${kits.join(", ")}.`,
                    ...group.setups,
                    ...(input.notes?.trim() ? [input.notes.trim()] : []),
                  ].join("\n"),
                  ...(group.orders.size === 1 && typeof salesOrderNo === "number"
                    ? { salesOrderNo }
                    : {}),
                  lines: group.lines,
                })
                // Every stocked-product line above accepts the kit's own version.
                .pipe(Effect.catchTag("NotLatestSpecVersion", Effect.die)),
            );
          }
          return orders;
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      return KitPartPurchasing.of({ proposals, raise });
    }),
  );
}
