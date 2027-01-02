import {
  type AddSpecDocumentInput,
  SpecDocument,
  type UpdateSpecDocumentInput,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { actorId } from "../shared/Actor.ts";
import { invalid, notFound } from "../shared/refusals.ts";
import { rowAs, rowsAs, rowsOf } from "../shared/rows.ts";
import { oneOr, onlyGiven } from "../shared/sqlParts.ts";

const readDocuments = rowsAs(SpecDocument);
const readIds = rowsOf({ id: Schema.Int });
const readId = rowAs(Schema.Struct({ id: Schema.Int }));

const DOCUMENTS = `
  SELECT d.id, s.item_no AS "specNo", d.reference, d.url, d.notes,
         d.remind_on_job_sheet AS "remindOnJobSheet",
         d.remind_on_acknowledgement AS "remindOnAcknowledgement", d.created_at AS "createdAt"
  FROM spec_documents d JOIN specs s ON s.id = d.spec_id`;

/** A link must say where it goes: a web address or a file share, not loose text. */
const checkUrl = (url: string | undefined) =>
  url === undefined || url.trim() === "" || /^(https?:\/\/|\\\\|file:)/i.test(url.trim())
    ? Effect.void
    : Effect.fail(
        invalid("the link must start with http://, https://, file: or \\\\ (a file share)"),
      );

/** Kept for the spec, not one version, as OrderlineBOX keeps them (PCKt001g). */
export class SpecDocumentRepo extends Context.Service<SpecDocumentRepo>()(
  "rl-one/specs/SpecDocumentRepo",
  {
    make: Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const specId = (specNo: string) =>
        sql`SELECT id FROM specs WHERE item_no = ${specNo}`.pipe(
          readIds,
          oneOr(notFound("Spec", specNo)),
          Effect.map(({ id }) => id),
        );

      const read = (id: number) =>
        sql`${sql.literal(DOCUMENTS)} WHERE d.id = ${id}`.pipe(
          readDocuments,
          oneOr(notFound("SpecDocument", id)),
        );

      const list = Effect.fn("SpecDocumentRepo.list")(function* (specNo: string) {
        const id = yield* specId(specNo);
        return yield* sql`
          ${sql.literal(DOCUMENTS)} WHERE d.spec_id = ${id} ORDER BY d.id
        `.pipe(readDocuments);
      });

      const add = Effect.fn("SpecDocumentRepo.add")(function* (input: AddSpecDocumentInput) {
        yield* checkUrl(input.url);
        const id = yield* specId(input.specNo);
        const added = yield* sql`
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
        `.pipe(readId);
        return yield* read(added.id);
      });

      const update = Effect.fn("SpecDocumentRepo.update")(function* (
        input: UpdateSpecDocumentInput,
      ) {
        yield* checkUrl(input.url);
        yield* read(input.id);
        const patch = onlyGiven({
          reference: input.reference?.trim(),
          url: input.url?.trim(),
          notes: input.notes?.trim(),
          remind_on_job_sheet: input.remindOnJobSheet,
          remind_on_acknowledgement: input.remindOnAcknowledgement,
        });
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
          return yield* notFound("SpecDocument", id);
        }
      });

      return { list, add, update, remove };
    }),
  },
) {
  static readonly layer = Layer.effect(SpecDocumentRepo, SpecDocumentRepo.make);
}
