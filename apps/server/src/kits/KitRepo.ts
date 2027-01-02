import {
  type AssembleKitsInput,
  businessDate,
  type CurrentUser,
  InsufficientStock,
  InvalidState,
  ItemNo,
  itemNumber,
  KitComponentJob,
  KitComponentProgress,
  KitComponentPurchase,
  KitCostBreak,
  KitProgress,
  KitUse,
  NotFound,
  SpecComponent,
  type SpecComponentInput,
  SpecKit,
  type UnknownReference,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { requireOpenDay } from "../finance/periods.ts";
import { completeJob } from "../production/jobCompletion.ts";
import { COSTED_BREAKS } from "../production/KitJobs.ts";
import {
  boughtInEach,
  componentsFor,
  costEachAt,
  labourEach,
  round4,
} from "../production/kitCosting.ts";
import { freeHeldComponents } from "../production/kitLeftovers.ts";
import {
  HELD_QTY,
  ON_ORDER_QTY,
  PURCHASE_LINES,
  TO_MAKE_QTY,
  USED_QTY,
} from "../production/kitRows.ts";
import { receiptReference } from "../production/rows.ts";
import { actorId } from "../shared/Actor.ts";
import { useEmptyPallets } from "../shared/EmptyPalletUse.ts";
import { decodeJsonRows, jsonRows } from "../shared/JsonRows.ts";
import { References } from "../shared/References.ts";
import { StockLedger } from "../shared/StockLedger.ts";
import { SpecRepo } from "../specs/SpecRepo.ts";

interface SpecRef {
  readonly specNo: string;
  readonly versionNo?: number;
}

/** Float tolerance for quantities stored with 2 decimals. */
const EPSILON = 0.000_001;
const round2 = (value: number) => Math.round(value * 100) / 100;

/** Kit quantities costed on a spec with no quantity breaks. */
const DEFAULT_KIT_QUANTITIES = [100, 500, 1000];

const CostedBreak = Schema.Struct({ quantity: Schema.Number, costPer1000: Schema.Number });
const LabourStepRow = Schema.Struct({
  setupMinutes: Schema.Number,
  runSpeed: Schema.Number,
  operators: Schema.Number,
  labourRate: Schema.Number,
});

/** A step our own people do, and the machine it is on. */
const OwnStepRow = Schema.Struct({ ...LabourStepRow.fields, machine: Schema.String });

/** The machines whose labour counts as nothing, as Setup has no rate for them. */
const unratedMachines = (steps: ReadonlyArray<typeof OwnStepRow.Type>) => [
  ...new Set(steps.filter((s) => s.labourRate === 0).map((s) => s.machine)),
];

const VersionRow = Schema.Struct({
  specId: Schema.Int,
  specNo: ItemNo,
  versionId: Schema.Int,
  versionNo: Schema.Int,
  breakQuantities: Schema.Array(Schema.Number),
  route: Schema.Array(OwnStepRow),
});
const decodeVersions = Schema.decodeUnknownEffect(Schema.Array(VersionRow));

const ComponentRow = Schema.Struct({
  ...SpecComponent.fields,
  breaks: Schema.Array(CostedBreak),
});
const decodeComponents = Schema.decodeUnknownEffect(Schema.Array(ComponentRow));
const decodeUses = Schema.decodeUnknownEffect(Schema.Array(KitUse));

const CandidateRow = Schema.Struct({
  specId: Schema.Int,
  specNo: ItemNo,
  archived: Schema.Boolean,
  status: Schema.String,
  isKit: Schema.Boolean,
});
const decodeCandidates = Schema.decodeUnknownEffect(Schema.Array(CandidateRow));
const PartCandidateRow = Schema.Struct({
  id: Schema.Int,
  partNo: Schema.String,
  kind: Schema.String,
  active: Schema.Boolean,
});
const decodePartCandidates = Schema.decodeUnknownEffect(Schema.Array(PartCandidateRow));
const decodeSuppliers = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ code: Schema.String, inactive: Schema.Boolean })),
);
const decodeCount = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ n: Schema.Number })));

const JobRef = Schema.Struct({
  woNo: Schema.Int,
  kitWoNo: Schema.NullOr(Schema.Int),
  isKit: Schema.Boolean,
});
const decodeJobRefs = Schema.decodeUnknownEffect(Schema.Array(JobRef));

const KitRow = Schema.Struct({
  ...KitProgress.fields,
  components: Schema.Unknown,
  steps: Schema.Array(OwnStepRow),
});
const decodeKitRows = Schema.decodeUnknownEffect(Schema.Array(KitRow));
const ComponentProgressRow = Schema.Struct({
  ...KitComponentProgress.fields,
  jobs: Schema.Array(KitComponentJob),
  purchases: Schema.Array(KitComponentPurchase),
});
const decodeJsonComponentProgress = decodeJsonRows(ComponentProgressRow);

const LockedKit = Schema.Struct({
  woNo: Schema.Int,
  partId: Schema.Int,
  status: Schema.String,
  quantity: Schema.Number,
  isKit: Schema.Boolean,
});
const decodeLockedKits = Schema.decodeUnknownEffect(Schema.Array(LockedKit));
const NeedRow = Schema.Struct({
  partId: Schema.Int,
  partNo: Schema.String,
  qtyPerKit: Schema.Number,
});
const decodeNeeds = Schema.decodeUnknownEffect(Schema.Array(NeedRow));
const decodePallets = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ id: Schema.Int, quantity: Schema.Number })),
);
const OperationRow = Schema.Struct({
  id: Schema.Int,
  complete: Schema.Boolean,
  ...LabourStepRow.fields,
});
const decodeOperations = Schema.decodeUnknownEffect(Schema.Array(OperationRow));
const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));
const decodeWoNos = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ woNo: Schema.Int })));

/** Assembly steps of job `w` with their work centres' labour rates, as JSON. */
const JOB_STEPS = `
  coalesce((SELECT json_agg(json_build_object(
              'setupMinutes', o.setup_minutes, 'runSpeed', o.run_speed::float8,
              'operators', o.operators, 'labourRate', m.labour_rate::float8,
              'machine', coalesce(nullif(m.description, ''), m.code)) ORDER BY o.seq)
            FROM job_operations o JOIN machines m ON m.code = o.machine_code
            WHERE o.wo_no = w.wo_no AND o.outside_process_code IS NULL), '[]'::json)`;

/** A kit job `w`'s components with their progress, as JSON. */
const COMPONENT_PROGRESS = jsonRows(
  `SELECT k.seq, k.part_id AS "partId", p.part_no AS "partNo", s.item_no AS "specNo",
          coalesce(nullif(p.description, ''), v.description, '') AS description,
          k.qty_per_kit::float8 AS "qtyPerKit",
          (w.quantity * k.qty_per_kit)::float8 AS "requiredQty",
          ${USED_QTY} AS "usedQty", ${HELD_QTY} AS "onHandQty", ${TO_MAKE_QTY} AS "toMakeQty",
          k.bought_in AS "boughtIn", ${ON_ORDER_QTY} AS "onOrderQty",
          0::float8 AS "shortQty",
          coalesce((SELECT json_agg(json_build_object(
                      'woNo', cw.wo_no, 'status', cw.status, 'quantity', cw.quantity::float8,
                      'bookedToStockQty', coalesce((SELECT sum(r.quantity) FROM job_receipts r
                                                    WHERE r.wo_no = cw.wo_no), 0)::float8,
                      'dueOn', cw.due_on::text) ORDER BY cw.wo_no)
                    FROM works_orders cw
                    WHERE cw.kit_wo_no = w.wo_no AND cw.part_id = k.part_id), '[]'::json) AS jobs,
          coalesce((SELECT json_agg(json_build_object(
                      'poNo', pol.po_no, 'lineNo', pol.line_no, 'status', pol.status,
                      'supplierCode', (SELECT po.supplier_code FROM purchase_orders po
                                       WHERE po.po_no = pol.po_no),
                      'quantity', pol.quantity::float8, 'receivedQty', pol.received_qty::float8,
                      'dueOn', pol.due_on::text) ORDER BY pol.po_no, pol.line_no)
                    FROM ${PURCHASE_LINES}), '[]'::json) AS purchases
   FROM kit_job_components k
   JOIN parts p ON p.id = k.part_id
   LEFT JOIN spec_versions v ON v.id = p.spec_version_id
   LEFT JOIN specs s ON s.id = v.spec_id
   WHERE k.kit_wo_no = w.wo_no`,
  "x.seq",
);

/**
 * Kits: the components entered on a spec, their costing, and the progress and assembly of
 * kit jobs. Raising a kit's jobs with its order is `KitJobs` (docs/departures.md,
 * "Kits").
 */
export class KitRepo extends Context.Service<
  KitRepo,
  {
    readonly specKit: (ref: SpecRef) => Effect.Effect<SpecKit, NotFound>;
    readonly setComponents: (
      ref: SpecRef,
      components: ReadonlyArray<SpecComponentInput>,
    ) => Effect.Effect<SpecKit, NotFound | InvalidState | ValidationFailed>;
    readonly progress: (woNo: number) => Effect.Effect<KitProgress | null, NotFound>;
    readonly orderKits: (orderNo: number) => Effect.Effect<ReadonlyArray<KitProgress>>;
    readonly assemble: (
      input: AssembleKitsInput,
    ) => Effect.Effect<
      KitProgress,
      NotFound | InvalidState | ValidationFailed | UnknownReference | InsufficientStock,
      CurrentUser
    >;
  }
>()("rl-one/kits/KitRepo") {
  static readonly layer = Layer.effect(
    KitRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const specs = yield* SpecRepo;
      const references = yield* References;
      const ledger = yield* StockLedger;

      // -- The kit on its spec ----------------------------------------------------------

      const specKit = Effect.fn("KitRepo.specKit")(function* (ref: SpecRef) {
        const [version] = yield* sql`
          SELECT s.id AS "specId", s.item_no AS "specNo", v.id AS "versionId",
                 v.version_no AS "versionNo",
                 ARRAY(SELECT b.quantity::float8 FROM spec_qty_breaks b
                       WHERE b.spec_version_id = v.id ORDER BY b.quantity) AS "breakQuantities",
                 coalesce((SELECT json_agg(json_build_object(
                             'setupMinutes', r.setup_minutes, 'runSpeed', r.run_speed::float8,
                             'operators', r.operators, 'labourRate', m.labour_rate::float8,
                             'machine', coalesce(nullif(m.description, ''), m.code))
                             ORDER BY r.seq)
                           FROM spec_route_ops r JOIN machines m ON m.code = r.machine_code
                           WHERE r.spec_version_id = v.id AND r.outside_process_code IS NULL),
                          '[]'::json) AS route
          FROM specs s
          JOIN spec_versions v
            ON v.spec_id = s.id AND v.version_no = coalesce(${ref.versionNo ?? null}::int, s.latest_version)
          WHERE s.item_no = ${ref.specNo}
        `.pipe(Effect.flatMap(decodeVersions), Effect.orDie);
        if (!version) {
          const key = itemNumber(ref.specNo, ref.versionNo);
          return yield* new NotFound({ entity: "Spec", key });
        }

        const rows = yield* sql`
          SELECT c.seq, cs.item_no AS "specNo", cv.version_no AS "versionNo", cv.status,
                 bp.id AS "partId",
                 coalesce(bp.part_no, item_number(cs.item_no, cv.version_no))
                   AS "partNo",
                 (bp.id IS NOT NULL OR coalesce(cv.bought_in, false)) AS "boughtIn",
                 c.supplier_code AS "supplierCode", su.name AS "supplierName",
                 c.unit_cost::float8 AS "unitCost", c.moq::float8 AS moq,
                 c.overs_pct::float8 AS "oversPct", c.setup_cost::float8 AS "setupCost",
                 coalesce(cv.customer_ref, '') AS "customerRef",
                 coalesce(bp.description, cv.description, '') AS description,
                 c.qty_per_kit::float8 AS "qtyPerKit", c.notes,
                 coalesce((SELECT sum(pl.quantity) FROM parts pp
                           JOIN pallets pl ON pl.part_id = pp.id
                           WHERE (pp.spec_version_id = cv.id OR pp.id = bp.id)
                             AND pl.works_order_no IS NULL
                             AND pl.quantity > 0), 0)::float8 AS "freeStockQty",
                 ${sql.literal(COSTED_BREAKS)} AS breaks
          FROM spec_components c
          LEFT JOIN specs cs ON cs.id = c.component_spec_id
          LEFT JOIN spec_versions cv ON cv.spec_id = cs.id AND cv.version_no = cs.latest_version
          LEFT JOIN parts bp ON bp.id = c.component_part_id
          LEFT JOIN suppliers su ON su.code = c.supplier_code
          WHERE c.spec_version_id = ${version.versionId}
          ORDER BY c.seq
        `.pipe(Effect.flatMap(decodeComponents), Effect.orDie);

        const usedIn = yield* sql`
          SELECT ks.item_no AS "specNo", kv.version_no AS "versionNo", kv.description,
                 c.qty_per_kit::float8 AS "qtyPerKit"
          FROM spec_components c
          JOIN spec_versions kv ON kv.id = c.spec_version_id
          JOIN specs ks ON ks.id = kv.spec_id AND kv.version_no = ks.latest_version
          WHERE c.component_spec_id = ${version.specId} AND NOT ks.archived
          ORDER BY ks.item_no
        `.pipe(Effect.flatMap(decodeUses), Effect.orDie);

        const quantities =
          rows.length === 0
            ? []
            : version.breakQuantities.length > 0
              ? [...new Set(version.breakQuantities)]
              : DEFAULT_KIT_QUANTITIES;
        const costs = quantities.map((quantity) => {
          let componentsEach = 0;
          const uncostedSpecNos: Array<string> = [];
          const uncostedPartNos: Array<string> = [];
          for (const row of rows) {
            if (row.specNo === null) {
              // A bought-in part: its minimum, overs and set-up make the cost per break.
              if (row.unitCost === null && !(row.setupCost ?? 0)) {
                uncostedPartNos.push(row.partNo);
              }
              componentsEach += boughtInEach(
                {
                  unitCost: row.unitCost ?? 0,
                  qtyPerKit: row.qtyPerKit,
                  moq: row.moq,
                  oversPct: row.oversPct,
                  setupCost: row.setupCost ?? 0,
                },
                quantity,
              );
              continue;
            }
            const each = costEachAt(row.breaks, componentsFor(quantity, row.qtyPerKit));
            if (each === null) uncostedSpecNos.push(row.specNo);
            componentsEach += (each ?? 0) * row.qtyPerKit;
          }
          const labour = labourEach(version.route, quantity);
          return new KitCostBreak({
            quantity,
            componentsEach: round4(componentsEach),
            labourEach: round4(labour),
            totalEach: round4(componentsEach + labour),
            uncostedSpecNos,
            uncostedPartNos,
          });
        });

        return new SpecKit({
          specNo: version.specNo,
          versionNo: version.versionNo,
          components: rows.map(({ breaks: _, ...row }) => new SpecComponent(row)),
          costs,
          unratedMachines: rows.length === 0 ? [] : unratedMachines(version.route),
          usedIn,
        });
      });

      const setComponents = Effect.fn("KitRepo.setComponents")(function* (
        ref: SpecRef,
        components: ReadonlyArray<SpecComponentInput>,
      ) {
        const versionNo = yield* Effect.gen(function* () {
          const found = yield* specs.findEditable(ref);
          const specNos = components.flatMap((c) =>
            "componentSpecNo" in c ? [c.componentSpecNo] : [],
          );
          const partIds = components.flatMap((c) =>
            "componentPartId" in c ? [c.componentPartId] : [],
          );
          if (
            new Set(specNos).size !== specNos.length ||
            new Set(partIds).size !== partIds.length
          ) {
            return yield* new ValidationFailed({ message: "a component is listed twice" });
          }
          if (specNos.includes(ref.specNo)) {
            return yield* new ValidationFailed({ message: "a kit cannot be its own component" });
          }
          if (components.length > 0) {
            const uses = yield* sql`
              SELECT count(*)::float8 AS n FROM spec_components c
              JOIN spec_versions kv ON kv.id = c.spec_version_id
              JOIN specs ks ON ks.id = kv.spec_id AND kv.version_no = ks.latest_version
              WHERE c.component_spec_id = ${found.specId}
            `.pipe(Effect.flatMap(decodeCount), Effect.orDie);
            if ((uses[0]?.n ?? 0) > 0) {
              return yield* new ValidationFailed({
                message: "this item is a component of another kit; kits do not nest",
              });
            }
          }
          const candidates =
            specNos.length === 0
              ? []
              : yield* sql`
                  SELECT s.id AS "specId", s.item_no AS "specNo", s.archived, v.status,
                         EXISTS (SELECT 1 FROM spec_components c WHERE c.spec_version_id = v.id)
                           AS "isKit"
                  FROM specs s
                  JOIN spec_versions v ON v.spec_id = s.id AND v.version_no = s.latest_version
                  WHERE s.item_no IN ${sql.in(specNos)}
                `.pipe(Effect.flatMap(decodeCandidates), Effect.orDie);
          const bySpecNo = new Map(candidates.map((c) => [c.specNo, c]));
          const parts =
            partIds.length === 0
              ? []
              : yield* sql`
                  SELECT id, part_no AS "partNo", kind, active FROM parts
                  WHERE id IN ${sql.in(partIds)}
                `.pipe(Effect.flatMap(decodePartCandidates), Effect.orDie);
          const partById = new Map(parts.map((p) => [p.id, p]));
          const supplierCodes = components.flatMap((c) =>
            "componentPartId" in c && c.supplierCode !== undefined ? [c.supplierCode] : [],
          );
          const suppliers =
            supplierCodes.length === 0
              ? []
              : yield* sql`
                  SELECT code, inactive FROM suppliers WHERE code IN ${sql.in(supplierCodes)}
                `.pipe(Effect.flatMap(decodeSuppliers), Effect.orDie);
          const refuse = (message: string) => Effect.fail(new ValidationFailed({ message }));

          const rows = [];
          for (const [index, component] of components.entries()) {
            const row = {
              spec_version_id: found.versionId,
              seq: index + 1,
              component_spec_id: null as number | null,
              component_part_id: null as number | null,
              supplier_code: null as string | null,
              unit_cost: null as number | null,
              moq: 0,
              overs_pct: 0,
              setup_cost: 0,
              qty_per_kit: component.qtyPerKit,
              notes: component.notes ?? "",
            };
            rows.push(row);
            if ("componentPartId" in component) {
              const part = partById.get(component.componentPartId);
              if (!part) return yield* refuse(`part ${component.componentPartId} does not exist`);
              if (part.kind !== "other") {
                return yield* refuse(
                  part.kind === "finished"
                    ? `part ${part.partNo} is an item: list the item instead`
                    : `part ${part.partNo} is board, not a bought-in part`,
                );
              }
              if (!part.active) return yield* refuse(`part ${part.partNo} is inactive`);
              if (component.supplierCode !== undefined) {
                const supplier = suppliers.find((s) => s.code === component.supplierCode);
                if (!supplier || supplier.inactive) {
                  return yield* refuse(
                    `supplier ${component.supplierCode} ${supplier ? "is inactive" : "does not exist"}`,
                  );
                }
                row.supplier_code = supplier.code;
              }
              row.component_part_id = part.id;
              row.unit_cost = component.unitCost ?? null;
              row.moq = component.moq ?? 0;
              row.overs_pct = component.oversPct ?? 0;
              row.setup_cost = component.setupCost ?? 0;
              continue;
            }
            const candidate = bySpecNo.get(component.componentSpecNo);
            if (!candidate) {
              return yield* refuse(`item ${component.componentSpecNo} does not exist`);
            }
            if (candidate.archived || candidate.status === "dead") {
              return yield* refuse(
                `item ${candidate.specNo} is ${candidate.archived ? "archived" : "dead"}`,
              );
            }
            if (candidate.isKit) {
              return yield* refuse(`item ${candidate.specNo} is itself a kit; kits do not nest`);
            }
            row.component_spec_id = candidate.specId;
          }
          yield* sql`DELETE FROM spec_components WHERE spec_version_id = ${found.versionId}`;
          if (rows.length > 0) {
            yield* sql`INSERT INTO spec_components ${sql.insert(rows as [(typeof rows)[0]])}`;
          }
          yield* sql`UPDATE spec_versions SET updated_at = now() WHERE id = ${found.versionId}`;
          return found.versionId;
        }).pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die));
        const [row] = yield* sql`
          SELECT s.item_no AS "specNo", v.version_no AS "versionNo"
          FROM spec_versions v JOIN specs s ON s.id = v.spec_id WHERE v.id = ${versionNo}
        `.pipe(
          Effect.flatMap(
            Schema.decodeUnknownEffect(
              Schema.Array(Schema.Struct({ specNo: ItemNo, versionNo: Schema.Int })),
            ),
          ),
          Effect.orDie,
        );
        return yield* Effect.orDie(specKit(row!));
      });

      // -- Kit jobs ---------------------------------------------------------------------

      const readKit = Effect.fn("KitRepo.readKit")(function* (kitWoNo: number) {
        const [row] = yield* sql`
          SELECT w.wo_no AS "woNo", w.status, w.sales_order_line_id AS "salesOrderLineId",
                 l.order_no AS "orderNo", l.line_no AS "lineNo", p.part_no AS "partNo",
                 coalesce(nullif(l.customer_po, ''), so.customer_po, '') AS "customerPo",
                 s.item_no AS "specNo",
                 coalesce(nullif(l.description, ''), nullif(p.description, ''), v.description, '')
                   AS description,
                 w.quantity::float8 AS quantity,
                 coalesce(v.pallet_qty, 0)::float8 AS "palletQty",
                 v.pallet_type_code AS "palletTypeCode",
                 coalesce((SELECT sum(r.quantity) FROM job_receipts r WHERE r.wo_no = w.wo_no), 0)::float8
                   AS "assembledQty",
                 0::float8 AS "readyQty",
                 (SELECT count(*) FROM job_operations o
                  WHERE o.wo_no = w.wo_no AND o.outside_process_code IS NULL)::int
                   AS "assemblySteps",
                 0::float8 AS "labourEach", '{}'::text[] AS "unratedMachines",
                 coalesce((SELECT bool_and(k.use_stock) FROM kit_job_components k
                           WHERE k.kit_wo_no = w.wo_no), true) AS "useComponentStock",
                 ${sql.literal(JOB_STEPS)} AS steps,
                 ${sql.literal(COMPONENT_PROGRESS)} AS components
          FROM works_orders w
          JOIN parts p ON p.id = w.part_id
          LEFT JOIN LATERAL job_design(p.spec_version_id, w.kept_design) v ON true
          LEFT JOIN specs s ON s.id = v.spec_id
          LEFT JOIN sales_order_lines l ON l.id = job_line_id(w.sales_order_line_id, w.split_from_wo_no)
          LEFT JOIN sales_orders so ON so.order_no = l.order_no
          WHERE w.wo_no = ${kitWoNo}
        `.pipe(Effect.flatMap(decodeKitRows), Effect.orDie);
        const kit = row!;
        const open = kit.status === "open" || kit.status === "in_progress";
        const components = (yield* decodeJsonComponentProgress(kit.components)).map(
          (c) =>
            new KitComponentProgress({
              ...c,
              shortQty: open
                ? round2(
                    Math.max(
                      componentsFor(kit.quantity, c.qtyPerKit) -
                        c.usedQty -
                        c.onHandQty -
                        c.toMakeQty -
                        c.onOrderQty,
                      0,
                    ),
                  )
                : 0,
            }),
        );
        const outstanding = Math.max(kit.quantity - kit.assembledQty, 0);
        const ready = components.reduce(
          (min, c) => Math.min(min, Math.floor(c.onHandQty / c.qtyPerKit + EPSILON)),
          outstanding,
        );
        const { steps, ...fields } = kit;
        return new KitProgress({
          ...fields,
          readyQty: ready,
          labourEach: round4(labourEach(steps, kit.quantity)),
          unratedMachines: unratedMachines(steps),
          components,
        });
      });

      const progress = Effect.fn("KitRepo.progress")(function* (woNo: number) {
        const [job] = yield* sql`
          SELECT w.wo_no AS "woNo", w.kit_wo_no AS "kitWoNo",
                 EXISTS (SELECT 1 FROM kit_job_components k WHERE k.kit_wo_no = w.wo_no) AS "isKit"
          FROM works_orders w WHERE w.wo_no = ${woNo}
        `.pipe(Effect.flatMap(decodeJobRefs), Effect.orDie);
        if (!job) return yield* new NotFound({ entity: "WorksOrder", key: String(woNo) });
        const kitWoNo = job.isKit ? job.woNo : job.kitWoNo;
        return kitWoNo === null ? null : yield* readKit(kitWoNo);
      });

      const orderKits = Effect.fn("KitRepo.orderKits")(function* (orderNo: number) {
        const jobs = yield* sql`
          SELECT w.wo_no AS "woNo"
          FROM works_orders w JOIN sales_order_lines l ON l.id = job_line_id(w.sales_order_line_id, w.split_from_wo_no)
          WHERE l.order_no = ${orderNo}
            AND EXISTS (SELECT 1 FROM kit_job_components k WHERE k.kit_wo_no = w.wo_no)
          ORDER BY l.line_no
        `.pipe(Effect.flatMap(decodeWoNos), Effect.orDie);
        return yield* Effect.forEach(jobs, (job) => readKit(job.woNo));
      });

      const assemble = Effect.fn("KitRepo.assemble")(function* (input: AssembleKitsInput) {
        yield* Effect.gen(function* () {
          if (input.idempotencyKey !== undefined) {
            // Serialise retries of one request; a repeat does nothing more.
            yield* sql`SELECT pg_advisory_xact_lock(hashtext(${`job_receipt:${input.idempotencyKey}`}))`;
            const existing = yield* sql`
              SELECT id FROM job_receipts WHERE idempotency_key = ${input.idempotencyKey}
            `.pipe(Effect.flatMap(decodeIds));
            if (existing[0]) return;
          }
          const [kit] = yield* sql`
            SELECT w.wo_no AS "woNo", w.part_id AS "partId", w.status,
                   w.quantity::float8 AS quantity,
                   EXISTS (SELECT 1 FROM kit_job_components k WHERE k.kit_wo_no = w.wo_no)
                     AS "isKit"
            FROM works_orders w WHERE w.wo_no = ${input.woNo}
            FOR UPDATE OF w
          `.pipe(Effect.flatMap(decodeLockedKits));
          if (!kit) return yield* new NotFound({ entity: "WorksOrder", key: String(input.woNo) });
          const kitState = (message: string) =>
            new InvalidState({ entity: "WorksOrder", key: String(kit.woNo), message });
          if (!kit.isKit) return yield* kitState("not a kit job");
          // Kits assembled before this call, counted once the lock is held: counted in the
          // locking statement, a crew that assembled while this waited would be missed and the
          // kit job would never complete.
          const [assembled] = yield* sql`
            SELECT coalesce(sum(quantity), 0)::float8 AS n FROM job_receipts WHERE wo_no = ${kit.woNo}
          `.pipe(Effect.flatMap(decodeCount));
          const assembledQty = assembled?.n ?? 0;
          if (kit.status === "complete" || kit.status === "cancelled") {
            return yield* kitState(`job is ${kit.status}`);
          }
          // Every booking names its operator (P5): for a crew, the one leading it.
          yield* references.check("crewLeadCode", "operator", input.crewLeadCode);
          const pallets = input.pallets ?? [{ quantity: input.quantity }];
          for (const [index, pallet] of pallets.entries()) {
            yield* references.check(
              `pallets[${index}].palletTypeCode`,
              "pallet_type",
              pallet.palletTypeCode,
            );
          }
          const total = pallets.reduce((sum, pallet) => sum + pallet.quantity, 0);
          if (Math.abs(total - input.quantity) > EPSILON) {
            return yield* new ValidationFailed({
              message: `pallet quantities add up to ${total}, not the quantity ${input.quantity}`,
            });
          }
          const createdBy = yield* actorId;
          const movedOn = input.assembledAt && businessDate(input.assembledAt);
          yield* requireOpenDay(sql, movedOn, "The assembly", {
            entity: "WorksOrder",
            key: String(kit.woNo),
          });

          // Issue each component from the pallets held for the kit.
          const needs = yield* sql`
            SELECT k.part_id AS "partId", p.part_no AS "partNo",
                   k.qty_per_kit::float8 AS "qtyPerKit"
            FROM kit_job_components k JOIN parts p ON p.id = k.part_id
            WHERE k.kit_wo_no = ${kit.woNo}
            ORDER BY k.seq
          `.pipe(Effect.flatMap(decodeNeeds));
          let componentCost = 0;
          for (const need of needs) {
            const quantity = round2(input.quantity * need.qtyPerKit);
            const held = yield* sql`
              SELECT pl.id, pl.quantity::float8 AS quantity
              FROM pallets pl
              WHERE pl.part_id = ${need.partId} AND pl.quantity > 0
                AND (pl.works_order_no = ${kit.woNo}
                     OR pl.works_order_no IN (SELECT cw.wo_no FROM works_orders cw
                                              WHERE cw.kit_wo_no = ${kit.woNo}
                                                AND cw.part_id = ${need.partId}))
              ORDER BY (pl.works_order_no = ${kit.woNo}) DESC, pl.created_at, pl.id
              FOR UPDATE OF pl
            `.pipe(Effect.flatMap(decodePallets));
            const available = held.reduce((sum, pallet) => sum + pallet.quantity, 0);
            if (available + EPSILON < quantity) {
              return yield* new InsufficientStock({
                partNo: need.partNo,
                requested: quantity,
                available: round2(available),
              });
            }
            let remaining = quantity;
            for (const pallet of held) {
              if (remaining <= EPSILON) break;
              const take = round2(Math.min(remaining, pallet.quantity));
              const taken = yield* ledger.take({
                type: "material_issue",
                palletId: pallet.id,
                quantity: take,
                reference: `WO ${kit.woNo} kit assembly`,
                movedOn,
              });
              yield* sql`
                INSERT INTO material_issues ${sql.insert({
                  wo_no: kit.woNo,
                  pallet_id: pallet.id,
                  part_id: need.partId,
                  quantity: take,
                  unit_cost: taken.unitCost,
                  created_by: createdBy,
                })}
              `;
              componentCost += take * taken.unitCost;
              remaining = round2(remaining - take);
            }
          }

          // The assembly steps, booked as a crew under its lead: kits done, not hours per
          // operator (P10).
          const operations = yield* sql`
            SELECT o.id, o.completed_at IS NOT NULL AS complete,
                   o.setup_minutes::float8 AS "setupMinutes", o.run_speed::float8 AS "runSpeed",
                   o.operators::float8 AS operators, m.labour_rate::float8 AS "labourRate"
            FROM job_operations o JOIN machines m ON m.code = o.machine_code
            WHERE o.wo_no = ${kit.woNo} AND o.outside_process_code IS NULL
            ORDER BY o.seq
            FOR UPDATE OF o
          `.pipe(Effect.flatMap(decodeOperations));
          const assembledAt = input.assembledAt ?? new Date();
          for (const operation of operations.filter((o) => !o.complete)) {
            yield* sql`
              INSERT INTO production_bookings ${sql.insert({
                job_operation_id: operation.id,
                good_qty: input.quantity,
                operator_code: input.crewLeadCode,
                crew_size: input.crewSize,
                booked_at: assembledAt,
                notes: input.notes ?? "",
                created_by: createdBy,
              })}
            `;
            yield* sql`
              UPDATE job_operations SET booked_qty = booked_qty + ${input.quantity}
              WHERE id = ${operation.id}
            `;
          }

          // The kits into stock, held for the kit line: components plus standard labour.
          const unitCost = round4(
            componentCost / input.quantity + labourEach(operations, kit.quantity),
          );
          const [receipt] = yield* sql`
            INSERT INTO job_receipts ${sql.insert({
              wo_no: kit.woNo,
              quantity: input.quantity,
              unit_cost: unitCost,
              received_at: assembledAt,
              operator_code: input.crewLeadCode,
              crew_size: input.crewSize,
              notes: input.notes ?? "",
              idempotency_key: input.idempotencyKey ?? null,
              created_by: createdBy,
            })}
            RETURNING id
          `.pipe(Effect.flatMap(decodeIds));
          const reference = receiptReference(kit.woNo, receipt!.id);
          const palletIds = yield* ledger.receiveMany(
            pallets.map((pallet) => ({
              type: "production_receipt" as const,
              partId: kit.partId,
              quantity: pallet.quantity,
              unitCost,
              worksOrderNo: kit.woNo,
              palletTypeCode: pallet.palletTypeCode ?? null,
              sourceJobReceiptId: receipt!.id,
              reference,
              movedOn,
            })),
          );
          // The empty pallets the kits went on come off stock (docs/empty-pallets.md).
          yield* useEmptyPallets(sql, ledger, palletIds, { reference, movedOn });
          if (assembledQty + input.quantity < kit.quantity - EPSILON) {
            yield* sql`
              UPDATE works_orders SET status = 'in_progress'
              WHERE wo_no = ${kit.woNo} AND status = 'open'
            `;
            return;
          }
          // Every kit is assembled: the steps and the job are done (its order line is left to
          // staff, as when any job's last operation is booked).
          yield* completeJob(sql, kit.woNo);
          yield* freeHeldComponents(sql, ledger, kit.woNo);
        }).pipe(
          sql.withTransaction,
          Effect.catchTag("SqlError", Effect.die),
          Effect.catchTag("SchemaError", Effect.die),
          Effect.catchTag("NotFound", (error) =>
            error.entity === "WorksOrder" ? Effect.fail(error) : Effect.die(error),
          ),
        );
        return yield* readKit(input.woNo);
      });

      return KitRepo.of({ specKit, setComponents, progress, orderKits, assemble });
    }),
  );
}
