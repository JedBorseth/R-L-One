/**
 * Loads the accounting system's stock list into RL One (docs/inventory-import.md).
 *
 * The list's quantity and cost win: each entry's part is made to hold exactly that, through
 * the stock ledger. An entry is tied to its part in `stock_import_items`, so a later list
 * changes what the earlier one loaded and never adds to it, and an entry gone from the list is
 * emptied. Stock that staff have moved since the last load is left alone and reported.
 */
import { CurrentUser, inchesText, staffUserWithRoles } from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { StockLedger } from "../shared/StockLedger.ts";
import { StockRepo } from "../stock/StockRepo.ts";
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

export interface StockImportReport {
  readonly dryRun: boolean;
  readonly lines: ReadonlyArray<StockImportLine>;
  /** Board grades added because RL One had none of that name. They have no price. */
  readonly newGrades: ReadonlyArray<string>;
}

/** Rolls the load back once it has been worked out in full. */
class DryRun extends Data.TaggedError("DryRun")<{ readonly report: StockImportReport }> {}

const PartRow = Schema.Struct({ id: Schema.Int, partNo: Schema.String });
type PartRow = typeof PartRow.Type;
type Lot = typeof LotRow.Type;
type Link = typeof LinkRow.Type;
const LinkRow = Schema.Struct({
  no: Schema.String,
  partId: Schema.Int,
  partNo: Schema.String,
  description: Schema.String,
  quantity: Schema.Number,
});
const LotRow = Schema.Struct({
  id: Schema.Int,
  quantity: Schema.Number,
  unitCost: Schema.Number,
  held: Schema.Boolean,
});
const GradeRow = Schema.Struct({ id: Schema.Int, grade: Schema.String });
const RollGradeRow = Schema.Struct({ code: Schema.String, lbPerMsf: Schema.Number });
const CodeRow = Schema.Struct({ code: Schema.String });
const decode =
  <S extends Schema.Top & { readonly DecodingServices: never }>(schema: S) =>
  (rows: unknown) =>
    Schema.decodeUnknownEffect(Schema.Array(schema))(rows).pipe(Effect.orDie);

const round2 = (n: number) => Math.round(n * 100) / 100;
/** Quantities are kept to the hundredth, costs to 8 decimals. */
const sameQuantity = (a: number, b: number) => Math.abs(a - b) < 0.005;
const sameCost = (a: number, b: number) => Math.abs(a - b) < 0.000_000_01;
const sum = (values: ReadonlyArray<number>) => round2(values.reduce((a, b) => a + b, 0));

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

interface Resolved {
  readonly part: PartRow;
  readonly made: boolean;
  readonly note: string;
}
/** What is to happen to one part: worked out for every part before any stock changes. */
interface Plan {
  readonly part: PartRow;
  /** The list's entries that are this part. None: it was loaded before and is to be emptied. */
  readonly entries: Array<Omit<Resolved, "part"> & { readonly item: StockListItem }>;
  readonly before: ReadonlyArray<Link>;
  readonly lots: ReadonlyArray<Lot>;
  readonly onHand: number;
  readonly quantity: number;
  /** Why its stock is left as it is. */
  blocked: { readonly outcome: "moved since" | "held for jobs"; readonly detail: string } | null;
}
class Waiting extends Schema.TaggedError<Waiting>()("Waiting", { reason: Schema.String }) {}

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
      const stock = yield* StockRepo;

      const partByNo = (partNo: string) =>
        sql`SELECT id, part_no AS "partNo" FROM parts WHERE upper(part_no) = upper(${partNo})`.pipe(
          Effect.flatMap(decode(PartRow)),
          Effect.orDie,
          Effect.map((rows) => rows[0]),
        );

      /** The grade's id, adding the grade when the list says which flute it is. */
      const material = Effect.fn("StockImport.material")(function* (
        target: Extract<StockTarget, { kind: "board" }>,
        newGrades: Array<string>,
      ) {
        const [known] = yield* sql`
          SELECT id, grade FROM materials WHERE lower(grade) = lower(${target.grade})
        `.pipe(Effect.flatMap(decode(GradeRow)), Effect.orDie);
        if (known) return known;
        if (target.flute === undefined) {
          return yield* new Waiting({ reason: `RL One has no board grade ${target.grade}` });
        }
        const [flute] = yield* sql`SELECT code FROM flutes WHERE code = ${target.flute}`.pipe(
          Effect.flatMap(decode(CodeRow)),
          Effect.orDie,
        );
        if (!flute) {
          return yield* new Waiting({ reason: `RL One has no flute ${target.flute}` });
        }
        const [made] = yield* sql`
          INSERT INTO materials ${sql.insert({ grade: target.grade, flute_code: flute.code })}
          RETURNING id, grade
        `.pipe(Effect.flatMap(decode(GradeRow)), Effect.orDie);
        newGrades.push(target.grade);
        return made!;
      });

      const boardPart = Effect.fn("StockImport.boardPart")(function* (
        item: StockListItem,
        target: Extract<StockTarget, { kind: "board" }>,
        newGrades: Array<string>,
      ) {
        const grade = yield* material(target, newGrades);
        const ofSize = (width: number, length: number) =>
          sql`
            SELECT id, part_no AS "partNo" FROM parts
            WHERE kind = 'board' AND NOT is_trim AND material_id = ${grade.id}
              AND deckle_16ths = ${width} AND chop_16ths = ${length}
            ORDER BY active DESC, is_stock_board DESC, id LIMIT 1
          `.pipe(
            Effect.flatMap(decode(PartRow)),
            Effect.orDie,
            Effect.map((rows) => rows[0]),
          );
        const known = yield* ofSize(target.width16ths, target.length16ths);
        if (known) return { part: known, made: false, note: "" };
        // The same sheet the other way round has its flutes the other way: another part.
        const turned =
          target.width16ths === target.length16ths
            ? undefined
            : yield* ofSize(target.length16ths, target.width16ths);
        const size = [target.width16ths, target.length16ths].map((n) => inchesText(n / 16));
        const partNo = `${grade.grade}-${size.join("x")}`;
        const taken = yield* partByNo(partNo);
        const part = yield* stock
          .createPart({
            kind: "board",
            partNo: taken ? `${partNo} ${item.no}` : partNo,
            description: item.description,
            materialId: grade.id,
            deckle16ths: target.width16ths,
            chop16ths: target.length16ths,
            isStockBoard: target.stockSheet,
          })
          .pipe(Effect.orDie);
        return {
          part,
          made: true,
          note: turned ? `RL One also has this size the other way round: ${turned.partNo}` : "",
        };
      });

      const rollPart = Effect.fn("StockImport.rollPart")(function* (
        item: StockListItem,
        target: Extract<StockTarget, { kind: "roll" }>,
      ) {
        const [grade] = yield* sql`
          SELECT code, lb_per_msf::float8 AS "lbPerMsf" FROM roll_grades
          WHERE lower(code) = lower(${target.grade})
        `.pipe(Effect.flatMap(decode(RollGradeRow)), Effect.orDie);
        if (!grade) {
          return yield* new Waiting({
            reason: `Add ${target.grade} with its basis weight in Setup > Roll grades, then load again`,
          });
        }
        const [known] = yield* sql`
          SELECT id, part_no AS "partNo" FROM parts
          WHERE kind = 'roll' AND lower(roll_grade) = lower(${grade.code})
            AND roll_width_in = ${target.widthIn}
          ORDER BY active DESC, id LIMIT 1
        `.pipe(Effect.flatMap(decode(PartRow)), Effect.orDie);
        if (known) return { part: known, made: false, note: "" };
        const part = yield* stock
          .createPart({
            kind: "roll",
            description: item.description,
            grade: grade.code,
            rollWidthIn: target.widthIn,
            lbPerMsf: grade.lbPerMsf,
          })
          .pipe(Effect.orDie);
        return { part, made: true, note: "" };
      });

      /** The part named after the entry's own number: "SAGE 1234". */
      const ownPart = Effect.fn("StockImport.ownPart")(function* (
        source: string,
        item: StockListItem,
        link: Link | undefined,
        unitCode: string | undefined,
        note: string,
      ) {
        // The part it was loaded on before, whatever staff have since renamed it to.
        if (link) return { part: { id: link.partId, partNo: link.partNo }, made: false, note };
        const partNo = `${source} ${item.no}`.toUpperCase();
        const known = yield* partByNo(partNo);
        if (known) return { part: known, made: false, note };
        const part = yield* stock
          .createPart({
            kind: "other",
            partNo,
            description: item.description,
            ...(unitCode === undefined ? {} : { unitCode }),
          })
          .pipe(
            Effect.catchTag("UnknownReference", () =>
              Effect.fail(new Waiting({ reason: `RL One has no unit ${unitCode}` })),
            ),
            Effect.catchTags({
              AlreadyExists: Effect.die,
              NotFound: Effect.die,
              ValidationFailed: Effect.die,
            }),
          );
        return { part, made: true, note };
      });

      const itemPart = (itemNo: string) =>
        // Several versions of an item may be parts: the one with stock, then the latest.
        sql`
          SELECT p.id, p.part_no AS "partNo"
          FROM specs s
          JOIN spec_versions v ON v.spec_id = s.id
          JOIN parts p ON p.spec_version_id = v.id AND p.kind = 'finished'
          WHERE s.item_no = upper(${itemNo})
          ORDER BY EXISTS (SELECT 1 FROM pallets pl WHERE pl.part_id = p.id AND pl.quantity > 0)
                     DESC, v.version_no DESC
          LIMIT 1
        `.pipe(
          Effect.flatMap(decode(PartRow)),
          Effect.orDie,
          Effect.map((rows) => rows[0]),
        );

      const resolve = Effect.fn("StockImport.resolve")(function* (
        source: string,
        item: StockListItem,
        link: Link | undefined,
        newGrades: Array<string>,
      ) {
        const { target } = item;
        switch (target.kind) {
          case "part": {
            const part = yield* partByNo(target.partNo);
            if (!part) {
              return yield* new Waiting({ reason: `RL One has no part ${target.partNo}` });
            }
            return { part, made: false, note: "" };
          }
          case "board":
            return yield* boardPart(item, target, newGrades);
          case "roll":
            return yield* rollPart(item, target);
          case "item": {
            const part = yield* itemPart(target.itemNo);
            return part
              ? { part, made: false, note: "" }
              : yield* ownPart(
                  source,
                  item,
                  link,
                  undefined,
                  `No item ${target.itemNo} in RL One yet: held on a part of its own until there is`,
                );
          }
          case "other":
            return yield* ownPart(source, item, link, target.unitCode, "");
        }
      });

      const lotsOf = (partId: number) =>
        // What jobs hold is kept first, then the newest: stock goes out oldest first.
        sql`
          SELECT id, quantity::float8 AS quantity, unit_cost::float8 AS "unitCost",
                 works_order_no IS NOT NULL AS held
          FROM pallets WHERE part_id = ${partId} AND quantity > 0
          ORDER BY held DESC, created_at DESC, id DESC
          FOR UPDATE
        `.pipe(Effect.flatMap(decode(LotRow)), Effect.orDie);

      /**
       * Makes a part hold `quantity` at `unitCost`. A pallet whose cost changes is taken out at
       * the old cost and put back at the new one, because stock is valued from its movements.
       */
      const setStock = Effect.fn("StockImport.setStock")(function* (input: {
        readonly partId: number;
        readonly lots: ReadonlyArray<Lot>;
        readonly quantity: number;
        readonly unitCost: number | null;
        readonly reference: string;
        readonly palletReference: string;
      }) {
        const { lots, unitCost } = input;
        const note = { reference: input.reference, reasonText: "Set to the accounting stock list" };
        let left = input.quantity;
        const plan = lots.map((lot) => {
          const keep = Math.min(lot.quantity, left);
          left = round2(left - keep);
          const recost = keep > 0 && unitCost !== null && !sameCost(lot.unitCost, unitCost);
          return {
            ...lot,
            keep,
            recost,
            take: recost ? lot.quantity : round2(lot.quantity - keep),
          };
        });
        const takes = plan.filter((p) => p.take > 0);
        const recosts = plan.filter((p) => p.recost);
        yield* ledger.changeMany(
          takes.map((p) => p.id),
          (_, i) => Effect.succeed({ ...note, type: "adjustment" as const, take: takes[i]!.take }),
        );
        for (const p of recosts) {
          yield* sql`UPDATE pallets SET unit_cost = ${unitCost} WHERE id = ${p.id}`;
        }
        yield* ledger.changeMany(
          recosts.map((p) => p.id),
          (_, i) => Effect.succeed({ ...note, type: "adjustment" as const, add: recosts[i]!.keep }),
        );
        if (left > 0) {
          yield* ledger.receive({
            ...note,
            type: "adjustment",
            partId: input.partId,
            quantity: left,
            unitCost: unitCost ?? lots[0]?.unitCost ?? 0,
            palletReference: input.palletReference,
          });
        }
        return takes.length > 0 || left > 0;
      }, Effect.orDie);

      const load = Effect.fn("StockImport.load")(function* (options: StockImportOptions) {
        const { list } = options;
        const source = list.source;
        const reference = `${source} ${mmddyy(list.asOf)}`;
        const lines: Array<StockImportLine> = [];
        const newGrades: Array<string> = [];

        yield* sql`
          INSERT INTO auth_user (id, name, email, email_verified)
          VALUES (${STOCK_IMPORT_USER.id}, ${STOCK_IMPORT_USER.name},
                  ${STOCK_IMPORT_USER.email}, false)
          ON CONFLICT (id) DO NOTHING
        `;
        // One load at a time: two would each read the links before the other wrote its own.
        yield* sql`SELECT pg_advisory_xact_lock(hashtext('stock_import_items'))`;
        const links = yield* sql`
          SELECT l.source_no AS no, l.part_id AS "partId", p.part_no AS "partNo", p.description,
                 l.quantity::float8 AS quantity
          FROM stock_import_items l JOIN parts p ON p.id = l.part_id
          WHERE l.source = ${source}
          ORDER BY l.source_no
        `.pipe(Effect.flatMap(decode(LinkRow)));

        const linkOf = new Map(links.map((l) => [l.no, l]));

        // Which part each entry is.
        const groups = new Map<number, Pick<Plan, "part" | "entries">>();
        for (const item of list.items) {
          const link = linkOf.get(item.no);
          const found: Resolved | Waiting = yield* resolve(source, item, link, newGrades).pipe(
            // It was loaded before, so what it is has not changed: a grade was renamed, say.
            Effect.catchTag("Waiting", (w) =>
              Effect.succeed(
                link
                  ? { part: { id: link.partId, partNo: link.partNo }, made: false, note: "" }
                  : w,
              ),
            ),
          );
          if (found instanceof Waiting) {
            lines.push({
              no: item.no,
              description: item.description,
              outcome: "waiting",
              partNo: "",
              madePart: false,
              before: 0,
              after: 0,
              value: round2(item.quantity * (item.unitCost ?? 0)),
              detail: found.reason,
            });
            continue;
          }
          const group = groups.get(found.part.id) ?? { part: found.part, entries: [] };
          group.entries.push({ item, made: found.made, note: found.note });
          groups.set(found.part.id, group);
        }
        // Parts loaded before that nothing on the list is now.
        for (const link of links) {
          if (!groups.has(link.partId)) {
            const part = { id: link.partId, partNo: link.partNo };
            groups.set(link.partId, { part, entries: [] });
          }
        }

        const plans = new Map<number, Plan>();
        for (const { part, entries } of groups.values()) {
          const before = links.filter((l) => l.partId === part.id);
          const quantity = sum(entries.map((e) => e.item.quantity));
          const lots = yield* lotsOf(part.id);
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
          plans.set(part.id, { part, entries, before, lots, onHand, quantity, blocked });
        }
        // An entry whose stock cannot leave its old part does not go on its new one as well.
        for (let again = true; again; ) {
          again = false;
          for (const plan of plans.values()) {
            if (plan.blocked) continue;
            for (const { item } of plan.entries) {
              const old = plans.get(linkOf.get(item.no)?.partId ?? plan.part.id);
              if (!old?.blocked || old === plan) continue;
              plan.blocked = {
                outcome: old.blocked.outcome,
                detail: `Its stock is still on ${old.part.partNo}`,
              };
              again = true;
              break;
            }
          }
        }

        for (const plan of plans.values()) {
          const { part, entries, before, lots, onHand, quantity, blocked } = plan;
          const items = entries.map((e) => e.item);
          let outcome: StockImportOutcome;
          if (blocked) {
            outcome = blocked.outcome;
          } else {
            const changed = yield* setStock({
              partId: part.id,
              lots,
              quantity,
              unitCost: costOver(items),
              reference,
              palletReference: `${source} ${items.map((i) => i.no).join(", ")}`,
            });
            outcome = items.length === 0 ? "emptied" : changed ? "set" : "unchanged";
            // An entry has one row, so writing it on its new part takes it off its old one.
            for (const link of before) {
              if (items.some((i) => i.no === link.no)) continue;
              yield* sql`
                DELETE FROM stock_import_items
                WHERE source = ${source} AND source_no = ${link.no} AND part_id = ${part.id}
              `;
            }
            for (const item of items) {
              const loaded = {
                part_id: part.id,
                quantity: round2(item.quantity),
                unit_cost: item.unitCost,
              };
              yield* sql`
                INSERT INTO stock_import_items ${sql.insert({ source, source_no: item.no, ...loaded })}
                ON CONFLICT (source, source_no)
                DO UPDATE SET ${sql.update(loaded)}, loaded_at = now()
              `;
            }
          }
          const shared = {
            outcome,
            partNo: part.partNo,
            before: onHand,
            after: blocked ? onHand : quantity,
          };
          for (const { item, made, note } of entries) {
            lines.push({
              ...shared,
              no: item.no,
              description: item.description,
              madePart: made,
              value: round2(item.quantity * (item.unitCost ?? 0)),
              detail: [
                blocked?.detail ?? "",
                note,
                items.length > 1 ? `${items.length} entries share this part` : "",
                item.unitCost === null ? "No cost on the list" : "",
              ]
                .filter(Boolean)
                .join(". "),
            });
          }
          if (entries.length === 0) {
            lines.push({
              ...shared,
              no: before.map((l) => l.no).join(", "),
              description: before[0]?.description ?? "",
              madePart: false,
              value: 0,
              detail: blocked?.detail ?? "Loaded before, and nothing on the list is this part now",
            });
          }
        }
        const report: StockImportReport = { dryRun: options.dryRun, lines, newGrades };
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
