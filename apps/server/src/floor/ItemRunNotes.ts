import { CurrentUser, Forbidden, ItemRunNote } from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import { actorEmail, actorId } from "../shared/Actor.ts";
import { References } from "../shared/References.ts";
import { notFound } from "../shared/refusals.ts";
import { rowsAs } from "../shared/rows.ts";
import { oneOr, requireRecord } from "../shared/sqlParts.ts";

const { canChange: _canChange, ...noteFields } = ItemRunNote.fields;
const NoteRow = Schema.Struct({ ...noteFields, writtenById: Schema.NullOr(Schema.String) });
const readNotes = rowsAs(NoteRow);

/** The office may put anyone's note right; the floor only its own. */
const OFFICE = "production.edit";

/** Notes written at the machine, shown on the job screen whenever the item runs again. */
export class ItemRunNotes extends Context.Service<ItemRunNotes>()("rl-one/floor/ItemRunNotes", {
  make: Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const references = yield* References;

    const rows = (where: Statement.Fragment) =>
      sql`
          SELECT n.id, s.item_no AS "specNo", n.machine_code AS "machineCode", n.note,
                 n.wo_no AS "woNo",
                 coalesce(nullif(op.description, ''), op.code) AS "operatorName",
                 coalesce(nullif(wu.name, ''), wu.email, '') AS "writtenBy",
                 n.written_at AS "writtenAt", n.written_by AS "writtenById",
                 coalesce(nullif(uu.name, ''), uu.email) AS "updatedBy",
                 n.updated_at AS "updatedAt"
          FROM item_run_notes n
          JOIN specs s ON s.id = n.spec_id
          LEFT JOIN reference_codes op ON op.kind = 'operator' AND op.code = n.operator_code
          LEFT JOIN auth_user wu ON wu.id = n.written_by
          LEFT JOIN auth_user uu ON uu.id = n.updated_by
          WHERE ${where}
          ORDER BY n.written_at DESC, n.id DESC
        `.pipe(readNotes);

    const shown = ({ writtenById, ...note }: typeof NoteRow.Type) =>
      CurrentUser.useSync(
        (user) =>
          new ItemRunNote({ ...note, canChange: user.can(OFFICE) || writtenById === user.id }),
      );

    const specId = (specNo: string) =>
      sql<{ id: number }>`SELECT id FROM specs WHERE item_no = ${specNo}`.pipe(
        Effect.orDie,
        oneOr(notFound("Spec", specNo)),
        Effect.map((row) => row.id),
      );

    const one = (id: number) =>
      rows(sql`n.id = ${id}`).pipe(oneOr(notFound("ItemRunNote", id)), Effect.flatMap(shown));

    const requireChangeable = Effect.fn("ItemRunNotes.requireChangeable")(function* (id: number) {
      if (!(yield* one(id)).canChange) return yield* new Forbidden({ permission: OFFICE });
    });

    const list = Effect.fn("ItemRunNotes.list")(function* (specNo: string) {
      yield* specId(specNo);
      return yield* Effect.forEach(yield* rows(sql`s.item_no = ${specNo}`), shown);
    });

    const add = Effect.fn("ItemRunNotes.add")(function* (input: {
      readonly specNo: string;
      readonly machineCode?: string;
      readonly note: string;
      readonly woNo?: number;
      readonly operatorCode?: string;
    }) {
      yield* references.check("operatorCode", "operator", input.operatorCode);
      const spec = yield* specId(input.specNo);
      yield* requireRecord(sql, "Machine", ["machines", "code"], input.machineCode);
      yield* requireRecord(sql, "WorksOrder", ["works_orders", "wo_no"], input.woNo);
      // The account's own operator when it is linked to one and none was picked.
      const email = yield* actorEmail;
      const [linked] =
        input.operatorCode === undefined
          ? yield* sql<{ operatorCode: string }>`
                SELECT a.operator_code AS "operatorCode" FROM operator_accounts a
                JOIN reference_codes r
                  ON r.kind = 'operator' AND r.code = a.operator_code AND r.active
                WHERE a.email = ${email}
              `.pipe(Effect.orDie)
          : [];
      const by = yield* actorId;
      const [inserted] = yield* sql<{ id: number }>`
          INSERT INTO item_run_notes ${sql.insert({
            spec_id: spec,
            machine_code: input.machineCode ?? null,
            note: input.note,
            wo_no: input.woNo ?? null,
            operator_code: input.operatorCode ?? linked?.operatorCode ?? null,
            written_by: by,
          })}
          RETURNING id
        `.pipe(Effect.orDie);
      return yield* one(inserted!.id);
    });

    const update = Effect.fn("ItemRunNotes.update")(function* (id: number, note: string) {
      yield* requireChangeable(id);
      const by = yield* actorId;
      yield* sql`
          UPDATE item_run_notes SET note = ${note}, updated_by = ${by}, updated_at = now()
          WHERE id = ${id}
        `.pipe(Effect.orDie);
      return yield* one(id);
    });

    const remove = Effect.fn("ItemRunNotes.remove")(function* (id: number) {
      yield* requireChangeable(id);
      yield* sql`DELETE FROM item_run_notes WHERE id = ${id}`.pipe(Effect.orDie);
    });

    return { list, add, update, remove };
  }),
}) {
  static readonly layer = Layer.effect(ItemRunNotes, ItemRunNotes.make);
}
