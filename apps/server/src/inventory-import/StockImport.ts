/**
 * Loads the accounting system's stock list into RL One (docs/inventory-import.md).
 *
 * The list's quantity and cost win: each entry's part is made to hold exactly that, through
 * the stock ledger. An entry is tied to its part in `stock_import_items`, so a later list
 * changes what the earlier one loaded and never adds to it, and an entry gone from the list is
 * emptied. Stock that staff have moved since the last load is left alone and reported.
 */
import { CurrentUser, staffUserWithRoles } from "@rl-one/domain";
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { StockLedger } from "../shared/StockLedger.ts";
import { newBoardPartNo, rollPartNo } from "../stock/StockRepo.ts";
import type { StockList, StockListItem, StockTarget } from "./StockList.ts";

/** The `auth_user` the import writes `created_by` as. It has no sign-in. */
export const STOCK_IMPORT_USER = {
  id: "inventory-import",
  name: "Inventory import",
  email: "inventory-import@rlpackaging.ca",
} as const;

export class StockImportError extends Schema.TaggedError<StockImportError>()("StockImportError", {
  message: Schema.String,
}) {}

export interface StockImportOptions {
  readonly list: StockList;
  readonly dryRun: boolean;
  /** Set the list's quantity even where staff have moved stock since the last load. */
  readonly overwriteMoved?: boolean;
}

export type StockImportOutcome =
  /** The part's stock now is what the list says; it was not before. */
  | "set"
  /** It already was. */
  | "unchanged"
  /** Loaded before and no longer on the list, or its stock is on another part now. */
  | "emptied"
  /** RL One lacks something it needs first: `detail` says what. */
  | "waiting"
  /** Staff moved the part's stock since the last load: left as it is. */
  | "moved since"
  /** More is allocated to jobs than the list says there is: left as it is. */
  | "held for jobs";

export interface StockImportLine {
  /** The list's number; for an emptied part, the numbers it was loaded from. */
  readonly no: string;
  readonly description: string;
  readonly outcome: StockImportOutcome;
  readonly partNo: string;
  readonly madePart: boolean;
  /** The part's stock before and after: of all its entries, when several share it. */
  readonly before: number;
  readonly after: number;
  /** What this entry is worth on the list. */
  readonly value: number;
  readonly detail: string;
}

/** What was done with the accounts on the list. */
export interface StockImportAccounts {
  /** Items whose own accounts were kept. */
  readonly kept: number;
  /** Revenue accounts on the list that are no income account in RL One: not kept. */
  readonly unknownIncome: ReadonlyArray<string>;
  /** Entries on the same part with other accounts than the first of them, whose are kept. */
  readonly clashes: ReadonlyArray<string>;
  /** Items with an account that is not the one their style (or kind of stock) has in Setup. */
  readonly differs: ReadonlyArray<{
    readonly no: string;
    readonly partNo: string;
    readonly detail: string;
  }>;
}

export interface StockImportReport {
  readonly dryRun: boolean;
  readonly lines: ReadonlyArray<StockImportLine>;
  /** Board grades added because RL One had none of that name. They have no price. */
  readonly newGrades: ReadonlyArray<string>;
  /** Null when the list has no accounts. */
  readonly accounts: StockImportAccounts | null;
}

/** Rolls the load back once it has been worked out in full. */
class DryRun extends Data.TaggedError("DryRun")<{ readonly report: StockImportReport }> {}

const PartRow = Schema.Struct({
  id: Schema.Int,
  partNo: Schema.String,
  kind: Schema.String,
  grade: Schema.NullOr(Schema.String),
  width16ths: Schema.NullOr(Schema.Int),
  length16ths: Schema.NullOr(Schema.Int),
  isTrim: Schema.Boolean,
  rollGrade: Schema.NullOr(Schema.String),
  rollWidthIn: Schema.NullOr(Schema.Number),
});
const ItemRow = Schema.Struct({ itemNo: Schema.String, partId: Schema.Int });
const LinkRow = Schema.Struct({
  no: Schema.String,
  partId: Schema.Int,
  quantity: Schema.Number,
  description: Schema.String,
});
type Link = typeof LinkRow.Type;
const LotRow = Schema.Struct({
  id: Schema.Int,
  partId: Schema.Int,
  quantity: Schema.Number,
  unitCost: Schema.Number,
  held: Schema.Boolean,
});
type Lot = typeof LotRow.Type;
const GradeRow = Schema.Struct({ id: Schema.Int, grade: Schema.String });
const RollGradeRow = Schema.Struct({ code: Schema.String, lbPerMsf: Schema.Number });
const CodeRow = Schema.Struct({ kind: Schema.String, code: Schema.String });
const AccountsRow = Schema.Struct({
  partId: Schema.Int,
  specId: Schema.NullOr(Schema.Int),
  ownIncome: Schema.NullOr(Schema.String),
  ownAsset: Schema.String,
  ownCost: Schema.String,
  ruleIncome: Schema.NullOr(Schema.String),
  ruleAsset: Schema.String,
  ruleCost: Schema.String,
});
const MadeRow = Schema.Struct({ id: Schema.Int, partNo: Schema.String });
const decode =
  <S extends Schema.Top & { readonly DecodingServices: never }>(schema: S) =>
  (rows: unknown) =>
    Schema.decodeUnknownEffect(Schema.Array(schema))(rows).pipe(Effect.orDie);

const round2 = (n: number) => Math.round(n * 100) / 100;
/** Quantities are kept to the hundredth, costs to 8 decimals. */
const sameQuantity = (a: number, b: number) => Math.abs(a - b) < 0.005;
const sameCost = (a: number, b: number) => Math.abs(a - b) < 0.000_000_01;
const sum = (values: ReadonlyArray<number>) => round2(values.reduce((a, b) => a + b, 0));

/** A roll as the database keeps it: its width to a thousandth of an inch. */
const rollKey = (grade: string, widthIn: number) => `${grade.toLowerCase()} ${widthIn.toFixed(3)}`;

/** The cost of one unit over entries that share a part; null when none has a cost. */
const costOver = (items: ReadonlyArray<StockListItem>) => {
  const costed = items.filter((i) => i.unitCost !== null);
  if (costed.length === 0) return null;
  const quantity = costed.reduce((n, i) => n + i.quantity, 0);
  const cost =
    quantity === 0
      ? costed[0]!.unitCost!
      : costed.reduce((n, i) => n + i.quantity * i.unitCost!, 0) / quantity;
  return Math.round(cost * 1e8) / 1e8;
};

const mmddyy = (iso: string) => `${iso.slice(5, 7)}/${iso.slice(8, 10)}/${iso.slice(2, 4)}`;

/** A part an entry is: one RL One has, or one to be made (no `id` until it is). */
interface Part {
  id: number | null;
  readonly partNo: string;
  /** The columns of a part to be made; `grade` names its board grade. */
  readonly make?: { readonly grade?: string; readonly columns: Record<string, unknown> };
}
interface Resolved {
  readonly part: Part;
  readonly note: string;
}
interface Waiting {
  readonly waiting: string;
}

/** What is to happen to one part: worked out for every part before any stock changes. */
interface Plan {
  readonly part: Part;
  /** The list's entries that are this part. None: it was loaded before and is to be emptied. */
  readonly entries: Array<{ readonly item: StockListItem; readonly note: string }>;
  readonly before: ReadonlyArray<Link>;
  readonly lots: ReadonlyArray<Lot>;
  readonly onHand: number;
  readonly quantity: number;
  readonly unitCost: number | null;
  /** Why its stock is left as it is. */
  blocked: { readonly outcome: "moved since" | "held for jobs"; readonly detail: string } | null;
}

/** What each pallet of a part gives up or is revalued to, and what goes on a new one. */
const palletChanges = (plan: Plan) => {
  const { unitCost } = plan;
  let left = plan.quantity;
  const lots = plan.lots.map((lot) => {
    const keep = Math.min(lot.quantity, left);
    left = round2(left - keep);
    const recost = keep > 0 && unitCost !== null && !sameCost(lot.unitCost, unitCost);
    return { ...lot, keep, recost, take: recost ? lot.quantity : round2(lot.quantity - keep) };
  });
  return {
    takes: lots.filter((l) => l.take > 0),
    recosts: lots.filter((l) => l.recost).map((l) => ({ ...l, cost: unitCost ?? l.unitCost })),
    added: left,
  };
};

/** What RL One has that an entry could be, read once: a load sends few statements, however long. */
class Catalogue {
  readonly newGrades = new Map<string, { readonly grade: string; readonly flute: string }>();
  readonly #grades: Map<string, string>;
  readonly #rollGrades: Map<string, typeof RollGradeRow.Type>;
  readonly #codes: Set<string>;
  readonly #byId = new Map<number, Part>();
  readonly #byNo = new Map<string, Part>();
  readonly #boards = new Map<string, Part>();
  readonly #rolls = new Map<string, Part>();
  readonly #items = new Map<string, Part>();

  constructor(rows: {
    readonly grades: ReadonlyArray<typeof GradeRow.Type>;
    readonly rollGrades: ReadonlyArray<typeof RollGradeRow.Type>;
    readonly codes: ReadonlyArray<typeof CodeRow.Type>;
    /** The one to use first, where several are the same sheet or roll. */
    readonly parts: ReadonlyArray<typeof PartRow.Type>;
    readonly items: ReadonlyArray<typeof ItemRow.Type>;
  }) {
    this.#grades = new Map(rows.grades.map((g) => [g.grade.toLowerCase(), g.grade]));
    this.#rollGrades = new Map(rows.rollGrades.map((g) => [g.code.toLowerCase(), g]));
    this.#codes = new Set(rows.codes.map((c) => `${c.kind} ${c.code}`));
    const first = (map: Map<string, Part>, key: string, part: Part) => {
      if (!map.has(key)) map.set(key, part);
    };
    for (const row of rows.parts) {
      const part: Part = { id: row.id, partNo: row.partNo };
      this.#byId.set(row.id, part);
      this.#byNo.set(row.partNo.toUpperCase(), part);
      if (row.kind === "board" && !row.isTrim && row.grade && row.width16ths && row.length16ths) {
        first(this.#boards, Catalogue.#size(row.grade, row.width16ths, row.length16ths), part);
      }
      if (row.kind === "roll" && row.rollGrade && row.rollWidthIn) {
        first(this.#rolls, rollKey(row.rollGrade, row.rollWidthIn), part);
      }
    }
    for (const row of rows.items) {
      const part = this.#byId.get(row.partId);
      if (part) this.#items.set(row.itemNo, part);
    }
  }

  static #size(grade: string, width: number, length: number) {
    return `${grade.toLowerCase()} ${width}x${length}`;
  }

  byId(id: number): Part {
    // A link's part is always one read: deleting a part deletes its links.
    return this.#byId.get(id)!;
  }

  #make(partNo: string, item: StockListItem, make: NonNullable<Part["make"]>): Part {
    const free = this.#byNo.has(partNo.toUpperCase()) ? `${partNo} ${item.no}` : partNo;
    const part: Part = { id: null, partNo: free, make };
    this.#byNo.set(free.toUpperCase(), part);
    return part;
  }

  #board(item: StockListItem, target: Extract<StockTarget, { kind: "board" }>): Resolved | Waiting {
    const key = target.grade.toLowerCase();
    let grade = this.#grades.get(key);
    if (grade === undefined) {
      if (target.flute === undefined) {
        return { waiting: `RL One has no board grade ${target.grade}` };
      }
      if (!this.#codes.has(`flute ${target.flute}`)) {
        return { waiting: `RL One has no flute ${target.flute}` };
      }
      grade = target.grade;
      this.#grades.set(key, grade);
      this.newGrades.set(key, { grade, flute: target.flute });
    }
    const { width16ths: width, length16ths: length } = target;
    const size = Catalogue.#size(grade, width, length);
    const known = this.#boards.get(size);
    if (known) return { part: known, note: "" };
    // The same sheet the other way round has its flutes the other way: another part.
    const turned = this.#boards.get(Catalogue.#size(grade, length, width));
    const part = this.#make(newBoardPartNo(grade, width, length), item, {
      grade,
      columns: {
        kind: "board",
        description: item.description,
        deckle_16ths: width,
        chop_16ths: length,
        is_stock_board: target.stockSheet,
      },
    });
    this.#boards.set(size, part);
    return {
      part,
      note: turned ? `RL One also has this size the other way round: ${turned.partNo}` : "",
    };
  }

  #roll(item: StockListItem, target: Extract<StockTarget, { kind: "roll" }>): Resolved | Waiting {
    const grade = this.#rollGrades.get(target.grade.toLowerCase());
    if (!grade) {
      return {
        waiting: `Add ${target.grade} with its basis weight in Setup > Roll grades, then load again`,
      };
    }
    const key = rollKey(grade.code, target.widthIn);
    const known = this.#rolls.get(key);
    if (known) return { part: known, note: "" };
    const part = this.#make(rollPartNo(grade.code, target.widthIn), item, {
      columns: {
        kind: "roll",
        description: item.description,
        roll_grade: grade.code,
        roll_width_in: target.widthIn,
        lb_per_msf: grade.lbPerMsf,
        unit_code: "LB",
        is_stock_board: true,
      },
    });
    this.#rolls.set(key, part);
    return { part, note: "" };
  }

  /** The part named after the entry's own number: "SAGE 1234". */
  #own(
    source: string,
    item: StockListItem,
    link: Link | undefined,
    unitCode: string,
    note: string,
  ): Resolved | Waiting {
    // The part it was loaded on before, whatever staff have since renamed it to.
    if (link) return { part: this.byId(link.partId), note };
    const partNo = `${source} ${item.no}`.toUpperCase();
    const known = this.#byNo.get(partNo);
    if (known) return { part: known, note };
    if (!this.#codes.has(`unit ${unitCode}`)) return { waiting: `RL One has no unit ${unitCode}` };
    const columns = { kind: "other", description: item.description, unit_code: unitCode };
    return { part: this.#make(partNo, item, { columns }), note };
  }

  /** The part an entry is; `link` is what it was loaded on before. */
  resolve(source: string, item: StockListItem, link: Link | undefined): Resolved | Waiting {
    const { target } = item;
    switch (target.kind) {
      case "part": {
        const part = this.#byNo.get(target.partNo.toUpperCase());
        return part ? { part, note: "" } : { waiting: `RL One has no part ${target.partNo}` };
      }
      case "board":
        return this.#board(item, target);
      case "roll":
        return this.#roll(item, target);
      case "item": {
        const part = this.#items.get(target.itemNo.toUpperCase());
        if (part) return { part, note: "" };
        const note = `No item ${target.itemNo} in RL One yet: held on a part of its own until there is`;
        return this.#own(source, item, link, "EAC", note);
      }
      case "other":
        return this.#own(source, item, link, target.unitCode ?? "EAC", "");
    }
  }
}

export class StockImport extends Context.Service<
  StockImport,
  {
    readonly run: (
      options: StockImportOptions,
    ) => Effect.Effect<StockImportReport, StockImportError>;
  }
>()("rl-one/inventory-import/StockImport") {
  static readonly layer = Layer.effect(
    StockImport,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const ledger = yield* StockLedger;

      const readCatalogue = Effect.fn("StockImport.readCatalogue")(function* () {
        const grades = yield* sql`SELECT id, grade FROM materials`.pipe(
          Effect.flatMap(decode(GradeRow)),
        );
        const rollGrades = yield* sql`
          SELECT code, lb_per_msf::float8 AS "lbPerMsf" FROM roll_grades
        `.pipe(Effect.flatMap(decode(RollGradeRow)));
        const codes = yield* sql`
          SELECT 'flute' AS kind, code FROM flutes
          UNION ALL SELECT kind, code FROM reference_codes WHERE kind = 'unit'
        `.pipe(Effect.flatMap(decode(CodeRow)));
        const parts = yield* sql`
          SELECT p.id, p.part_no AS "partNo", p.kind, m.grade, p.deckle_16ths AS "width16ths",
                 p.chop_16ths AS "length16ths", p.is_trim AS "isTrim",
                 p.roll_grade AS "rollGrade", p.roll_width_in::float8 AS "rollWidthIn"
          FROM parts p LEFT JOIN materials m ON m.id = p.material_id
          ORDER BY p.active DESC, p.is_stock_board DESC, p.id
        `.pipe(Effect.flatMap(decode(PartRow)));
        // Several versions of an item may be parts: the one with stock, then the latest.
        const items = yield* sql`
          SELECT DISTINCT ON (s.item_no) s.item_no AS "itemNo", p.id AS "partId"
          FROM specs s
          JOIN spec_versions v ON v.spec_id = s.id
          JOIN parts p ON p.spec_version_id = v.id AND p.kind = 'finished'
          ORDER BY s.item_no,
                   EXISTS (SELECT 1 FROM pallets pl WHERE pl.part_id = p.id AND pl.quantity > 0)
                     DESC,
                   v.version_no DESC
        `.pipe(Effect.flatMap(decode(ItemRow)));
        return new Catalogue({ grades, rollGrades, codes, parts, items });
      });

      /** Adds the grades and parts the list needs and gives each new part its id. */
      const make = Effect.fn("StockImport.make")(function* (
        catalogue: Catalogue,
        parts: ReadonlyArray<Part>,
      ) {
        const grades = [...catalogue.newGrades.values()];
        if (Arr.isReadonlyArrayNonEmpty(grades)) {
          yield* sql`
            INSERT INTO materials ${sql.insert(
              Arr.map(grades, (g) => ({ grade: g.grade, flute_code: g.flute })),
            )}
          `;
        }
        const missing = parts.filter((p) => p.id === null);
        if (!Arr.isReadonlyArrayNonEmpty(missing)) return;
        const materials = new Map(
          (yield* sql`SELECT id, grade FROM materials`.pipe(Effect.flatMap(decode(GradeRow)))).map(
            (g) => [g.grade, g.id],
          ),
        );
        const made = yield* sql`
          INSERT INTO parts ${sql.insert(
            Arr.map(missing, (p) => ({
              part_no: p.partNo,
              material_id: p.make?.grade === undefined ? null : materials.get(p.make.grade),
              deckle_16ths: null,
              chop_16ths: null,
              roll_grade: null,
              roll_width_in: null,
              lb_per_msf: null,
              unit_code: "EAC",
              is_stock_board: false,
              ...p.make?.columns,
            })),
          )}
          RETURNING id, part_no AS "partNo"
        `.pipe(Effect.flatMap(decode(MadeRow)));
        const ids = new Map(made.map((p) => [p.partNo, p.id]));
        for (const part of missing) part.id = ids.get(part.partNo)!;
      });

      /**
       * Makes each part hold its plan's quantity at its cost. A pallet whose cost changes is
       * taken out at the old cost and put back at the new one, because stock is valued from
       * its movements.
       */
      const setStock = Effect.fn("StockImport.setStock")(function* (
        source: string,
        reference: string,
        plans: ReadonlyArray<Plan>,
      ) {
        const note = { reference, reasonText: "Set to the accounting stock list" };
        const changes = plans.map((plan) => ({ plan, ...palletChanges(plan) }));
        const takes = changes.flatMap((c) => c.takes);
        const recosts = changes.flatMap((c) => c.recosts);
        yield* ledger.changeMany(
          takes.map((l) => l.id),
          (_, i) => Effect.succeed({ ...note, type: "adjustment" as const, take: takes[i]!.take }),
        );
        if (recosts.length > 0) {
          yield* sql`
            UPDATE pallets p SET unit_cost = c.cost
            FROM json_to_recordset(${JSON.stringify(
              recosts.map((l) => ({ id: l.id, cost: l.cost })),
            )}::json) AS c(id int, cost numeric)
            WHERE p.id = c.id
          `;
        }
        yield* ledger.changeMany(
          recosts.map((l) => l.id),
          (_, i) => Effect.succeed({ ...note, type: "adjustment" as const, add: recosts[i]!.keep }),
        );
        yield* ledger.receiveMany(
          changes
            .filter((c) => c.added > 0)
            .map(({ plan, added }) => ({
              ...note,
              type: "adjustment" as const,
              partId: plan.part.id!,
              quantity: added,
              unitCost: plan.unitCost ?? plan.lots[0]?.unitCost ?? 0,
              palletReference: `${source} ${plan.entries.map((e) => e.item.no).join(", ")}`,
            })),
        );
        return new Set(changes.filter((c) => c.takes.length > 0 || c.added > 0).map((c) => c.plan));
      });

      /**
       * Keeps the list's accounts as each item's own, over its style's, so the item list's
       * exceptions survive the change of system. An account the list leaves blank is not touched.
       */
      const keepAccounts = Effect.fn("StockImport.keepAccounts")(function* (
        entries: ReadonlyArray<{ readonly item: StockListItem; readonly partId: number }>,
      ) {
        const listed = entries.flatMap(({ item, partId }) => {
          const asset = item.accounts?.asset?.trim() ?? "";
          const revenue = item.accounts?.revenue?.trim() ?? "";
          const cost = item.accounts?.cost?.trim() ?? "";
          return asset || revenue || cost ? [{ no: item.no, partId, asset, revenue, cost }] : [];
        });
        if (listed.length === 0) return null;
        const first = new Map<number, (typeof listed)[number]>();
        const clashes: Array<string> = [];
        for (const entry of listed) {
          const other = first.get(entry.partId);
          if (!other) first.set(entry.partId, entry);
          else if (
            other.asset !== entry.asset ||
            other.revenue !== entry.revenue ||
            other.cost !== entry.cost
          ) {
            clashes.push(`${entry.no} (kept ${other.no}'s)`);
          }
        }
        const incomeCodes = new Set(
          (yield* sql`
            SELECT kind, code FROM reference_codes WHERE kind = 'income_account'
          `.pipe(Effect.flatMap(decode(CodeRow)))).map((row) => row.code),
        );
        const partIds = [...first.keys()];
        const current = sql`
          SELECT pa.part_id AS "partId", v.spec_id AS "specId", pa.own_income AS "ownIncome",
                 pa.own_asset AS "ownAsset", pa.own_cost AS "ownCost",
                 pa.rule_income AS "ruleIncome", pa.rule_asset AS "ruleAsset",
                 pa.rule_cost AS "ruleCost"
          FROM part_accounts pa JOIN parts p ON p.id = pa.part_id
          LEFT JOIN spec_versions v ON v.id = p.spec_version_id
          WHERE pa.part_id IN ${sql.in(partIds)}
        `.pipe(Effect.flatMap(decode(AccountsRow)));
        const unknown = new Set<string>();
        let kept = 0;
        for (const row of yield* current) {
          const entry = first.get(row.partId)!;
          if (entry.revenue && !incomeCodes.has(entry.revenue)) unknown.add(entry.revenue);
          const income = incomeCodes.has(entry.revenue) ? entry.revenue : row.ownIncome;
          const asset = entry.asset || row.ownAsset;
          const cost = entry.cost || row.ownCost;
          if (income === null && asset === "" && cost === "") continue;
          const column = sql.literal(row.specId === null ? "part_id" : "spec_id");
          yield* sql`
            INSERT INTO item_accounts (${column}, income_account, asset_account, cost_account,
                                       updated_by)
            VALUES (${row.specId ?? row.partId}, ${income}, ${asset}, ${cost},
                    ${STOCK_IMPORT_USER.id})
            ON CONFLICT (${column}) DO UPDATE
            SET income_account = excluded.income_account, asset_account = excluded.asset_account,
                cost_account = excluded.cost_account, updated_by = excluded.updated_by,
                updated_at = now()
          `;
          kept += 1;
        }
        const differs = (yield* current).flatMap((row) => {
          const unlike = (what: string, own: string | null, rule: string | null) =>
            own && rule && own !== rule ? [`${what} ${own}, style ${rule}`] : [];
          const detail = [
            ...unlike("asset", row.ownAsset, row.ruleAsset),
            ...unlike("revenue", row.ownIncome, row.ruleIncome),
            ...unlike("cost", row.ownCost, row.ruleCost),
          ];
          const no = first.get(row.partId)!.no;
          return detail.length > 0 ? [{ no, partId: row.partId, detail: detail.join("; ") }] : [];
        });
        return { kept, unknownIncome: [...unknown].sort(), clashes, differs };
      });

      const load = Effect.fn("StockImport.load")(function* (options: StockImportOptions) {
        const { list } = options;
        const source = list.source;
        const lines: Array<StockImportLine> = [];

        yield* sql`
          INSERT INTO auth_user (id, name, email, email_verified)
          VALUES (${STOCK_IMPORT_USER.id}, ${STOCK_IMPORT_USER.name},
                  ${STOCK_IMPORT_USER.email}, false)
          ON CONFLICT (id) DO NOTHING
        `;
        // One load at a time: two would each read the links before the other wrote its own.
        yield* sql`SELECT pg_advisory_xact_lock(hashtext('stock_import_items'))`;
        const links = yield* sql`
          SELECT l.source_no AS no, l.part_id AS "partId", l.quantity::float8 AS quantity,
                 p.description
          FROM stock_import_items l JOIN parts p ON p.id = l.part_id
          WHERE l.source = ${source} ORDER BY l.source_no
        `.pipe(Effect.flatMap(decode(LinkRow)));
        const linkOf = new Map(links.map((l) => [l.no, l]));
        const catalogue = yield* readCatalogue();

        // Which part each entry is.
        const groups = new Map<Part, Plan["entries"]>();
        for (const item of list.items) {
          const link = linkOf.get(item.no);
          let found = catalogue.resolve(source, item, link);
          // It was loaded before, so what it is has not changed: a grade was renamed, say.
          if ("waiting" in found && link) found = { part: catalogue.byId(link.partId), note: "" };
          if ("waiting" in found) {
            lines.push({
              no: item.no,
              description: item.description,
              outcome: "waiting",
              partNo: "",
              madePart: false,
              before: 0,
              after: 0,
              value: round2(item.quantity * (item.unitCost ?? 0)),
              detail: found.waiting,
            });
            continue;
          }
          const entries = groups.get(found.part) ?? [];
          entries.push({ item, note: found.note });
          groups.set(found.part, entries);
        }
        // Parts loaded before that nothing on the list is now.
        for (const link of links) {
          const part = catalogue.byId(link.partId);
          if (!groups.has(part)) groups.set(part, []);
        }

        // What jobs hold is kept first, then the newest: stock goes out oldest first.
        const ids = [...groups.keys()].flatMap((p) => (p.id === null ? [] : [p.id]));
        const allLots =
          ids.length === 0
            ? []
            : yield* sql`
                SELECT id, part_id AS "partId", quantity::float8 AS quantity,
                       unit_cost::float8 AS "unitCost", works_order_no IS NOT NULL AS held
                FROM pallets WHERE part_id IN ${sql.in(ids)} AND quantity > 0
                ORDER BY held DESC, created_at DESC, id DESC
                FOR UPDATE
              `.pipe(Effect.flatMap(decode(LotRow)));

        const plans = new Map<Part, Plan>();
        for (const [part, entries] of groups) {
          const before = links.filter((l) => l.partId === part.id);
          const lots = allLots.filter((l) => l.partId === part.id);
          const items = entries.map((e) => e.item);
          const quantity = sum(items.map((i) => i.quantity));
          const onHand = sum(lots.map((l) => l.quantity));
          const held = sum(lots.filter((l) => l.held).map((l) => l.quantity));
          const loaded = sum(before.map((l) => l.quantity));
          const blocked: Plan["blocked"] =
            before.length > 0 &&
            options.overwriteMoved !== true &&
            !sameQuantity(onHand, loaded) &&
            !sameQuantity(onHand, quantity)
              ? {
                  outcome: "moved since",
                  detail: `The last load left ${loaded}, RL One now has ${onHand}, the list says ${quantity}`,
                }
              : held > quantity + 0.005
                ? {
                    outcome: "held for jobs",
                    detail: `${held} are allocated to jobs, the list says ${quantity}`,
                  }
                : null;
          const unitCost = costOver(items);
          plans.set(part, { part, entries, before, lots, onHand, quantity, unitCost, blocked });
        }
        // An entry changing parts moves whole or not at all: never on both, never on neither.
        for (let again = true; again; ) {
          again = false;
          for (const plan of plans.values()) {
            for (const { item } of plan.entries) {
              const link = linkOf.get(item.no);
              const old = link && plans.get(catalogue.byId(link.partId));
              if (!old || old === plan || !old.blocked === !plan.blocked) continue;
              if (old.blocked) {
                const detail = `Its stock is still on ${old.part.partNo}`;
                plan.blocked = { outcome: old.blocked.outcome, detail };
              } else if (plan.blocked) {
                const detail = `Its stock cannot go on ${plan.part.partNo} yet`;
                old.blocked = { outcome: plan.blocked.outcome, detail };
              }
              again = true;
            }
          }
        }

        const all = [...plans.values()];
        yield* make(
          catalogue,
          all.map((p) => p.part),
        );
        const going = all.filter((p) => !p.blocked);
        const changed = yield* setStock(source, `${source} ${mmddyy(list.asOf)}`, going);

        // An entry has one row, so writing it on its new part takes it off its old one.
        const entries = going.flatMap((p) => p.entries.map((e) => ({ ...e, part: p.part })));
        const kept = new Set(entries.map((e) => e.item.no));
        const gone = going.flatMap((p) => p.before.map((l) => l.no)).filter((no) => !kept.has(no));
        if (gone.length > 0) {
          yield* sql`
            DELETE FROM stock_import_items WHERE source = ${source} AND source_no IN ${sql.in(gone)}
          `;
        }
        if (Arr.isReadonlyArrayNonEmpty(entries)) {
          yield* sql`
            INSERT INTO stock_import_items ${sql.insert(
              Arr.map(entries, ({ item, part }) => ({
                source,
                source_no: item.no,
                part_id: part.id,
                quantity: round2(item.quantity),
                unit_cost: item.unitCost,
              })),
            )}
            ON CONFLICT (source, source_no) DO UPDATE
            SET part_id = EXCLUDED.part_id, quantity = EXCLUDED.quantity,
                unit_cost = EXCLUDED.unit_cost, loaded_at = now()
          `;
        }

        for (const plan of all) {
          const { part, blocked, onHand } = plan;
          const shared = {
            outcome:
              blocked?.outcome ??
              (plan.entries.length === 0 ? "emptied" : changed.has(plan) ? "set" : "unchanged"),
            partNo: part.partNo,
            before: onHand,
            after: blocked ? onHand : plan.quantity,
          } as const;
          for (const { item, note } of plan.entries) {
            lines.push({
              ...shared,
              no: item.no,
              description: item.description,
              madePart: part.make !== undefined,
              value: round2(item.quantity * (item.unitCost ?? 0)),
              detail: [
                blocked?.detail ?? "",
                note,
                plan.entries.length > 1 ? `${plan.entries.length} entries share this part` : "",
                item.unitCost === null ? "No cost on the list" : "",
              ]
                .filter(Boolean)
                .join(". "),
            });
          }
          if (plan.entries.length === 0) {
            lines.push({
              ...shared,
              no: plan.before.map((l) => l.no).join(", "),
              description: plan.before[0]?.description ?? "",
              madePart: false,
              value: 0,
              detail: blocked?.detail ?? "Loaded before, and nothing on the list is this part now",
            });
          }
        }
        const newGrades = [...catalogue.newGrades.values()].map((g) => g.grade);
        const accounts = yield* keepAccounts(
          all.flatMap((plan) => plan.entries.map(({ item }) => ({ item, partId: plan.part.id! }))),
        );
        const partNos = new Map(all.map((plan) => [plan.part.id, plan.part.partNo]));
        const report: StockImportReport = {
          dryRun: options.dryRun,
          lines,
          newGrades,
          accounts: accounts && {
            ...accounts,
            differs: accounts.differs.map(({ no, partId, detail }) => ({
              no,
              partNo: partNos.get(partId) ?? "",
              detail,
            })),
          },
        };
        return report;
      });

      const run = Effect.fn("StockImport.run")(function* (options: StockImportOptions) {
        const numbers = options.list.items.map((i) => i.no);
        const twice = numbers.filter((no, i) => numbers.indexOf(no) !== i);
        if (twice.length > 0) {
          return yield* new StockImportError({
            message: `On the list more than once: ${twice.join(", ")}`,
          });
        }
        return yield* load(options).pipe(
          Effect.flatMap((report) =>
            options.dryRun ? Effect.fail(new DryRun({ report })) : Effect.succeed(report),
          ),
          sql.withTransaction,
          Effect.catchTag("DryRun", (e) => Effect.succeed(e.report)),
          Effect.orDie,
          Effect.provideService(CurrentUser, staffUserWithRoles(STOCK_IMPORT_USER, ["admin"])),
        );
      });

      return StockImport.of({ run });
    }),
  );
}
