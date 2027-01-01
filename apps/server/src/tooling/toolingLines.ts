import {
  InvalidState,
  NotFound,
  type ToolingLineInput,
  type ToolingReceiptInput,
  ValidationFailed,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import { copyFilesSql } from "../attachments/drawingSql.ts";
import { boardNameSql } from "../shared/boardName.ts";
import { checkDieType } from "./DieTypeRepo.ts";
import { NEED_STATE } from "./toolingSql.ts";

/**
 * Tooling PO lines (Trello card 69): checking what a line buys, tying it to the proposals on
 * Tooling to order, and putting what arrives in the tooling register.
 */

const decode = <S extends Schema.Top & { readonly DecodingServices: never }>(schema: S) =>
  Schema.decodeUnknownEffect(Schema.Array(schema));

const decodeTools = decode(
  Schema.Struct({
    id: Schema.Int,
    kind: Schema.String,
    number: Schema.String,
    condition: Schema.String,
  }),
);
const decodeNumbers = decode(Schema.Struct({ key: Schema.String, number: Schema.String }));
const decodeSpecs = decode(Schema.Struct({ id: Schema.Int, itemNo: Schema.String }));
const decodeNeeds = decode(
  Schema.Struct({
    id: Schema.Int,
    kind: Schema.String,
    specId: Schema.Int,
    colours: Schema.Array(Schema.String),
    state: Schema.String,
    poLineId: Schema.NullOr(Schema.Int),
  }),
);
const decodeIds = decode(Schema.Struct({ id: Schema.Int }));
const decodeItemFacts = decode(
  Schema.Struct({
    numberUp: Schema.Int,
    width16ths: Schema.Int,
    length16ths: Schema.Int,
    sheetWidth16ths: Schema.Int,
    sheetLength16ths: Schema.Int,
    board: Schema.String,
  }),
);
const decodeDieTypes = decode(Schema.Struct({ dieType: Schema.NullOr(Schema.String) }));
const decodeRepairFlags = decode(Schema.Struct({ repair: Schema.Boolean }));
const decodeLines = decode(
  Schema.Struct({
    id: Schema.Int,
    poNo: Schema.Int,
    lineNo: Schema.Int,
    description: Schema.String,
    kind: Schema.Literals(["die", "plate"]),
    toolingId: Schema.NullOr(Schema.Int),
    repair: Schema.Boolean,
    number: Schema.String,
    dieType: Schema.NullOr(Schema.String),
    colours: Schema.Array(Schema.String),
    specIds: Schema.Array(Schema.Int),
    supplierName: Schema.String,
    numberUp: Schema.Int,
    width16ths: Schema.Int,
    length16ths: Schema.Int,
    toolLocation: Schema.NullOr(Schema.String),
  }),
);

const refuse = (message: string) => Effect.fail(new ValidationFailed({ message }));

const label = (kind: string) => (kind === "die" ? "die" : "plate set");

/** A tooling line's columns, the proposals it fills and the description it defaults to. */
export interface ResolvedToolingLine {
  readonly columns: {
    readonly tooling_kind: "die" | "plate";
    readonly tooling_id: number | null;
    readonly tooling_repair: boolean;
    readonly tooling_number: string;
    readonly tooling_die_type: string | null;
    readonly tooling_colours: ReadonlyArray<string>;
    readonly tooling_spec_ids: ReadonlyArray<number>;
    readonly tooling_number_up?: number;
    readonly tooling_width_16ths?: number;
    readonly tooling_length_16ths?: number;
    readonly tooling_sheet_width_16ths?: number;
    readonly tooling_sheet_length_16ths?: number;
    readonly tooling_board?: string;
  };
  readonly needIds: ReadonlyArray<number>;
  readonly description: string;
}

/**
 * Checks a tooling line's die or plates: a replacement or spare names a tool in the register of
 * the same kind; a new tool's number is not one already in use; dies have no colours and plates
 * no die type; its items exist; the proposals it fills are of the same kind and still to order
 * (or already on `lineId`). The proposals' items and colours join the line's.
 */
export const resolveToolingLine = Effect.fn("toolingLines.resolve")(function* (
  sql: SqlClient.SqlClient,
  input: ToolingLineInput,
  lineId: number | null = null,
) {
  const kind = input.kind;
  const colours = (input.colours ?? []).map((c) => c.trim()).filter((c) => c !== "");
  if (kind === "die" && colours.length > 0) return yield* refuse("A die has no colours");
  if (kind === "plate" && (input.dieType ?? null) !== null) {
    return yield* refuse("A print plate has no die type");
  }
  if (kind === "die" && input.dieType) {
    // A line saved before its type was retired may keep it.
    const [saved] =
      lineId === null
        ? []
        : yield* sql`
            SELECT tooling_die_type AS "dieType" FROM purchase_order_lines WHERE id = ${lineId}
          `.pipe(Effect.flatMap(decodeDieTypes), Effect.orDie);
    yield* checkDieType(sql, input.dieType, saved?.dieType ?? null);
  }

  const toolingId: number | null = input.toolingId ?? null;
  // A repair names the tool it repairs. A line changed without saying keeps what it was.
  let repair = input.repair ?? false;
  if (input.repair === undefined && lineId !== null && toolingId !== null) {
    const [saved] = yield* sql`
      SELECT tooling_repair AS repair FROM purchase_order_lines WHERE id = ${lineId}
    `.pipe(Effect.flatMap(decodeRepairFlags), Effect.orDie);
    repair = saved?.repair ?? false;
  }
  if (repair && toolingId === null) {
    return yield* refuse(`Choose the ${label(kind)} to repair from the register`);
  }
  let number = (input.number ?? "").trim();
  let toolNumber = "";
  if (toolingId !== null) {
    const [tool] = yield* sql`
      SELECT id, kind, number, condition FROM tooling WHERE id = ${toolingId}
    `.pipe(Effect.flatMap(decodeTools), Effect.orDie);
    if (!tool) return yield* new NotFound({ entity: "Tooling", key: String(toolingId) });
    if (tool.kind !== kind) {
      return yield* refuse(`${tool.number} is a ${label(tool.kind)}, not a ${label(kind)}`);
    }
    toolNumber = tool.number;
    number = "";
  } else if (number !== "") {
    const [inUse] = yield* sql`
      SELECT id, kind, number, condition FROM tooling
      WHERE kind = ${kind} AND upper(number) = upper(${number}) AND condition <> 'retired'
    `.pipe(Effect.flatMap(decodeTools), Effect.orDie);
    if (inUse) {
      return yield* refuse(
        `${kind === "die" ? "Die" : "Plate"} ${inUse.number} is already in the register: pick it to order a replacement or spare`,
      );
    }
  }

  const specIds: Array<number> = [];
  const specNos = [...new Set((input.specNos ?? []).map((s) => s.toUpperCase()))];
  if (specNos.length > 0) {
    const found = yield* sql`
      SELECT id, item_no AS "itemNo" FROM specs WHERE item_no IN ${sql.in(specNos)}
    `.pipe(Effect.flatMap(decodeSpecs), Effect.orDie);
    const missing = specNos.filter((no) => !found.some((s) => s.itemNo === no));
    if (missing.length > 0) return yield* refuse(`No item ${missing.join(", ")}`);
    specIds.push(...found.map((s) => s.id));
  }

  const needIds = [...new Set(input.needIds ?? [])];
  if (repair && needIds.length > 0) {
    return yield* refuse("A repair buys no new tooling: it fills nothing on Tooling to order");
  }
  const allColours = [...colours];
  if (needIds.length > 0) {
    const needs = yield* sql`
      SELECT n.id, n.kind, n.spec_id AS "specId", n.colours,
             ${sql.literal(NEED_STATE)} AS state, n.po_line_id AS "poLineId"
      FROM tooling_needs n WHERE n.id IN ${sql.in(needIds)}
      FOR UPDATE OF n
    `.pipe(Effect.flatMap(decodeNeeds), Effect.orDie);
    for (const id of needIds) {
      const need = needs.find((n) => n.id === id);
      if (!need) return yield* new NotFound({ entity: "ToolingNeed", key: String(id) });
      if (need.kind !== kind) {
        return yield* refuse(
          `Tooling to order ${id} is a ${label(need.kind)}, not a ${label(kind)}`,
        );
      }
      const onThisLine = lineId !== null && need.poLineId === lineId;
      if (need.state !== "to_order" && !onThisLine) {
        return yield* new InvalidState({
          entity: "ToolingNeed",
          key: String(id),
          message:
            need.state === "dismissed"
              ? `Tooling to order ${id} was dismissed: restore it first`
              : `Tooling to order ${id} is already on a PO`,
        });
      }
      if (!specIds.includes(need.specId)) specIds.push(need.specId);
      for (const c of need.colours) if (!allColours.includes(c)) allColours.push(c);
    }
  }
  if (allColours.length > 6) return yield* refuse("A plate set has at most six colours");

  // A new die's number, when the item it is for (and so its quote and its row on Tooling to order)
  // has one that no die in use has.
  if (lineId === null && kind === "die" && toolingId === null && number === "" && needIds.length) {
    const named = yield* sql`
      SELECT DISTINCT upper(btrim(v.die_ref)) AS key, btrim(v.die_ref) AS number
      FROM specs s
      JOIN spec_versions v ON v.spec_id = s.id AND v.version_no = s.latest_version
      WHERE s.id IN ${sql.in(specIds)} AND btrim(v.die_ref) <> ''
        AND length(btrim(v.die_ref)) <= 30
        AND NOT EXISTS (SELECT 1 FROM tooling t
                        WHERE t.kind = 'die' AND t.condition <> 'retired'
                          AND upper(t.number) = upper(btrim(v.die_ref)))
    `.pipe(Effect.flatMap(decodeNumbers), Effect.orDie);
    if (new Set(named.map((n) => n.key)).size === 1) number = named[0]!.number;
  }

  // What the maker needs to know (Trello card 114): as given; when a line is added, a die's
  // from its first item where the item has it; when a line is changed, as it was.
  const facts: Record<string, number | string> = {};
  const given = {
    tooling_number_up: input.numberUp,
    tooling_width_16ths: input.width16ths,
    tooling_length_16ths: input.length16ths,
    tooling_sheet_width_16ths: input.sheetWidth16ths,
    tooling_sheet_length_16ths: input.sheetLength16ths,
    tooling_board: input.board?.trim(),
  };
  if (lineId === null && kind === "die" && !repair && specIds.length > 0) {
    const [item] = yield* sql`
      SELECT v.number_out_deckle * v.number_out_chop AS "numberUp",
             v.die_width_16ths AS "width16ths", v.die_length_16ths AS "length16ths",
             v.sheet_deckle_16ths AS "sheetWidth16ths", v.sheet_chop_16ths AS "sheetLength16ths",
             ${sql.literal(boardNameSql("coalesce(m.grade, bm.grade)", "coalesce(m.flute_code, bm.flute_code)"))} AS board
      FROM specs s
      JOIN spec_versions v ON v.spec_id = s.id AND v.version_no = s.latest_version
      LEFT JOIN supplier_materials sm ON sm.id = v.supplier_material_id
      LEFT JOIN materials m ON m.id = sm.material_id
      LEFT JOIN parts bp ON bp.id = v.stock_board_part_id
      LEFT JOIN materials bm ON bm.id = bp.material_id
      WHERE s.id = ${specIds[0]!}
    `.pipe(Effect.flatMap(decodeItemFacts), Effect.orDie);
    if (item) {
      facts.tooling_number_up = item.numberUp;
      facts.tooling_width_16ths = item.width16ths;
      facts.tooling_length_16ths = item.length16ths;
      facts.tooling_sheet_width_16ths = item.sheetWidth16ths;
      facts.tooling_sheet_length_16ths = item.sheetLength16ths;
      facts.tooling_board = item.board.slice(0, 60);
    }
  }
  for (const [column, value] of Object.entries(given)) {
    if (value !== undefined) facts[column] = value;
  }

  const what = kind === "die" ? "cutting die" : "print plates";
  const description = repair
    ? `Repair ${what} ${toolNumber}`
    : toolingId !== null
      ? `Replacement ${what}`
      : [
          `New ${what}`,
          number,
          kind === "plate" && allColours.length > 0 ? `(${allColours.join(", ")})` : "",
        ]
          .filter((s) => s !== "")
          .join(" ");

  return {
    columns: {
      tooling_kind: kind,
      tooling_id: toolingId,
      tooling_repair: repair,
      tooling_number: number,
      // A repair changes neither a die's type nor a plate set's colours.
      tooling_die_type: kind === "die" && !repair ? (input.dieType ?? null) : null,
      tooling_colours: repair ? [] : allColours,
      tooling_spec_ids: specIds,
      ...facts,
    },
    needIds,
    description,
  } satisfies ResolvedToolingLine;
});

/**
 * Ties line `lineId` to the proposals it fills, and lets go of any it no longer does (they go
 * back to Tooling to order).
 */
export const attachNeeds = (
  sql: SqlClient.SqlClient,
  lineId: number,
  needIds: ReadonlyArray<number>,
) =>
  Effect.gen(function* () {
    yield* needIds.length > 0
      ? sql`
          UPDATE tooling_needs SET po_line_id = NULL
          WHERE po_line_id = ${lineId} AND id NOT IN ${sql.in(needIds)}
        `
      : sql`UPDATE tooling_needs SET po_line_id = NULL WHERE po_line_id = ${lineId}`;
    if (needIds.length > 0) {
      yield* sql`
        UPDATE tooling_needs SET po_line_id = ${lineId}, dismissed_at = NULL, dismissed_by = NULL
        WHERE id IN ${sql.in(needIds)}
      `;
    }
  }).pipe(Effect.orDie);

/**
 * Holds a tool number (of one kind, case ignored) until the transaction ends, so two
 * transactions adding or renaming a tool to the same number take turns and the second finds the
 * first's tool instead of hitting `tooling_number_in_use_idx`. It locks only that number, never
 * the whole table: a table lock held by one transaction blocked every write to `tooling`, and a
 * transaction that took it and then a document number deadlocked against a goods receipt that
 * took the document number and then added a tool.
 */
export const lockToolingNumber = (sql: SqlClient.SqlClient, kind: string, number: string) =>
  sql`
    SELECT pg_advisory_xact_lock(hashtext(${`tooling:${kind}:`} || upper(${number})))
  `.pipe(Effect.asVoid, Effect.orDie);

/**
 * A tooling line has arrived: its die or plates go in the register and onto their items. A new
 * tool is added under the line's number (or, when a tool in use already has that number, that
 * tool is renewed); a replacement or spare renews the tool it names: back in the condition the
 * receiver gives (good unless said), the supplier as its maker, and the line's die type or
 * colours, number up and size. Each item on the line then names the tool (its latest version's
 * die or plate reference). A new tool needs its number: the receiver's, else the line's; without
 * one the receipt is refused. A repair (Trello card 105) only puts the tool back in condition.
 * Whatever renews a tool clears its repair flag, recorded against the line and `userId`, who
 * received it.
 *
 * The receiver's check (Trello card 114) is kept on the line, and the shelf goes on the tool. A
 * tool that does not match its CAD or artwork is still received, but flagged as needing repair
 * with what is wrong, so the jobs that need it warn until it is sorted. The line's files (those
 * for the line, and those for the whole PO) are copied onto the tool, so its CAD stays with it.
 */
export const receiveToolingLine = Effect.fn("toolingLines.receive")(function* (
  sql: SqlClient.SqlClient,
  lineId: number,
  userId: string | null,
  check: ToolingReceiptInput | undefined,
) {
  const [line] = yield* sql`
    SELECT l.id, l.po_no AS "poNo", l.line_no AS "lineNo", l.description,
           l.tooling_kind AS kind, l.tooling_id AS "toolingId", l.tooling_repair AS repair,
           l.tooling_number AS number,
           l.tooling_die_type AS "dieType", l.tooling_colours AS colours,
           l.tooling_spec_ids AS "specIds", s.name AS "supplierName",
           l.tooling_number_up AS "numberUp", l.tooling_width_16ths AS "width16ths",
           l.tooling_length_16ths AS "length16ths",
           (SELECT t.location FROM tooling t WHERE t.id = l.tooling_id) AS "toolLocation"
    FROM purchase_order_lines l
    JOIN purchase_orders po ON po.po_no = l.po_no
    JOIN suppliers s ON s.code = po.supplier_code
    WHERE l.id = ${lineId} AND l.tooling_kind IS NOT NULL
  `.pipe(Effect.flatMap(decodeLines), Effect.orDie);
  if (!line) return;
  const what = label(line.kind);
  if (check === undefined) {
    return yield* refuse(
      line.repair
        ? `Line ${line.lineNo} is a ${what} back from repair: say whether it matches the ${line.kind === "die" ? "CAD" : "artwork"} and its condition`
        : `Line ${line.lineNo} is a ${what}: give its number, the shelf it goes on, and whether it matches the ${line.kind === "die" ? "CAD" : "artwork"}`,
    );
  }
  const location = check.location?.trim() ?? "";
  if (!line.repair && location === "") {
    return yield* refuse(`Line ${line.lineNo}: give the shelf the ${what} goes on`);
  }
  const checkNote = check.note?.trim() ?? "";
  let number = line.number;
  // The number marked on a new tool, as the receiver read it.
  if (line.toolingId === null && check.number !== undefined && check.number !== number) {
    const [inUse] = yield* sql`
      SELECT id, kind, number, condition FROM tooling
      WHERE kind = ${line.kind} AND upper(number) = upper(${check.number})
        AND condition <> 'retired'
    `.pipe(Effect.flatMap(decodeTools), Effect.orDie);
    if (inUse && upper(number) !== upper(check.number)) {
      return yield* refuse(
        `${line.kind === "die" ? "Die" : "Plate"} ${inUse.number} is already in the register: check the number marked on it`,
      );
    }
    yield* sql`
      UPDATE purchase_order_lines SET tooling_number = ${check.number} WHERE id = ${line.id}
    `.pipe(Effect.orDie);
    number = check.number;
  }
  yield* sql`
    UPDATE purchase_order_lines
    SET tooling_matches = ${check.matches}, tooling_check_note = ${checkNote},
        tooling_checked_by = ${userId}, tooling_checked_at = now()
    WHERE id = ${line.id}
  `.pipe(Effect.orDie);
  const note = line.repair
    ? `Repaired on PO ${line.poNo} line ${line.lineNo}`
    : `From PO ${line.poNo} line ${line.lineNo}`;

  let toolingId = line.toolingId;
  if (toolingId === null) {
    if (number === "") {
      return yield* refuse(
        `Line ${line.lineNo} is a new ${what} with no number: give the number marked on it`,
      );
    }
    yield* lockToolingNumber(sql, line.kind, number);
    const [inUse] = yield* sql`
      SELECT id, kind, number, condition FROM tooling
      WHERE kind = ${line.kind} AND upper(number) = upper(${number})
        AND condition <> 'retired'
      FOR UPDATE
    `.pipe(Effect.flatMap(decodeTools), Effect.orDie);
    if (inUse) {
      toolingId = inUse.id;
    } else {
      const [created] = yield* sql`
        INSERT INTO tooling ${sql.insert({
          kind: line.kind,
          number,
          description: line.description.trim(),
          die_type: line.kind === "die" ? line.dieType : null,
          colours: line.kind === "plate" ? [...line.colours] : [],
          maker: line.supplierName,
          condition: "good",
          condition_note: note,
        })}
        RETURNING id
      `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
      toolingId = created!.id;
    }
    yield* sql`
      UPDATE purchase_order_lines SET tooling_id = ${toolingId} WHERE id = ${line.id}
    `.pipe(Effect.orDie);
  }

  // Renew the tool. A retired one comes back into use only if nothing else carries its number.
  const condition = check.condition ?? "good";
  const patch: Record<string, unknown> = {
    // Whoever repairs a tool did not make it.
    ...(line.repair ? {} : { maker: line.supplierName }),
    condition_note: checkNote === "" ? note : `${note}: ${checkNote}`,
    updated_at: new Date(),
  };
  if (location !== "") patch.location = location;
  if (!line.repair) {
    if (line.numberUp > 0) patch.number_up = line.numberUp;
    if (line.width16ths > 0) patch.width_16ths = line.width16ths;
    if (line.length16ths > 0) patch.length_16ths = line.length16ths;
  }
  if (line.kind === "die" && line.dieType !== null) patch.die_type = line.dieType;
  if (line.kind === "plate" && line.colours.length > 0) patch.colours = [...line.colours];
  yield* sql`UPDATE tooling SET ${sql.update(patch)} WHERE id = ${toolingId}`.pipe(Effect.orDie);
  yield* sql`
    UPDATE tooling t SET condition = ${condition}, retired_on = NULL
    WHERE t.id = ${toolingId}
      AND NOT EXISTS (SELECT 1 FROM tooling o
                      WHERE o.kind = t.kind AND upper(o.number) = upper(t.number)
                        AND o.condition <> 'retired' AND o.id <> t.id)
  `.pipe(Effect.orDie);

  // Repaired, or replaced: it needs repair no more.
  yield* sql`
    UPDATE tooling_repairs
    SET repaired_at = now(), repaired_by = ${userId}, po_line_id = ${line.id},
        repaired_note = ${line.repair ? `Back from PO ${line.poNo} line ${line.lineNo}` : `Replaced on PO ${line.poNo} line ${line.lineNo}`}
    WHERE tooling_id = ${toolingId} AND repaired_at IS NULL
  `.pipe(Effect.orDie);
  // Unless it does not match what was ordered: then it needs sorting before it runs.
  if (!check.matches) {
    const drawing = line.kind === "die" ? "CAD" : "artwork";
    yield* sql`
      INSERT INTO tooling_repairs (tooling_id, note, flagged_by)
      VALUES (${toolingId},
              ${`Does not match the ${drawing} (PO ${line.poNo} line ${line.lineNo})${checkNote === "" ? "" : `: ${checkNote}`}`.slice(0, 500)},
              ${userId})
    `.pipe(Effect.orDie);
  }

  // Its CAD and the other files sent with it stay with it.
  yield* sql
    .unsafe(
      copyFilesSql(
        "tooling_id",
        "int",
        `a.po_no = ${line.poNo} AND (a.po_line_id = ${line.id} OR a.po_line_id IS NULL)`,
      ),
      [toolingId, null],
    )
    .pipe(Effect.orDie);

  // Name it on the line's items.
  if (line.specIds.length > 0) {
    const ref = sql.literal(line.kind === "die" ? "die_ref" : "print_ref");
    yield* sql`
      UPDATE spec_versions v SET ${ref} = (SELECT number FROM tooling WHERE id = ${toolingId})
      FROM specs s
      WHERE s.id IN ${sql.in(line.specIds)} AND v.spec_id = s.id
        AND v.version_no = s.latest_version
        AND upper(btrim(v.${ref})) IS DISTINCT FROM
            (SELECT upper(number) FROM tooling WHERE id = ${toolingId})
    `.pipe(Effect.orDie);
  }
});

const upper = (text: string) => text.toUpperCase();
