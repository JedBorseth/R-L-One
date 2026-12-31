/**
 * Specs (with their current version, quantity breaks and route), and the parts stock and
 * documents refer to: finished parts ("200247.001"), board sheets and anything else.
 */
import { itemNumber } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { SqlError } from "effect/sql/SqlError";
import { asPieceUnit } from "../sales/priceUnits.ts";
import { ensureCustomer } from "./accounts.ts";
import {
  blankLayout,
  boardPartNo,
  closure,
  finishedPartNo,
  handHoles,
  int,
  isoDate,
  joint,
  noteText,
  num,
  ORDERLINE_PART_NO,
  PSEUDO_MACHINES,
  parseBoardPartNo,
  parseFinishedPartNo,
  printMethod,
  routingMachines,
  scores,
  shroud,
  sixteenths,
  specStatus,
  text,
} from "./mapping.ts";
import {
  ensureCode,
  ensureMachine,
  ensureMaterial,
  ensureSupplier,
  ensureSupplierMaterial,
  findStyle,
  outsideProcessOf,
} from "./master.ts";
import {
  count,
  decodeIdRows,
  decodeIds,
  IMPORT_USER,
  ITEM_NUMBER_WARNINGS,
  ownership,
  type Run,
  record,
  remember,
  SPEC_SIZE_WARNING,
  warn,
} from "./Run.ts";
import {
  CustomerStockRow,
  listRows,
  reportRows,
  SpecListRow,
  type SpecRecord,
  StockBoardRow,
} from "./Snapshot.ts";

const decodeKeyed = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ key: Schema.String, id: Schema.Int })),
);

const decodeSpecs = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ specNo: Schema.Int, itemNo: Schema.String, id: Schema.Int })),
);

export const loadSpecIds = (run: Run) =>
  Effect.gen(function* () {
    const sql = run.sql;
    for (const r of yield* sql`
      SELECT spec_no AS "specNo", item_no AS "itemNo", id FROM specs WHERE spec_no IS NOT NULL
    `.pipe(Effect.flatMap(decodeSpecs), Effect.orDie)) {
      run.ids.specs.set(r.specNo, r.id);
      run.ids.itemNos.set(r.specNo, r.itemNo);
    }
    for (const r of yield* sql`
      SELECT s.spec_no || '/' || v.version_no AS key, v.id
      FROM spec_versions v JOIN specs s ON s.id = v.spec_id WHERE s.spec_no IS NOT NULL
    `.pipe(Effect.flatMap(decodeKeyed), Effect.orDie))
      run.ids.specVersions.set(r.key, r.id);
    for (const r of yield* sql`
      SELECT ${sql.literal(ORDERLINE_PART_NO)} AS key, t.id FROM parts t
      LEFT JOIN spec_versions v ON v.id = t.spec_version_id LEFT JOIN specs s ON s.id = v.spec_id
    `.pipe(Effect.flatMap(decodeKeyed), Effect.orDie))
      run.ids.parts.set(r.key, r.id);
    for (const r of yield* sql`
      SELECT m.grade || '|' || p.deckle_16ths || '|' || p.chop_16ths AS key, p.id
      FROM parts p JOIN materials m ON m.id = p.material_id
      WHERE p.kind = 'board' AND NOT p.is_trim
    `.pipe(Effect.flatMap(decodeKeyed), Effect.orDie))
      run.ids.boardParts.set(r.key, r.id);
  });

// ---- board parts -----------------------------------------------------------------------
const upsertPart = (run: Run, partNo: string, columns: Record<string, unknown>) =>
  Effect.gen(function* () {
    const [r] = yield* run.sql`
      INSERT INTO parts ${run.sql.insert({ part_no: partNo, ...columns })}
      ON CONFLICT (part_no) DO UPDATE SET ${run.sql.update(columns)}
      RETURNING id, (xmax = 0) AS inserted
    `.pipe(Effect.flatMap(decodeIdRows));
    count(run, "parts", r!.inserted ? "inserted" : "updated");
    run.ids.parts.set(partNo, r!.id);
    return r!.id;
  });

export const importBoardParts = Effect.fn("OrderlineImport.boardParts")(function* (run: Run) {
  for (const row of listRows(run.snapshot, "stock-board", StockBoardRow)) {
    const partNo = text(row.part_no);
    if (partNo === "") continue;
    yield* record(
      run,
      "parts",
      partNo,
      Effect.gen(function* () {
        const parsed = parseBoardPartNo(partNo);
        const grade = text(row.material) || parsed?.grade || "";
        const deckle16 = row.deckle != null ? sixteenths(row.deckle) : (parsed?.deckle16 ?? 0);
        const chop16 = row.chop != null ? sixteenths(row.chop) : (parsed?.chop16 ?? 0);
        if (grade === "" || deckle16 <= 0 || chop16 <= 0) {
          count(run, "parts", "skipped");
          warn(run, "Board sheets without a grade or size (not imported)", partNo);
          return;
        }
        const materialId = yield* ensureMaterial(run, grade);
        const id = yield* upsertPart(run, partNo, {
          kind: "board",
          description: text(row.description),
          material_id: materialId,
          deckle_16ths: deckle16,
          chop_16ths: chop16,
          is_stock_board: true,
          sheet_cost: num(row.sheet_cost),
          active: true,
        });
        run.ids.boardParts.set(`${grade}|${deckle16}|${chop16}`, id);
      }),
    );
  }
});

/** The board part a stock code or PO product names, created if missing. */
export const ensureBoardPart = (run: Run, value: string | null | undefined) =>
  Effect.gen(function* () {
    const raw = text(value);
    const known = run.ids.parts.get(raw);
    if (known !== undefined) return known;
    const parsed = parseBoardPartNo(raw);
    if (parsed === null) return null;
    const key = `${parsed.grade}|${parsed.deckle16}|${parsed.chop16}`;
    const byKey = run.ids.boardParts.get(key);
    if (byKey !== undefined) return byKey;
    const materialId = yield* ensureMaterial(run, parsed.grade);
    const partNo = boardPartNo(parsed.grade, parsed.deckle16, parsed.chop16);
    const id = yield* upsertPart(run, partNo, {
      kind: "board",
      description: raw,
      material_id: materialId,
      deckle_16ths: parsed.deckle16,
      chop_16ths: parsed.chop16,
      is_stock_board: false,
    });
    run.ids.boardParts.set(key, id);
    return id;
  });

/** A part that is neither a spec's nor a board sheet (bought-in sundries, charges). */
export const ensureOtherPart = (run: Run, partNo: string, description: string) =>
  Effect.gen(function* () {
    const known = run.ids.parts.get(partNo);
    if (known !== undefined) return known;
    return yield* upsertPart(run, partNo, { kind: "other", description });
  });

// ---- specs -----------------------------------------------------------------------------
const specDescription = (r: SpecRecord) => {
  const full = text(r.notes?.full_description);
  if (full) return full;
  const s = r.spec;
  const size = [s.length, s.width, s.depth].map((v) => num(v)).filter((v) => v > 0);
  return [`${text(s.style)}${text(s.flute)}`, size.join(" x ")].filter(Boolean).join(" ");
};

/** RL One holds at most this many score parts each way. */
const MAX_SCORES = 12;

/** A whole number of at least `least`, or `least` when OrderlineBOX has none. */
const whole = (value: number | null | undefined, least: number) =>
  Math.max(least, Math.round(num(value, least)));

/** One way's scores, or none when there are more than RL One holds. */
const blankScores = (
  run: Run,
  specRef: string,
  parts: ReadonlyArray<number> | null | undefined,
) => {
  const out = scores(parts);
  if (out.length <= MAX_SCORES) return out;
  warn(run, `Specs with more than ${MAX_SCORES} scores one way (left blank)`, specRef);
  return [];
};

/** Report scores that don't add up to the blank they are on. A sixteenth out is rounding. */
const checkScores = (
  run: Run,
  specRef: string,
  way: string,
  parts: ReadonlyArray<number>,
  blank16: number,
) => {
  const total = parts.reduce((a, b) => a + b, 0);
  if (total > 0 && Math.abs(total - blank16) > 1)
    warn(
      run,
      SPEC_SIZE_WARNING,
      `${specRef}: ${way} scores total ${total / 16}", blank is ${blank16 / 16}"`,
    );
};

const versionColumns = (run: Run, r: SpecRecord) =>
  Effect.gen(function* () {
    const s = r.spec;
    const status = specStatus(s.status);
    if (status === null)
      warn(run, "Unknown spec status (set to pending)", `${s.spec_ref}: ${text(s.status)}`);
    let supplierMaterialId: number | null = null;
    if (text(s.material) !== "") {
      const materialId = yield* ensureMaterial(run, text(s.material));
      const supplier = yield* ensureSupplier(run, s.supplier);
      if (supplier !== null)
        supplierMaterialId = yield* ensureSupplierMaterial(run, materialId, supplier);
    }
    const colours = (s.colours ?? []).map((c) => text(c)).filter((c) => c !== "");
    if (colours.length > 5) warn(run, "Specs with more than 5 colours (first 5 kept)", s.spec_ref);
    const notes = r.notes;
    const stockBoard = text(s.stock_board);
    const stockBoardPartId = stockBoard === "" ? null : yield* ensureBoardPart(run, stockBoard);
    if (stockBoard !== "" && stockBoardPartId === null)
      warn(run, "Specs whose stock board was not recognised", `${s.spec_ref}: ${stockBoard}`);
    const mill = blankScores(run, s.spec_ref, s.scores_first_way);
    const cross = blankScores(run, s.spec_ref, s.scores_second_way);
    const blank = blankLayout({
      width: sixteenths(s.blank_width),
      length: sixteenths(s.blank_length),
      trimDeckle: sixteenths(s.trim_deckle),
      trimChop: sixteenths(s.trim_chop),
      outDeckle: whole(s.number_out_deckle, 1),
      outChop: whole(s.number_out_chop, 1),
      blanksPerSheet: whole(s.blanks_per_sheet, 1),
      millScores: mill,
      crossScores: cross,
      stockBoard: parseBoardPartNo(stockBoard),
    });
    checkScores(run, s.spec_ref, "width", mill, blank.blankWidth16ths);
    checkScores(run, s.spec_ref, "length", cross, blank.blankLength16ths);
    if (!blank.laidOut)
      warn(
        run,
        "Specs whose blanks do not fit their stock board side by side (check the number out)",
        s.spec_ref,
      );
    const holes = handHoles(s.hand_holes);
    const cover = shroud(s.base_shroud);
    if (holes === null || cover === null)
      warn(run, "Unknown hand holes or shroud (set to none)", s.spec_ref);
    return {
      status: status ?? "pending",
      customer_ref: text(s.customer_ref),
      alt_ref: text(s.alt_spec_ref),
      description: specDescription(r),
      style_id: yield* findStyle(run, s.style, s.flute),
      length_16ths: sixteenths(s.length),
      width_16ths: sixteenths(s.width),
      depth_16ths: sixteenths(s.depth),
      joint: joint(s.joint) ?? "internal",
      closure: closure(s.closure) ?? "none",
      die_cut: s.die_cut === true,
      die_ref: text(s.die_ref),
      glue_flap_16ths: sixteenths(s.glue_flap),
      blank_width_16ths: blank.blankWidth16ths,
      blank_length_16ths: blank.blankLength16ths,
      mill_scores_16ths: mill,
      cross_scores_16ths: cross,
      number_out_deckle: blank.numberOutDeckle,
      number_out_chop: blank.numberOutChop,
      sheet_deckle_16ths: blank.sheetDeckle16ths,
      sheet_chop_16ths: blank.sheetChop16ths,
      trim_deckle_16ths: sixteenths(s.trim_deckle),
      trim_chop_16ths: sixteenths(s.trim_chop),
      stock_board_part_id: stockBoardPartId,
      hand_holes: holes ?? "none",
      supplier_material_id: supplierMaterialId,
      printed: s.printed === true,
      print_method: printMethod(s.print_method),
      print_ref: text(s.print_ref),
      colours: colours.slice(0, 5),
      pallet_type_code: yield* ensureCode(run, "pallet_type", s.pallet),
      pallet_qty: Math.max(0, Math.round(num(s.pallet_qty))),
      bundled: s.bundled === true,
      bundle_qty: Math.max(0, Math.round(num(s.bundle_qty))),
      labels_per_pallet: whole(s.labels_per_pallet, 0),
      straps: whole(s.straps, 0),
      max_pallet_height_16ths: sixteenths(s.max_height_in),
      overhang: s.overhang === true,
      shrink_wrap: s.shrinkwrap === true,
      shroud: cover ?? "none",
      bought_in: s.bought_in === true,
      price_unit_code: yield* asPieceUnit(
        run.sql,
        (yield* ensureCode(run, "unit", text(s.price_unit) || "EAC")) ?? "EAC",
      ),
      job_notes: noteText(notes?.job_notes),
      special_requirements: noteText(notes?.special_requirements),
      external_notes: [
        noteText(notes?.external_charges_notes),
        noteText(notes?.external_requirements),
      ]
        .filter(Boolean)
        .join("\n"),
      updated_at: new Date(),
    };
  });

/** The route of a spec version from its routing ("JMP ~ GL1"), at seq 10, 20, ... */
const writeRoute = (run: Run, versionId: number, routing: string | null | undefined) =>
  Effect.gen(function* () {
    const machines = routingMachines(routing);
    yield* run.sql`DELETE FROM spec_route_ops WHERE spec_version_id = ${versionId}`;
    let seq = 0;
    for (const m of machines) {
      if (PSEUDO_MACHINES.has(m)) continue;
      const machine = yield* ensureMachine(run, m);
      if (machine === null) {
        warn(run, "Routing steps RL One cannot hold (dropped)", `${m} in ${text(routing)}`);
        continue;
      }
      seq += 10;
      yield* run.sql`
        INSERT INTO spec_route_ops (spec_version_id, seq, machine_code, operation_code,
                                    setup_minutes, run_speed, operators, outside_process_code)
        SELECT ${versionId}, ${seq}, code, operation_code, setup_minutes, run_speed, operators,
               ${outsideProcessOf(run, machine)}::text
        FROM machines WHERE code = ${machine}
      `;
      count(run, "spec_route_ops", "inserted");
    }
  });

/**
 * A price's markup. The old system's field holds three digits, so 1,269% came over as 269%: the
 * cost and price beside it say what it is. Otherwise its own figure stands, as staff typed it.
 */
export const markupOf = (p: {
  readonly total_cost_per_1000?: number | null | undefined;
  readonly markup_pct?: number | null | undefined;
  readonly sell_price_each?: number | null | undefined;
}): number | null => {
  const given = p.markup_pct ?? null;
  const cost = p.total_cost_per_1000 ?? 0;
  if (given === null || cost <= 0 || p.sell_price_each == null) return given;
  const real = Math.round((p.sell_price_each / (cost / 1000) - 1) * 10_000) / 100;
  // Short by whole thousands, give or take the rounding of the price and the markup.
  const lost = real - given;
  const off = Math.abs(lost - Math.round(lost / 1000) * 1000);
  return lost >= 970 && off <= 30 ? real : given;
};

const writeQtyBreaks = (run: Run, versionId: number, r: SpecRecord) =>
  Effect.gen(function* () {
    const priced = (r.prices?.prices ?? []).filter((p) => num(p.quantity) > 0);
    const breaks =
      priced.length > 0
        ? priced.map((p) => ({
            quantity: Math.round(num(p.quantity)),
            total_cost_per_1000: p.total_cost_per_1000 ?? null,
            markup_pct: markupOf(p),
            price_each:
              p.sell_price_each != null && p.sell_price_each >= 0 ? p.sell_price_each : null,
          }))
        : (r.spec.quantities ?? [])
            .filter((q) => q > 0)
            .map((q) => ({
              quantity: Math.round(q),
              total_cost_per_1000: null,
              markup_pct: null,
              price_each: null,
            }));
    if (breaks.length > 10)
      warn(run, "Specs with more than 10 quantity breaks (first 10 kept)", r.spec.spec_ref);
    yield* run.sql`DELETE FROM spec_qty_breaks WHERE spec_version_id = ${versionId}`;
    for (const [i, b] of breaks.slice(0, 10).entries()) {
      yield* run.sql`
        INSERT INTO spec_qty_breaks ${run.sql.insert({ spec_version_id: versionId, seq: i + 1, ...b })}
      `;
      count(run, "spec_qty_breaks", "inserted");
    }
  });

/**
 * The letters of customers whose items have old numbers, so their new ones carry on with them.
 * Letters staff already gave a customer stay, and no two customers share any.
 */
const importItemPrefixes = Effect.fn("OrderlineImport.itemPrefixes")(function* (run: Run) {
  for (const [code, prefix] of run.oldItems.prefixes) {
    yield* record(
      run,
      "customers",
      code,
      Effect.gen(function* () {
        // The account's code now: staff may have changed it in RL One since it was imported.
        const account = yield* ensureCustomer(run, code);
        if (account === null) return;
        yield* run.sql`
          UPDATE customers SET item_prefix = ${prefix}
          WHERE code = ${account} AND item_prefix IS NULL
            AND NOT EXISTS (SELECT 1 FROM customers WHERE item_prefix = ${prefix})
        `;
      }),
    );
  }
});

/**
 * The item number for a spec: the one staff wrote in OrderlineBOX, else the customer's next
 * new one. An earlier import's number stays, unless it is only the OrderlineBOX number that
 * specs had before items had numbers of their own.
 */
const itemNoFor = (run: Run, specNo: number, customer: string) =>
  Effect.gen(function* () {
    const current = run.ids.itemNos.get(specNo);
    if (current !== undefined && current !== String(specNo)) return current;
    const old = run.oldItems.numbers.get(specNo);
    if (old !== undefined) {
      const taken = yield* run.sql`
        SELECT id FROM specs WHERE item_no = ${old}
        UNION ALL SELECT id FROM quotes WHERE item_no = ${old} OR reference = ${old}
        UNION ALL
        -- A number another item had; one this spec had itself is still its own.
        SELECT f.spec_id FROM spec_former_item_nos f
        WHERE f.former_item_no = ${old}
          AND NOT EXISTS (SELECT 1 FROM specs s WHERE s.id = f.spec_id AND s.spec_no = ${specNo})
      `.pipe(Effect.flatMap(decodeIds));
      if (taken.length === 0) {
        if (run.oldItems.shared.has(specNo))
          warn(run, ITEM_NUMBER_WARNINGS.shared, `${specNo}: ${old}`);
        return old;
      }
    }
    const next = yield* run.itemNumbers.next(customer);
    if (old === undefined) warn(run, ITEM_NUMBER_WARNINGS.unclear, `${specNo}: ${next}`);
    else warn(run, ITEM_NUMBER_WARNINGS.taken, `${specNo}: ${next}, not ${old}`);
    return next;
  });

/** The spec's row, created or updated; returns its id. */
const upsertSpec = (run: Run, specNo: number, customer: string, createdOn: string | null) =>
  Effect.gen(function* () {
    const itemNo = yield* itemNoFor(run, specNo, customer);
    const [r] = yield* run.sql`
      INSERT INTO specs ${run.sql.insert({
        item_no: itemNo,
        spec_no: specNo,
        customer_code: customer,
        created_by: IMPORT_USER.id,
        ...(createdOn ? { created_at: createdOn } : {}),
      })}
      ON CONFLICT (spec_no) DO UPDATE
        SET customer_code = EXCLUDED.customer_code, item_no = EXCLUDED.item_no
      RETURNING id, (xmax = 0) AS inserted
    `.pipe(Effect.flatMap(decodeIdRows));
    count(run, "specs", r!.inserted ? "inserted" : "updated");
    // A spec imported before items had numbers: its finished parts take the new one too.
    if (!r!.inserted && run.ids.itemNos.get(specNo) !== itemNo)
      yield* run.sql`
        UPDATE parts p SET part_no = item_number(${itemNo}, v.version_no)
        FROM spec_versions v
        WHERE p.spec_version_id = v.id AND v.spec_id = ${r!.id} AND p.kind = 'finished'
      `;
    run.ids.specs.set(specNo, r!.id);
    run.ids.itemNos.set(specNo, itemNo);
    yield* remember(run, "spec", String(specNo), r!.id);
    return r!.id;
  });

const upsertVersion = (
  run: Run,
  specNo: number,
  specId: number,
  versionNo: number,
  columns: Record<string, unknown>,
) =>
  Effect.gen(function* () {
    const [r] = yield* run.sql`
      INSERT INTO spec_versions ${run.sql.insert({
        spec_id: specId,
        version_no: versionNo,
        ...columns,
        created_by: IMPORT_USER.id,
      })}
      ON CONFLICT (spec_id, version_no) DO UPDATE SET ${run.sql.update(columns)}
      RETURNING id, (xmax = 0) AS inserted
    `.pipe(Effect.flatMap(decodeIdRows));
    count(run, "spec_versions", r!.inserted ? "inserted" : "updated");
    run.ids.specVersions.set(`${specNo}/${versionNo}`, r!.id);
    yield* run.sql`
      UPDATE specs SET latest_version = GREATEST(latest_version, ${versionNo}) WHERE id = ${specId}
    `;
    return r!.id;
  });

const upsertFinishedPart = (
  run: Run,
  specNo: number,
  versionNo: number,
  versionId: number,
  customer: string,
  description: string,
) =>
  Effect.gen(function* () {
    const columns = {
      part_no: itemNumber(run.ids.itemNos.get(specNo)!, versionNo),
      kind: "finished",
      description,
      customer_code: customer,
    };
    const [r] = yield* run.sql`
      INSERT INTO parts ${run.sql.insert({ spec_version_id: versionId, ...columns })}
      ON CONFLICT (spec_version_id) DO UPDATE SET ${run.sql.update(columns)}
      RETURNING id, (xmax = 0) AS inserted
    `.pipe(Effect.flatMap(decodeIdRows));
    count(run, "parts", r!.inserted ? "inserted" : "updated");
    run.ids.parts.set(finishedPartNo(specNo, versionNo), r!.id);
    return r!.id;
  });

export const importSpecs = Effect.fn("OrderlineImport.specs")(function* (run: Run) {
  const created = new Map<string, string>();
  for (const row of listRows(run.snapshot, "specifications", SpecListRow)) {
    const date = isoDate(row.date);
    if (date) created.set(text(row.spec_ref), date);
  }
  yield* importItemPrefixes(run);
  // Old item numbers first, so no new one takes a number that an old item has.
  const isOld = (spec: (typeof run.snapshot.specs)[number]) =>
    run.oldItems.numbers.has(int(spec.data.spec.spec_ref) ?? -1);
  const ordered = [
    ...run.snapshot.specs.filter(isOld),
    ...run.snapshot.specs.filter((s) => !isOld(s)),
  ];
  for (const stored of ordered) {
    const r = stored.data;
    const specNo = int(r.spec.spec_ref);
    if (specNo === null) {
      count(run, "specs", "skipped");
      warn(run, "Specs with a reference RL One cannot hold (not imported)", r.spec.spec_ref);
      continue;
    }
    if (ownership(run, "spec", String(specNo), run.ids.specs.has(specNo)) === "foreign") {
      count(run, "specs", "skipped");
      warn(run, "Already in RL One, not from an import (left as is)", `spec ${specNo}`);
      continue;
    }
    if (text(r.spec.customer) === "") {
      count(run, "specs", "skipped");
      warn(run, "Specs with no customer (not imported)", String(specNo));
      continue;
    }
    if (stored.complete === false || r.prices == null)
      warn(run, "Specs read without their prices or notes", String(specNo));
    yield* record(
      run,
      "specs",
      String(specNo),
      Effect.gen(function* () {
        const customer = yield* ensureCustomer(run, r.spec.customer);
        if (customer === null) {
          count(run, "specs", "skipped");
          warn(run, "Specs with no customer (not imported)", String(specNo));
          return;
        }
        const versionNo = Math.max(1, Math.round(num(r.spec.version, 1)));
        const specId = yield* upsertSpec(
          run,
          specNo,
          customer,
          created.get(r.spec.spec_ref) ?? null,
        );
        const columns = yield* versionColumns(run, r);
        const versionId = yield* upsertVersion(run, specNo, specId, versionNo, columns);
        yield* writeQtyBreaks(run, versionId, r);
        yield* writeRoute(run, versionId, r.spec.routing);
        yield* upsertFinishedPart(run, specNo, versionNo, versionId, customer, columns.description);
      }),
    );
  }
});

/**
 * The finished part a document names, e.g. "200247.001". OrderlineBOX reads give only a
 * spec's current version, so an earlier version an old order or pallet still names is made
 * from the current one (and reported); a spec missing altogether gets a bare version.
 */
export const ensureFinishedPart = (
  run: Run,
  partNo: string,
  customerValue: string | null,
  description: string,
): Effect.Effect<number | null, SqlError> =>
  Effect.gen(function* () {
    const known = run.ids.parts.get(partNo);
    if (known !== undefined) return known;
    const parsed = parseFinishedPartNo(partNo);
    if (parsed === null) return null;
    const { specNo, versionNo } = parsed;
    const customer = yield* ensureCustomer(run, customerValue);
    let specId = run.ids.specs.get(specNo);
    if (specId === undefined) {
      if (customer === null) return null;
      specId = yield* upsertSpec(run, specNo, customer, null);
      warn(run, "Specs named by records but not in the snapshot (bare spec made)", String(specNo));
    }
    let versionId = run.ids.specVersions.get(`${specNo}/${versionNo}`);
    if (versionId === undefined) {
      const [from] = yield* run.sql`
        SELECT id FROM spec_versions WHERE spec_id = ${specId} ORDER BY version_no DESC LIMIT 1
      `.pipe(Effect.flatMap(decodeIds));
      if (from) {
        const [copy] = yield* run.sql`
          INSERT INTO spec_versions (spec_id, version_no, status, customer_ref, alt_ref,
            description, classification_code, style_id, length_16ths, width_16ths,
            depth_16ths, joint, closure, glue_flap_16ths, number_out_deckle, number_out_chop,
            die_cut, die_ref, supplier_material_id, stock_board_part_id, blank_width_16ths,
            blank_length_16ths, printed, print_method, print_ref, colours, pallet_type_code,
            pallet_qty, bundled, bundle_qty, bought_in, bought_in_type, price_unit_code,
            mill_scores_16ths, cross_scores_16ths, trim_deckle_16ths, trim_chop_16ths,
            sheet_deckle_16ths, sheet_chop_16ths,
            hand_holes, labels_per_pallet, straps, max_pallet_height_16ths, overhang,
            shrink_wrap, shroud, job_notes,
            special_requirements, external_notes, version_reason, created_by)
          SELECT spec_id, ${versionNo}, status, customer_ref, alt_ref, description,
            classification_code, style_id, length_16ths, width_16ths, depth_16ths, joint,
            closure, glue_flap_16ths, number_out_deckle, number_out_chop, die_cut, die_ref,
            supplier_material_id, stock_board_part_id, blank_width_16ths, blank_length_16ths,
            printed, print_method, print_ref, colours, pallet_type_code, pallet_qty, bundled,
            bundle_qty, bought_in, bought_in_type, price_unit_code,
            mill_scores_16ths, cross_scores_16ths, trim_deckle_16ths, trim_chop_16ths,
            sheet_deckle_16ths, sheet_chop_16ths,
            hand_holes, labels_per_pallet, straps, max_pallet_height_16ths, overhang,
            shrink_wrap, shroud, job_notes,
            special_requirements, external_notes,
            'Imported from OrderlineBOX: an earlier version, details copied from version '
              || version_no,
            ${IMPORT_USER.id}
          FROM spec_versions WHERE id = ${from.id}
          RETURNING id
        `.pipe(Effect.flatMap(decodeIds));
        versionId = copy!.id;
        warn(run, "Earlier spec versions made from the current one", partNo);
      } else {
        const [bare] = yield* run.sql`
          INSERT INTO spec_versions (spec_id, version_no, description, version_reason, created_by)
          VALUES (${specId}, ${versionNo}, ${description},
                  'Imported from OrderlineBOX: named by a record, spec not read', ${IMPORT_USER.id})
          RETURNING id
        `.pipe(Effect.flatMap(decodeIds));
        versionId = bare!.id;
      }
      count(run, "spec_versions", "inserted");
      run.ids.specVersions.set(`${specNo}/${versionNo}`, versionId);
      yield* run.sql`
        UPDATE specs SET latest_version = GREATEST(latest_version, ${versionNo}) WHERE id = ${specId}
      `;
    }
    const owner = customer ?? (yield* specCustomer(run, specId));
    return yield* upsertFinishedPart(run, specNo, versionNo, versionId, owner, description);
  });

const decodeCustomer = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ customer_code: Schema.String })),
);
const specCustomer = (run: Run, specId: number) =>
  run.sql`SELECT customer_code FROM specs WHERE id = ${specId}`.pipe(
    Effect.flatMap((rows) => decodeCustomer(rows).pipe(Effect.orDie)),
    Effect.map((rows) => rows[0]!.customer_code),
  );

/** Any part a document or pallet names: a spec part, a board sheet, or something else. */
export const ensurePart = (
  run: Run,
  value: string | null | undefined,
  options: { customer?: string | null; description?: string; board?: boolean } = {},
): Effect.Effect<number | null, SqlError> =>
  Effect.gen(function* () {
    const partNo = text(value);
    if (partNo === "") return null;
    const known = run.ids.parts.get(partNo);
    if (known !== undefined) return known;
    if (parseFinishedPartNo(partNo) && !options.board)
      return yield* ensureFinishedPart(
        run,
        partNo,
        options.customer ?? null,
        options.description ?? "",
      );
    if (options.board || parseBoardPartNo(partNo)) {
      const board = yield* ensureBoardPart(run, partNo);
      if (board !== null) return board;
    }
    return yield* ensureOtherPart(run, partNo, options.description ?? "");
  });

// ---- minimum stock ---------------------------------------------------------------------
/**
 * Each finished part's minimum stock, from OrderlineBOX's customer stock status report
 * (`other_reports`). Zero there means none was set, which leaves RL One's value alone.
 */
export const importMinimumStock = Effect.fn("OrderlineImport.minimumStock")(function* (run: Run) {
  for (const row of reportRows(run.snapshot, "customer-stock-status", CustomerStockRow)) {
    const partNo = text(row.spec_ref);
    const minimum = num(row.min_stock);
    const partId = run.ids.parts.get(partNo);
    if (minimum <= 0 || partId === undefined) continue;
    yield* record(
      run,
      "parts",
      partNo,
      Effect.gen(function* () {
        yield* run.sql`UPDATE parts SET min_stock = ${minimum} WHERE id = ${partId}`;
        count(run, "parts (minimum stock)", "updated");
      }),
    );
  }
});
