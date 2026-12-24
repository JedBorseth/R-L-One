import { InvalidState, NotFound, type ToolingLineInput, ValidationFailed } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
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
 * A tooling line has arrived: its die or plates go in the register and onto its items. A new
 * tool is added under the line's number (or, when a tool in use already has that number, that
 * tool is renewed); a replacement or spare renews the tool it names: back in good condition,
 * the supplier as its maker, and the line's die type or colours. Each item on the line then
 * names the tool (its latest version's die or plate reference). A new tool needs its number:
 * without one the receipt is refused. A repair (Trello card 105) only puts the tool back in good
 * condition. Whatever renews a tool clears its repair flag, recorded against the line and
 * `userId`, who received it.
 */
export const receiveToolingLine = Effect.fn("toolingLines.receive")(function* (
  sql: SqlClient.SqlClient,
  lineId: number,
  userId: string | null = null,
) {
  const [line] = yield* sql`
    SELECT l.id, l.po_no AS "poNo", l.line_no AS "lineNo", l.description,
           l.tooling_kind AS kind, l.tooling_id AS "toolingId", l.tooling_repair AS repair,
           l.tooling_number AS number,
           l.tooling_die_type AS "dieType", l.tooling_colours AS colours,
           l.tooling_spec_ids AS "specIds", s.name AS "supplierName"
    FROM purchase_order_lines l
    JOIN purchase_orders po ON po.po_no = l.po_no
    JOIN suppliers s ON s.code = po.supplier_code
    WHERE l.id = ${lineId} AND l.tooling_kind IS NOT NULL
  `.pipe(Effect.flatMap(decodeLines), Effect.orDie);
  if (!line) return;
  const note = line.repair
    ? `Repaired on PO ${line.poNo} line ${line.lineNo}`
    : `From PO ${line.poNo} line ${line.lineNo}`;

  let toolingId = line.toolingId;
  if (toolingId === null) {
    if (line.number === "") {
      return yield* refuse(
        `Line ${line.lineNo} is a new ${label(line.kind)} with no number: give it its number on the PO line before receiving it`,
      );
    }
    yield* lockToolingNumber(sql, line.kind, line.number);
    const [inUse] = yield* sql`
      SELECT id, kind, number, condition FROM tooling
      WHERE kind = ${line.kind} AND upper(number) = upper(${line.number})
        AND condition <> 'retired'
      FOR UPDATE
    `.pipe(Effect.flatMap(decodeTools), Effect.orDie);
    if (inUse) {
      toolingId = inUse.id;
    } else {
      const [created] = yield* sql`
        INSERT INTO tooling ${sql.insert({
          kind: line.kind,
          number: line.number,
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
  const patch: Record<string, unknown> = {
    // Whoever repairs a tool did not make it.
    ...(line.repair ? {} : { maker: line.supplierName }),
    condition_note: note,
    updated_at: new Date(),
  };
  if (line.kind === "die" && line.dieType !== null) patch.die_type = line.dieType;
  if (line.kind === "plate" && line.colours.length > 0) patch.colours = [...line.colours];
  yield* sql`UPDATE tooling SET ${sql.update(patch)} WHERE id = ${toolingId}`.pipe(Effect.orDie);
  yield* sql`
    UPDATE tooling t SET condition = 'good', retired_on = NULL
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
