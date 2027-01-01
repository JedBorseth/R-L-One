import {
  AlreadyExists,
  type CreateToolingInput,
  CurrentUser,
  InvalidState,
  type ListToolingNeedsQuery,
  type ListToolingQuery,
  type ListToolingRepairsQuery,
  NotFound,
  SPEC_SIZE_TOLERANCE_16THS,
  Tooling,
  ToolingGap,
  type ToolingKind,
  ToolingNeed,
  ToolingRepairNeed,
  type UpdateToolingInput,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { containsPattern } from "../customers/sqlHelpers.ts";
import { decodeRows, toColumns } from "../estimating/sqlSupport.ts";
import { checkDieType } from "./DieTypeRepo.ts";
import { lockToolingNumber } from "./toolingLines.ts";
import {
  NEED_LIVE,
  NEED_STATE,
  TOOL_ON_ORDER,
  TOOL_USES,
  VERSION_NAMES_TOOL,
} from "./toolingSql.ts";

/**
 * Decodes query rows with `schema`'s JSON codec: its repair flags come as JSON, with their
 * timestamps as ISO strings, so every timestamp column is selected as text too.
 */
const decodeJsonRows =
  <S extends Schema.Top & { readonly DecodingServices: never }>(schema: S) =>
  <E, R>(self: Effect.Effect<ReadonlyArray<unknown>, E, R>) =>
    self.pipe(
      Effect.orDie,
      Effect.flatMap(Schema.decodeUnknownEffect(Schema.toCodecJson(Schema.Array(schema)))),
      Effect.orDie,
    );

/** A repair flag `r` as `ToolingRepair` JSON. */
const REPAIR_JSON = `json_build_object(
  'id', r.id, 'note', r.note, 'flaggedAt', r.flagged_at,
  'flaggedBy', (SELECT u.name FROM auth_user u WHERE u.id = r.flagged_by),
  'repairedAt', r.repaired_at,
  'repairedBy', (SELECT u.name FROM auth_user u WHERE u.id = r.repaired_by),
  'repairedNote', r.repaired_note,
  'poNo', (SELECT rl.po_no FROM purchase_order_lines rl WHERE rl.id = r.po_line_id))`;

/**
 * A tooling PO line `tl` (on PO `tpo`): its home-currency value, and what customers are charged
 * for what it buys (the proposals it fills).
 */
export const TOOLING_LINE_COST = `round(purchase_value(tl.quantity, tl.price, tl.unit_code)
  * (1 - tl.discount_pct / 100) * coalesce(tpo.exchange_rate, 1), 2)`;
export const TOOLING_LINE_CHARGE = `(SELECT sum(cn.charge) FROM tooling_needs cn
  WHERE cn.po_line_id = tl.id)`;

const toolingColumns = {
  number: "number",
  description: "description",
  dieType: "die_type",
  colours: "colours",
  length16ths: "length_16ths",
  width16ths: "width_16ths",
  numberUp: "number_up",
  maker: "maker",
  location: "location",
  condition: "condition",
  conditionNote: "condition_note",
};

/** How staff call a kind of tool, in errors. */
const entityOf = (kind: ToolingKind) => (kind === "die" ? "Die" : "Printing plate");

/**
 * The tooling register: cutting dies and printing plates, where they are and their condition.
 */
export class ToolingRepo extends Context.Service<
  ToolingRepo,
  {
    readonly list: (query: ListToolingQuery) => Effect.Effect<ReadonlyArray<Tooling>>;
    readonly get: (id: number) => Effect.Effect<Tooling, NotFound>;
    readonly create: (
      input: CreateToolingInput,
    ) => Effect.Effect<Tooling, AlreadyExists | ValidationFailed>;
    readonly update: (
      input: UpdateToolingInput,
    ) => Effect.Effect<Tooling, NotFound | AlreadyExists | InvalidState | ValidationFailed>;
    readonly retire: (input: {
      readonly id: number;
      readonly note?: string;
    }) => Effect.Effect<Tooling, NotFound>;
    readonly linkSpec: (input: {
      readonly id: number;
      readonly specNo: string;
      readonly linked: boolean;
    }) => Effect.Effect<Tooling, NotFound | InvalidState>;
    readonly listNeeds: (query: ListToolingNeedsQuery) => Effect.Effect<ReadonlyArray<ToolingNeed>>;
    readonly dismissNeed: (input: {
      readonly id: number;
      readonly note?: string;
    }) => Effect.Effect<ToolingNeed, NotFound | InvalidState, CurrentUser>;
    readonly restoreNeed: (id: number) => Effect.Effect<ToolingNeed, NotFound>;
    readonly flagRepair: (input: {
      readonly id: number;
      readonly note: string;
    }) => Effect.Effect<Tooling, NotFound | InvalidState, CurrentUser>;
    readonly markRepaired: (input: {
      readonly id: number;
      readonly note?: string;
    }) => Effect.Effect<Tooling, NotFound | InvalidState, CurrentUser>;
    readonly listRepairs: (
      query: ListToolingRepairsQuery,
    ) => Effect.Effect<ReadonlyArray<ToolingRepairNeed>>;
    readonly listGaps: (kind: ToolingKind) => Effect.Effect<ReadonlyArray<ToolingGap>>;
  }
>()("rl-one/tooling/ToolingRepo") {
  static readonly layer = Layer.effect(
    ToolingRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const decodeTooling = decodeJsonRows(Tooling);
      const decodeIds = decodeRows(Schema.Struct({ id: Schema.Int }));

      const transaction = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        sql.withTransaction(effect).pipe(Effect.catchTag("SqlError", Effect.die));

      // Whether spec version `v` names tool `t`: its die or plate reference, trimmed and
      // matched case-insensitively.
      const names = sql.literal(VERSION_NAMES_TOOL);

      // The specs whose current version names the tool, and when a job last ran with it.
      const toolingSelect = sql`
        SELECT t.id, t.kind, t.number, t.description, t.die_type AS "dieType",
               (SELECT d.name FROM die_types d WHERE d.code = t.die_type) AS "dieTypeName",
               t.colours,
               t.length_16ths AS "length16ths", t.width_16ths AS "width16ths",
               t.number_up AS "numberUp", t.maker, t.location, t.condition,
               t.condition_note AS "conditionNote", to_char(t.retired_on, 'YYYY-MM-DD') AS "retiredOn",
               to_json(t.updated_at) AS "updatedAt",
               COALESCE(u.spec_nos, '{}') AS "specNos",
               COALESCE(u.specs, '[]'::json) AS specs,
               to_char(j.last_used, 'YYYY-MM-DD') AS "lastUsedOn",
               j.jobs_run AS "jobsRun",
               COALESCE(pu.purchases, '[]'::json) AS purchases,
               pu.cost::float8 AS cost, pu.charge::float8 AS charge,
               (SELECT count(*)::int FROM attachments f WHERE f.tooling_id = t.id) AS "fileCount",
               (SELECT ${sql.literal(REPAIR_JSON)} FROM tooling_repairs r
                WHERE r.tooling_id = t.id AND r.repaired_at IS NULL) AS repair,
               coalesce((SELECT json_agg(${sql.literal(REPAIR_JSON)}
                                         ORDER BY r.flagged_at DESC, r.id DESC)
                         FROM tooling_repairs r WHERE r.tooling_id = t.id), '[]'::json) AS repairs
        FROM tooling t
        LEFT JOIN LATERAL (
          SELECT array_agg(s.item_no ORDER BY s.id DESC) AS spec_nos,
                 json_agg(json_build_object(
                   'specNo', s.item_no, 'customerCode', s.customer_code,
                   'customerName', c.name, 'styleNo', st.style_no,
                   'grade', coalesce(m.grade, bm.grade)
                 ) ORDER BY s.id DESC) AS specs
          FROM specs s
          JOIN spec_versions v ON v.spec_id = s.id AND v.version_no = s.latest_version
          JOIN customers c ON c.code = s.customer_code
          LEFT JOIN styles st ON st.id = v.style_id
          LEFT JOIN supplier_materials sm ON sm.id = v.supplier_material_id
          LEFT JOIN materials m ON m.id = sm.material_id
          LEFT JOIN parts bp ON bp.id = v.stock_board_part_id
          LEFT JOIN materials bm ON bm.id = bp.material_id
          WHERE NOT s.archived AND ${names}
        ) u ON true
        LEFT JOIN LATERAL (
          SELECT max(ran.at)::date AS last_used, count(ran.at)::int AS jobs_run
          FROM works_orders w
          JOIN parts p ON p.id = w.part_id
          JOIN LATERAL job_design(p.spec_version_id, w.kept_design) v ON true
          CROSS JOIN LATERAL (
            SELECT coalesce(
              (SELECT max(b.booked_at) FROM job_operations o
               JOIN production_bookings b ON b.job_operation_id = o.id
               WHERE o.wo_no = w.wo_no),
              w.completed_at
            ) AS at
          ) ran
          WHERE w.status <> 'cancelled' AND ${names}
        ) j ON true
        LEFT JOIN LATERAL (
          SELECT json_agg(json_build_object(
                   'poNo', x.po_no, 'lineNo', x.line_no, 'supplierCode', x.supplier_code,
                   'supplierName', x.supplier_name, 'orderDate', x.order_date,
                   'status', x.status, 'cost', x.cost, 'charge', x.charge,
                   'repair', x.repair, 'matches', x.matches, 'checkNote', x.check_note,
                   'checkedAt', x.checked_at, 'checkedBy', x.checked_by
                 ) ORDER BY x.po_no DESC, x.line_no) AS purchases,
                 sum(x.cost) FILTER (WHERE x.status <> 'cancelled') AS cost,
                 sum(x.charge) FILTER (WHERE x.status <> 'cancelled') AS charge
          FROM (
            SELECT tl.po_no, tl.line_no, tpo.supplier_code, ts.name AS supplier_name,
                   tpo.order_date::text AS order_date, tl.status,
                   ${sql.literal(TOOLING_LINE_COST)}::float8 AS cost,
                   ${sql.literal(TOOLING_LINE_CHARGE)}::float8 AS charge,
                   tl.tooling_repair AS repair, tl.tooling_matches AS matches,
                   tl.tooling_check_note AS check_note, tl.tooling_checked_at AS checked_at,
                   (SELECT cu.name FROM auth_user cu WHERE cu.id = tl.tooling_checked_by)
                     AS checked_by
            FROM purchase_order_lines tl
            JOIN purchase_orders tpo ON tpo.po_no = tl.po_no
            JOIN suppliers ts ON ts.code = tpo.supplier_code
            WHERE tl.tooling_id = t.id
          ) x
        ) pu ON true
      `;

      /** `column` within the size tolerance of `size`. */
      const near = (column: string, size: number) =>
        sql`${sql.literal(column)} BETWEEN ${size - SPEC_SIZE_TOLERANCE_16THS}::int
                                       AND ${size + SPEC_SIZE_TOLERANCE_16THS}::int`;
      const eitherWay = (across: string, along: string, a: number, b: number) =>
        sql`((${near(across, a)} AND ${near(along, b)})
             OR (${near(across, b)} AND ${near(along, a)}))`;

      /** Tools of about this size, or used by an item of about it (`ListToolingQuery.size16ths`). */
      const ofSize = ([a = 0, b = 0, depth]: ReadonlyArray<number>) => sql`(
        ${depth === undefined ? eitherWay("t.width_16ths", "t.length_16ths", a, b) : sql`false`}
        OR EXISTS (
          SELECT 1 FROM specs s
          JOIN spec_versions v ON v.spec_id = s.id AND v.version_no = s.latest_version
          WHERE NOT s.archived AND ${names}
            AND ${eitherWay("v.length_16ths", "v.width_16ths", a, b)}
            AND ${depth === undefined ? sql`true` : near("v.depth_16ths", depth)}
        ))`;

      const list = Effect.fn("ToolingRepo.list")(function* (query: ListToolingQuery) {
        const search = query.search?.trim();
        const like = containsPattern(search ?? "");
        const where = sql.and([
          query.kind === undefined ? sql`true` : sql`t.kind = ${query.kind}`,
          query.condition === undefined ? sql`true` : sql`t.condition = ${query.condition}`,
          query.includeRetired || query.condition === "retired"
            ? sql`true`
            : sql`t.condition <> 'retired'`,
          !search
            ? sql`true`
            : sql`(t.number ILIKE ${like} OR t.description ILIKE ${like}
                   OR t.location ILIKE ${like} OR t.maker ILIKE ${like}
                   OR t.condition_note ILIKE ${like}
                   -- Or the items made with it: by item number, or whose they are.
                   OR EXISTS (
                     SELECT 1 FROM specs s
                     JOIN spec_versions v ON v.spec_id = s.id AND v.version_no = s.latest_version
                     JOIN customers c ON c.code = s.customer_code
                     WHERE NOT s.archived AND ${names}
                       AND (s.item_no ILIKE ${like} OR c.code ILIKE ${like} OR c.name ILIKE ${like})
                   ))`,
          query.specNo === undefined
            ? sql`true`
            : sql`EXISTS (
                SELECT 1 FROM specs s
                JOIN spec_versions v ON v.spec_id = s.id AND v.version_no = s.latest_version
                WHERE s.item_no = upper(${query.specNo}) AND ${names}
              )`,
          query.needsRepair === undefined
            ? sql`true`
            : sql`${query.needsRepair ? sql`` : sql`NOT`} EXISTS (
                SELECT 1 FROM tooling_repairs r
                WHERE r.tooling_id = t.id AND r.repaired_at IS NULL
              )`,
          query.size16ths === undefined ? sql`true` : ofSize(query.size16ths),
          query.unusedMonths === undefined
            ? sql`true`
            : sql`(coalesce(j.last_used, t.created_at::date)
                     < (now() - make_interval(months => ${query.unusedMonths}::int))::date
                   AND NOT EXISTS (SELECT 1 FROM ${sql.literal(TOOL_USES)} needed))`,
        ]);
        return yield* decodeTooling(
          sql`${toolingSelect} WHERE ${where} ORDER BY t.kind, upper(t.number), t.id DESC`,
        );
      });

      const get = Effect.fn("ToolingRepo.get")(function* (id: number) {
        const [tool] = yield* decodeTooling(sql`${toolingSelect} WHERE t.id = ${id}`);
        if (!tool) return yield* new NotFound({ entity: "Tooling", key: String(id) });
        return tool;
      });

      /** Dies have a type and no colours; plates the other way round. */
      const checkKindFields = (
        kind: ToolingKind,
        fields: { readonly dieType?: string | null; readonly colours?: ReadonlyArray<string> },
      ) => {
        if (kind === "plate" && fields.dieType) {
          return Effect.fail(
            new ValidationFailed({ message: "A printing plate has no die type." }),
          );
        }
        if (kind === "die" && fields.colours && fields.colours.length > 0) {
          return Effect.fail(new ValidationFailed({ message: "A die has no colours." }));
        }
        return Effect.void;
      };

      const numberInUse = (kind: ToolingKind, number: string, exceptId: number) =>
        sql`
          SELECT 1 FROM tooling
          WHERE kind = ${kind} AND upper(number) = upper(${number})
            AND condition <> 'retired' AND id <> ${exceptId}
        `.pipe(
          Effect.map((rows) => rows.length > 0),
          Effect.orDie,
        );

      const row = (input: Partial<Record<keyof typeof toolingColumns, unknown>>) => {
        const out = toColumns(input, toolingColumns);
        if (Array.isArray(input.colours)) {
          out.colours = input.colours.map((c: string) => c.trim()).filter((c) => c !== "");
        }
        for (const key of ["description", "maker", "location", "condition_note"]) {
          if (typeof out[key] === "string") out[key] = (out[key] as string).trim();
        }
        return out;
      };

      const create = Effect.fn("ToolingRepo.create")(function* (input: CreateToolingInput) {
        yield* checkKindFields(input.kind, input);
        yield* checkDieType(sql, input.dieType);
        return yield* transaction(
          Effect.gen(function* () {
            yield* lockToolingNumber(sql, input.kind, input.number);
            if (yield* numberInUse(input.kind, input.number, 0)) {
              return yield* new AlreadyExists({ entity: entityOf(input.kind), key: input.number });
            }
            const [created] = yield* decodeIds(sql`
              INSERT INTO tooling ${sql.insert({ kind: input.kind, ...row(input) })} RETURNING id
            `);
            return created!.id;
          }),
        ).pipe(Effect.flatMap((id) => get(id).pipe(Effect.orDie)));
      });

      const update = Effect.fn("ToolingRepo.update")(function* (input: UpdateToolingInput) {
        const before = yield* get(input.id);
        yield* checkKindFields(before.kind, input);
        yield* checkDieType(sql, input.dieType, before.dieType);
        yield* transaction(
          Effect.gen(function* () {
            // Read again once locked: a colleague's change may have landed meanwhile.
            yield* sql`SELECT id FROM tooling WHERE id = ${input.id} FOR UPDATE`.pipe(Effect.orDie);
            const current = yield* get(input.id);
            if (
              input.seenUpdatedAt !== undefined &&
              input.seenUpdatedAt.getTime() !== current.updatedAt.getTime()
            ) {
              return yield* new InvalidState({
                entity: entityOf(current.kind),
                key: current.number,
                message:
                  current.condition === "retired"
                    ? "Someone retired it after you opened this, so your change was not saved"
                    : "Someone changed it after you opened this, so yours was not saved; note what you typed, close this and make your change again",
              });
            }
            const reinstating = current.condition === "retired" && input.condition !== undefined;
            const renaming = input.number !== undefined && input.number !== current.number;
            const inUse = current.condition !== "retired" || reinstating;
            if (inUse && (renaming || reinstating)) {
              const number = input.number ?? current.number;
              yield* lockToolingNumber(sql, current.kind, number);
              if (yield* numberInUse(current.kind, number, current.id)) {
                return yield* new AlreadyExists({ entity: entityOf(current.kind), key: number });
              }
            }
            const patch: Record<string, unknown> = row(input);
            if (reinstating) patch.retired_on = null;
            if (Object.keys(patch).length === 0) return;
            yield* sql`
              UPDATE tooling SET ${sql.update({ ...patch, updated_at: new Date() })}
              WHERE id = ${input.id}
            `.pipe(Effect.orDie);
          }),
        );
        return yield* get(input.id);
      });

      const retire = Effect.fn("ToolingRepo.retire")(function* (input: {
        readonly id: number;
        readonly note?: string;
      }) {
        const current = yield* get(input.id);
        if (current.condition !== "retired") {
          yield* sql`
            UPDATE tooling
            SET condition = 'retired', retired_on = current_date, updated_at = now(),
                condition_note = ${input.note === undefined ? current.conditionNote : input.note.trim()}
            WHERE id = ${input.id}
          `.pipe(Effect.orDie);
          // A retired tool needs no repair.
          const user = yield* Effect.serviceOption(CurrentUser);
          yield* sql`
            UPDATE tooling_repairs
            SET repaired_at = now(), repaired_note = 'Retired',
                repaired_by = ${user._tag === "Some" ? user.value.id : null}
            WHERE tooling_id = ${input.id} AND repaired_at IS NULL
          `.pipe(Effect.orDie);
        } else if (input.note !== undefined) {
          yield* sql`
            UPDATE tooling SET condition_note = ${input.note.trim()}, updated_at = now()
            WHERE id = ${input.id}
          `.pipe(Effect.orDie);
        }
        return yield* get(input.id);
      });

      const decodeSpecIds = decodeRows(
        Schema.Struct({ id: Schema.Int, ref: Schema.String, versionNo: Schema.Int }),
      );

      const linkSpec = Effect.fn("ToolingRepo.linkSpec")(function* (input: {
        readonly id: number;
        readonly specNo: string;
        readonly linked: boolean;
      }) {
        const tool = yield* get(input.id);
        const ref = sql.literal(tool.kind === "die" ? "die_ref" : "print_ref");
        const [spec] = yield* decodeSpecIds(sql`
          SELECT v.id, coalesce(v.${ref}, '') AS ref, v.version_no AS "versionNo"
          FROM specs s
          JOIN spec_versions v ON v.spec_id = s.id AND v.version_no = s.latest_version
          WHERE s.item_no = upper(${input.specNo.trim()})
        `);
        if (!spec) return yield* new NotFound({ entity: "Item", key: input.specNo });
        const alreadyNamed = spec.ref.trim().toUpperCase() === tool.number.toUpperCase();
        if (input.linked) {
          if (tool.condition === "retired") {
            return yield* new InvalidState({
              entity: "Tooling",
              key: tool.number,
              message: `${tool.number} is retired: put it back in use before naming it on an item`,
            });
          }
          if (!alreadyNamed) {
            yield* sql`
              UPDATE spec_versions SET ${ref} = ${tool.number}, updated_at = now()
              WHERE id = ${spec.id}
            `.pipe(Effect.orDie);
          }
        } else if (alreadyNamed) {
          yield* sql`
            UPDATE spec_versions SET ${ref} = '', updated_at = now() WHERE id = ${spec.id}
          `.pipe(Effect.orDie);
        }
        return yield* get(input.id).pipe(Effect.orDie);
      });

      const decodeNeeds = decodeRows(ToolingNeed);
      const needSelect = sql`
        SELECT n.id, n.kind, ${sql.literal(NEED_STATE)} AS state, s.item_no AS "specNo",
               v.description AS "itemDescription", s.customer_code AS "customerCode",
               c.name AS "customerName", n.sales_order_no AS "salesOrderNo",
               q.quote_no AS "quoteNo", q.reference AS "quoteReference", n.colours,
               CASE WHEN n.kind = 'die' THEN v.die_ref ELSE '' END AS "dieNumber",
               n.charge::float8 AS charge,
               sug.supplier_code AS "suggestedSupplierCode",
               sug.supplier_name AS "suggestedSupplierName",
               nl.po_no AS "poNo", nl.id AS "poLineId",
               nl.due_on::text AS "poDueOn",
               coalesce(npo.printed_at,
                        (SELECT min(ps.sent_at) FROM purchase_order_sends ps
                         WHERE ps.po_no = npo.po_no)) AS "poSentAt",
               n.created_at AS "createdAt", n.dismissed_at AS "dismissedAt",
               (SELECT u.name FROM auth_user u WHERE u.id = n.dismissed_by) AS "dismissedBy",
               n.dismiss_note AS "dismissNote"
        FROM tooling_needs n
        JOIN specs s ON s.id = n.spec_id
        JOIN spec_versions v ON v.spec_id = s.id AND v.version_no = s.latest_version
        JOIN customers c ON c.code = s.customer_code
        LEFT JOIN quotes q ON q.id = n.quote_id
        LEFT JOIN purchase_order_lines nl ON nl.id = n.po_line_id AND nl.status <> 'cancelled'
        LEFT JOIN purchase_orders npo ON npo.po_no = nl.po_no
        LEFT JOIN LATERAL (
          SELECT su.code AS supplier_code, su.name AS supplier_name
          FROM purchase_order_lines tl
          JOIN purchase_orders tpo ON tpo.po_no = tl.po_no
          JOIN suppliers su ON su.code = tpo.supplier_code AND NOT su.inactive
          WHERE tl.tooling_kind = n.kind AND tl.status <> 'cancelled'
          ORDER BY (n.spec_id = ANY (tl.tooling_spec_ids)) DESC, tpo.order_date DESC,
                   tl.id DESC
          LIMIT 1
        ) sug ON true
      `;

      const getNeed = Effect.fn("ToolingRepo.getNeed")(function* (id: number) {
        const [need] = yield* decodeNeeds(sql`${needSelect} WHERE n.id = ${id}`);
        if (!need) return yield* new NotFound({ entity: "ToolingNeed", key: String(id) });
        return need;
      });

      const listNeeds = Effect.fn("ToolingRepo.listNeeds")(function* (
        query: ListToolingNeedsQuery,
      ) {
        const where = sql.and([
          sql`${sql.literal(NEED_STATE)} = ${query.state ?? "to_order"}`,
          sql.literal(NEED_LIVE),
          query.specNo === undefined ? sql`true` : sql`s.item_no = ${query.specNo}`,
          query.salesOrderNo === undefined
            ? sql`true`
            : sql`n.sales_order_no = ${query.salesOrderNo}`,
        ]);
        return yield* decodeNeeds(
          sql`${needSelect} WHERE ${where} ORDER BY n.created_at DESC, n.id DESC LIMIT 500`,
        );
      });

      const dismissNeed = Effect.fn("ToolingRepo.dismissNeed")(function* (input: {
        readonly id: number;
        readonly note?: string;
      }) {
        const user = yield* CurrentUser;
        const need = yield* getNeed(input.id);
        if (need.state === "ordered") {
          return yield* new InvalidState({
            entity: "ToolingNeed",
            key: String(input.id),
            message: `It is on PO ${need.poNo}: cancel that line to stop buying it`,
          });
        }
        yield* sql`
          UPDATE tooling_needs
          SET dismissed_at = coalesce(dismissed_at, now()),
              dismissed_by = coalesce(dismissed_by, ${user.id}),
              dismiss_note = ${(input.note ?? "").trim().slice(0, 500)}
          WHERE id = ${input.id}
        `.pipe(Effect.orDie);
        return yield* getNeed(input.id).pipe(Effect.orDie);
      });

      const restoreNeed = Effect.fn("ToolingRepo.restoreNeed")(function* (id: number) {
        yield* getNeed(id);
        yield* sql`
          UPDATE tooling_needs
          SET dismissed_at = NULL, dismissed_by = NULL, dismiss_note = ''
          WHERE id = ${id}
        `.pipe(Effect.orDie);
        return yield* getNeed(id).pipe(Effect.orDie);
      });

      const flagRepair = Effect.fn("ToolingRepo.flagRepair")(function* (input: {
        readonly id: number;
        readonly note: string;
      }) {
        const user = yield* CurrentUser;
        const tool = yield* get(input.id);
        if (tool.condition === "retired") {
          return yield* new InvalidState({
            entity: "Tooling",
            key: tool.number,
            message: `${tool.number} is retired: put it back in use before flagging it for repair`,
          });
        }
        const note = input.note.trim().slice(0, 500);
        yield* tool.repair === null
          ? sql`
              INSERT INTO tooling_repairs ${sql.insert({
                tooling_id: tool.id,
                note,
                flagged_by: user.id,
              })}
              ON CONFLICT (tooling_id) WHERE repaired_at IS NULL
              DO UPDATE SET note = EXCLUDED.note
            `.pipe(Effect.orDie)
          : sql`
              UPDATE tooling_repairs SET note = ${note}
              WHERE tooling_id = ${tool.id} AND repaired_at IS NULL
            `.pipe(Effect.orDie);
        return yield* get(input.id).pipe(Effect.orDie);
      });

      const markRepaired = Effect.fn("ToolingRepo.markRepaired")(function* (input: {
        readonly id: number;
        readonly note?: string;
      }) {
        const user = yield* CurrentUser;
        const tool = yield* get(input.id);
        if (tool.repair === null) {
          return yield* new InvalidState({
            entity: "Tooling",
            key: tool.number,
            message: `${tool.number} is not flagged as needing repair`,
          });
        }
        yield* sql`
          UPDATE tooling_repairs
          SET repaired_at = now(), repaired_by = ${user.id},
              repaired_note = ${(input.note ?? "").trim().slice(0, 500)}
          WHERE tooling_id = ${tool.id} AND repaired_at IS NULL
        `.pipe(Effect.orDie);
        return yield* get(input.id).pipe(Effect.orDie);
      });

      const decodeRepairNeeds = decodeJsonRows(ToolingRepairNeed);

      const decodeGaps = decodeRows(ToolingGap);
      const listGaps = Effect.fn("ToolingRepo.listGaps")(function* (kind: ToolingKind) {
        const ref = sql.literal(kind === "die" ? "btrim(v.die_ref)" : "btrim(v.print_ref)");
        return yield* sql`
          SELECT min(${ref}) AS number, array_agg(s.item_no ORDER BY s.item_no) AS "specNos"
          FROM specs s
          JOIN spec_versions v ON v.spec_id = s.id AND v.version_no = s.latest_version
          WHERE NOT s.archived AND ${ref} <> ''
            AND NOT EXISTS (SELECT 1 FROM tooling t
                            WHERE (t.kind = 'die') = ${kind === "die"}
                              AND upper(t.number) = upper(${ref}))
          GROUP BY upper(${ref})
          ORDER BY count(*) DESC, upper(${ref})
        `.pipe(decodeGaps);
      });

      const listRepairs = Effect.fn("ToolingRepo.listRepairs")(function* (
        query: ListToolingRepairsQuery,
      ) {
        const useWhere = sql.and([
          query.salesOrderNo === undefined
            ? sql`true`
            : sql`u.sales_order_no = ${query.salesOrderNo}`,
          query.woNo === undefined ? sql`true` : sql`u.wo_no = ${query.woNo}`,
        ]);
        return yield* decodeRepairNeeds(sql`
          SELECT t.id AS "toolingId", t.kind, t.number, t.description,
                 ${sql.literal(REPAIR_JSON)} AS repair,
                 us.uses, po.po_no AS "poNo", po.due_on AS "poDueOn",
                 po.sent_at AS "poSentAt",
                 sug.code AS "suggestedSupplierCode", sug.name AS "suggestedSupplierName"
          FROM tooling t
          JOIN tooling_repairs r ON r.tooling_id = t.id AND r.repaired_at IS NULL
          CROSS JOIN LATERAL (
            SELECT json_agg(json_build_object(
                     'salesOrderNo', u.sales_order_no, 'lineNo', u.line_no, 'woNo', u.wo_no,
                     'specNo', u.spec_no, 'customerCode', u.customer_code,
                     'customerName', u.customer_name, 'dueOn', u.due_on::text)
                   ORDER BY u.due_on NULLS LAST, u.sales_order_no, u.line_no, u.wo_no) AS uses,
                   min(u.due_on) AS first_due
            FROM ${sql.literal(TOOL_USES)} u
            WHERE ${useWhere}
          ) us
          LEFT JOIN LATERAL (
            SELECT rl.po_no, rl.due_on::text AS due_on,
                   to_json(coalesce(rpo.printed_at,
                                    (SELECT min(ps.sent_at) FROM purchase_order_sends ps
                                     WHERE ps.po_no = rpo.po_no))) #>> '{}' AS sent_at
            FROM purchase_order_lines rl
            JOIN purchase_orders rpo ON rpo.po_no = rl.po_no
            WHERE rl.tooling_id = t.id AND rl.status IN ('open', 'part_received')
            ORDER BY rl.id DESC
            LIMIT 1
          ) po ON true
          LEFT JOIN LATERAL (
            SELECT su.code, su.name
            FROM purchase_order_lines tl
            JOIN purchase_orders tpo ON tpo.po_no = tl.po_no
            JOIN suppliers su ON su.code = tpo.supplier_code AND NOT su.inactive
            WHERE tl.tooling_id = t.id AND tl.status <> 'cancelled'
            ORDER BY tpo.order_date DESC, tl.id DESC
            LIMIT 1
          ) sug ON true
          WHERE us.uses IS NOT NULL
          ORDER BY ${sql.literal(TOOL_ON_ORDER)}, us.first_due NULLS LAST, upper(t.number)
        `);
      });

      return ToolingRepo.of({
        list,
        get,
        create,
        update,
        retire,
        linkSpec,
        listNeeds,
        dismissNeed,
        restoreNeed,
        flagRepair,
        markRepaired,
        listRepairs,
        listGaps,
      });
    }),
  );
}
