import {
  type AddSpecDocumentInput,
  type CurrentUser,
  NotFound,
  SpecDocument,
  type UpdateSpecDocumentInput,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { actorId } from "../shared/Actor.ts";

const decodeDocuments = Schema.decodeUnknownEffect(Schema.Array(SpecDocument));
const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));

const DOCUMENT_COLUMNS = `
  d.id, s.item_no AS "specNo", d.reference, d.url, d.notes,
  d.remind_on_job_sheet AS "remindOnJobSheet",
  d.remind_on_acknowledgement AS "remindOnAcknowledgement", d.created_at AS "createdAt"`;

/** A link must say where it goes: a web address or a file share, not loose text. */
const checkUrl = (url: string | undefined) =>
  url === undefined || url.trim() === "" || /^(https?:\/\/|\\\\|file:)/i.test(url.trim())
    ? Effect.void
    : Effect.fail(
        new ValidationFailed({
          message: "the link must start with http://, https://, file: or \\\\ (a file share)",
        }),
      );

/**
 * Documents attached to a spec (OrderlineBOX PCKt001g): a reference, a link to where the
 * document is kept, notes, and whether the job sheet and acknowledgement remind staff of it.
 * They belong to the spec, not one version, as OrderlineBOX keeps them.
 */
export class SpecDocumentRepo extends Context.Service<
  SpecDocumentRepo,
  {
    readonly list: (specNo: string) => Effect.Effect<ReadonlyArray<SpecDocument>, NotFound>;
    readonly add: (
      input: AddSpecDocumentInput,
    ) => Effect.Effect<SpecDocument, NotFound | ValidationFailed, CurrentUser>;
    readonly update: (
      input: UpdateSpecDocumentInput,
    ) => Effect.Effect<SpecDocument, NotFound | ValidationFailed>;
    readonly remove: (id: number) => Effect.Effect<void, NotFound>;
  }
>()("rl-one/specs/SpecDocumentRepo") {
  static readonly layer = Layer.effect(
    SpecDocumentRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const specId = Effect.fn("SpecDocumentRepo.specId")(function* (specNo: string) {
        const [row] = yield* sql`SELECT id FROM specs WHERE item_no = ${specNo}`.pipe(
          Effect.flatMap(decodeIds),
          Effect.orDie,
        );
        if (!row) return yield* new NotFound({ entity: "Spec", key: specNo });
        return row.id;
      });

      const read = Effect.fn("SpecDocumentRepo.read")(function* (id: number) {
        const [row] = yield* sql`
          SELECT ${sql.literal(DOCUMENT_COLUMNS)}
          FROM spec_documents d JOIN specs s ON s.id = d.spec_id WHERE d.id = ${id}
        `.pipe(Effect.flatMap(decodeDocuments), Effect.orDie);
        if (!row) return yield* new NotFound({ entity: "SpecDocument", key: String(id) });
        return row;
      });

      const list = Effect.fn("SpecDocumentRepo.list")(function* (specNo: string) {
        const id = yield* specId(specNo);
        return yield* sql`
          SELECT ${sql.literal(DOCUMENT_COLUMNS)}
          FROM spec_documents d JOIN specs s ON s.id = d.spec_id
          WHERE d.spec_id = ${id} ORDER BY d.id
        `.pipe(Effect.flatMap(decodeDocuments), Effect.orDie);
      });

      const add = Effect.fn("SpecDocumentRepo.add")(function* (input: AddSpecDocumentInput) {
        yield* checkUrl(input.url);
        const id = yield* specId(input.specNo);
        const [row] = yield* sql`
          INSERT INTO spec_documents ${sql.insert({
            spec_id: id,
            reference: input.reference.trim(),
            url: input.url?.trim() ?? "",
            notes: input.notes?.trim() ?? "",
            remind_on_job_sheet: input.remindOnJobSheet ?? false,
            remind_on_acknowledgement: input.remindOnAcknowledgement ?? false,
            created_by: yield* actorId,
          })}
          RETURNING id
        `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
        return yield* read(row!.id);
      });

      const update = Effect.fn("SpecDocumentRepo.update")(function* (
        input: UpdateSpecDocumentInput,
      ) {
        yield* checkUrl(input.url);
        yield* read(input.id);
        const patch: Record<string, unknown> = {};
        if (input.reference !== undefined) patch.reference = input.reference.trim();
        if (input.url !== undefined) patch.url = input.url.trim();
        if (input.notes !== undefined) patch.notes = input.notes.trim();
        if (input.remindOnJobSheet !== undefined) {
          patch.remind_on_job_sheet = input.remindOnJobSheet;
        }
        if (input.remindOnAcknowledgement !== undefined) {
          patch.remind_on_acknowledgement = input.remindOnAcknowledgement;
        }
        if (Object.keys(patch).length > 0) {
          yield* sql`UPDATE spec_documents SET ${sql.update(patch)} WHERE id = ${input.id}`.pipe(
            Effect.orDie,
          );
        }
        return yield* read(input.id);
      });

      const remove = Effect.fn("SpecDocumentRepo.remove")(function* (id: number) {
        const rows = yield* sql`DELETE FROM spec_documents WHERE id = ${id} RETURNING id`.pipe(
          Effect.orDie,
        );
        if (rows.length === 0) {
          return yield* new NotFound({ entity: "SpecDocument", key: String(id) });
        }
      });

      return SpecDocumentRepo.of({ list, add, update, remove });
    }),
  );
}
