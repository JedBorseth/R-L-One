import {
  CurrentUser,
  Forbidden,
  ItemRunNote,
  NotFound,
  type UnknownReference,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { actorEmail, actorId } from "../shared/Actor.ts";
import { References } from "../shared/References.ts";

const { canChange: _canChange, ...noteFields } = ItemRunNote.fields;
const NoteRow = Schema.Struct({ ...noteFields, writtenById: Schema.NullOr(Schema.String) });
const decodeNotes = Schema.decodeUnknownEffect(Schema.Array(NoteRow));

/** The office may put anyone's note right; the floor only its own. */
const OFFICE = "production.edit";

/**
 * Notes for next time on an item (Trello card 102): written at the machine, shown on the job
 * screen whenever the item runs again.
 */
export class ItemRunNotes extends Context.Service<
  ItemRunNotes,
  {
    readonly list: (
      specNo: string,
    ) => Effect.Effect<ReadonlyArray<ItemRunNote>, NotFound, CurrentUser>;
    readonly add: (input: {
      readonly specNo: string;
      readonly machineCode?: string;
      readonly note: string;
      readonly woNo?: number;
      readonly operatorCode?: string;
    }) => Effect.Effect<ItemRunNote, NotFound | UnknownReference, CurrentUser>;
    readonly update: (
      id: number,
      note: string,
    ) => Effect.Effect<ItemRunNote, NotFound | Forbidden, CurrentUser>;
    readonly remove: (id: number) => Effect.Effect<void, NotFound | Forbidden, CurrentUser>;
  }
>()("rl-one/floor/ItemRunNotes") {
  static readonly layer = Layer.effect(
    ItemRunNotes,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const references = yield* References;

      const rows = (where: ReturnType<typeof sql.and>) =>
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
        `.pipe(Effect.flatMap(decodeNotes), Effect.orDie);

      const shown = Effect.fn("ItemRunNotes.shown")(function* (
        list: ReadonlyArray<typeof NoteRow.Type>,
      ) {
        const user = yield* CurrentUser;
        const office = user.can(OFFICE);
        return list.map(
          ({ writtenById, ...note }) =>
            new ItemRunNote({ ...note, canChange: office || writtenById === user.id }),
        );
      });

      const specId = Effect.fn("ItemRunNotes.specId")(function* (specNo: string) {
        const [row] = yield* sql<{ id: number }>`
          SELECT id FROM specs WHERE item_no = ${specNo}
        `.pipe(Effect.orDie);
        if (!row) return yield* new NotFound({ entity: "Spec", key: specNo });
        return row.id;
      });

      const one = Effect.fn("ItemRunNotes.one")(function* (id: number) {
        const [row] = yield* rows(sql.and([sql`n.id = ${id}`]));
        if (!row) return yield* new NotFound({ entity: "ItemRunNote", key: String(id) });
        return row;
      });

      /** The note, if the signed-in user may change it. */
      const changeable = Effect.fn("ItemRunNotes.changeable")(function* (id: number) {
        const row = yield* one(id);
        const user = yield* CurrentUser;
        if (!user.can(OFFICE) && row.writtenById !== user.id) {
          return yield* new Forbidden({ permission: OFFICE });
        }
        return row;
      });

      const list = Effect.fn("ItemRunNotes.list")(function* (specNo: string) {
        yield* specId(specNo);
        return yield* shown(yield* rows(sql.and([sql`s.item_no = ${specNo}`])));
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
        if (input.machineCode !== undefined) {
          const [machine] = yield* sql`
            SELECT code FROM machines WHERE code = ${input.machineCode}
          `.pipe(Effect.orDie);
          if (!machine) return yield* new NotFound({ entity: "Machine", key: input.machineCode });
        }
        if (input.woNo !== undefined) {
          const [job] = yield* sql`
            SELECT wo_no FROM works_orders WHERE wo_no = ${input.woNo}
          `.pipe(Effect.orDie);
          if (!job) return yield* new NotFound({ entity: "WorksOrder", key: String(input.woNo) });
        }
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
        return (yield* shown([yield* one(inserted!.id)]))[0]!;
      });

      const update = Effect.fn("ItemRunNotes.update")(function* (id: number, note: string) {
        yield* changeable(id);
        const by = yield* actorId;
        yield* sql`
          UPDATE item_run_notes SET note = ${note}, updated_by = ${by}, updated_at = now()
          WHERE id = ${id}
        `.pipe(Effect.orDie);
        return (yield* shown([yield* one(id)]))[0]!;
      });

      const remove = Effect.fn("ItemRunNotes.remove")(function* (id: number) {
        yield* changeable(id);
        yield* sql`DELETE FROM item_run_notes WHERE id = ${id}`.pipe(Effect.orDie);
      });

      return ItemRunNotes.of({ list, add, update, remove });
    }),
  );
}
