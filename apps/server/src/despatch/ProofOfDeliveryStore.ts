import {
  type CurrentUser,
  InvalidState,
  NotFound,
  PROOF_MAX_BYTES,
  ProofOfDelivery,
  type ProofOfDeliveryFile,
  type UploadProofOfDeliveryPayload,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { forgetOnError, keepBytes, purgeDueFiles, readBytes } from "../files/FileStorage.ts";
import { looksLike } from "../files/fileTypes.ts";
import { actorId } from "../shared/Actor.ts";
import { IS_DRIVERS_RECEIPT, receiptName } from "../transport/DeliveryRecords.ts";

const decodeProofs = Schema.decodeUnknownEffect(Schema.Array(ProofOfDelivery));
const decodeFiles = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      ...ProofOfDelivery.fields,
      storageKey: Schema.NullOr(Schema.String),
      content: Schema.NullOr(Schema.Uint8Array),
    }),
  ),
);
const decodeStatus = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ status: Schema.String })),
);

const decodeOnFile = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      despatchNo: Schema.Int,
      status: Schema.String,
      onFile: Schema.Boolean,
      uploaded: Schema.Boolean,
    }),
  ),
);

const PROOF_COLUMNS = `
  p.file_name AS "fileName", p.content_type AS "contentType", p.size_bytes AS "sizeBytes",
  u.name AS "uploadedBy", p.uploaded_at AS "uploadedAt",
  CASE WHEN ${IS_DRIVERS_RECEIPT("p")} THEN NULL ELSE p.customer_may_see END AS "customerMaySee"`;

/**
 * Signed proof of delivery (go-live questionnaire D6): one scan or photo per despatch note,
 * uploaded after delivery and replaced by a later upload. The file goes to `FileStorage` (the
 * R2 bucket; in the row without one), capped at `PROOF_MAX_BYTES`; only `get` reads its
 * content.
 */
export class ProofOfDeliveryStore extends Context.Service<
  ProofOfDeliveryStore,
  {
    readonly upload: (
      input: UploadProofOfDeliveryPayload,
    ) => Effect.Effect<ProofOfDelivery, NotFound | InvalidState | ValidationFailed, CurrentUser>;
    /** Their signed copies are kept on paper, or are not after all; the BOLs this changed. */
    readonly setOnFile: (
      despatchNos: ReadonlyArray<number>,
      onFile: boolean,
    ) => Effect.Effect<
      { readonly changed: ReadonlyArray<number> },
      NotFound | InvalidState,
      CurrentUser
    >;
    /** Shows an uploaded proof on the customer's order-status page, or takes it off. */
    readonly setForCustomer: (
      despatchNo: number,
      customerMaySee: boolean,
    ) => Effect.Effect<ProofOfDelivery, NotFound | InvalidState>;
    /** `forCustomer`: our driver's receipt as the customer's copy, never the photo or note. */
    readonly get: (
      despatchNo: number,
      forCustomer?: boolean,
    ) => Effect.Effect<ProofOfDeliveryFile, NotFound>;
    /** The signed receipt kept with delivery record `id` when it was changed. */
    readonly pastReceipt: (
      despatchNo: number,
      id: number,
    ) => Effect.Effect<ProofOfDeliveryFile, NotFound>;
  }
>()("rl-one/despatch/ProofOfDeliveryStore") {
  static readonly layer = Layer.effect(
    ProofOfDeliveryStore,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const read = (despatchNo: number) =>
        sql`
          SELECT ${sql.literal(PROOF_COLUMNS)}
          FROM despatch_proofs p LEFT JOIN auth_user u ON u.id = p.uploaded_by
          WHERE p.despatch_no = ${despatchNo}
        `.pipe(Effect.flatMap(decodeProofs), Effect.orDie);

      const upload = Effect.fn("ProofOfDeliveryStore.upload")(function* (
        input: UploadProofOfDeliveryPayload,
      ) {
        const size = input.data.byteLength;
        if (size === 0) {
          return yield* new ValidationFailed({ message: "The file is empty" });
        }
        if (size > PROOF_MAX_BYTES) {
          return yield* new ValidationFailed({
            message: `The file is ${(size / 1024 / 1024).toFixed(1)} MB; a proof of delivery can be at most ${PROOF_MAX_BYTES / 1024 / 1024} MB`,
          });
        }
        if (!looksLike(input.contentType, input.data)) {
          return yield* new ValidationFailed({
            message: "The file is not the PDF, JPEG, PNG or WebP it says it is",
          });
        }
        const [despatch] = yield* sql`
          SELECT status FROM despatch_notes WHERE despatch_no = ${input.despatchNo}
        `.pipe(Effect.flatMap(decodeStatus), Effect.orDie);
        if (!despatch) {
          return yield* new NotFound({ entity: "Despatch", key: String(input.despatchNo) });
        }
        if (despatch.status !== "confirmed") {
          return yield* new InvalidState({
            entity: "Despatch",
            key: String(input.despatchNo),
            message: "The shipment is cancelled: nothing was delivered on it",
          });
        }
        const uploadedBy = yield* actorId;
        const kept = yield* keepBytes("proofs", input.data);
        // A replaced proof's old file is queued for deletion by the table's trigger.
        yield* sql`
          INSERT INTO despatch_proofs (despatch_no, file_name, content_type, size_bytes, content,
                                       storage_key, uploaded_by, customer_may_see)
          VALUES (${input.despatchNo}, ${input.fileName.trim() || "proof-of-delivery"},
                  ${input.contentType}, ${size}, ${kept.content}, ${kept.storage_key},
                  ${uploadedBy}, ${input.customerMaySee ?? false})
          ON CONFLICT (despatch_no) DO UPDATE
          SET file_name = excluded.file_name, content_type = excluded.content_type,
              size_bytes = excluded.size_bytes, content = excluded.content,
              storage_key = excluded.storage_key,
              uploaded_by = excluded.uploaded_by, uploaded_at = now(),
              customer_may_see = excluded.customer_may_see
        `.pipe(Effect.orDie, forgetOnError(kept));
        yield* purgeDueFiles(sql);
        const [proof] = yield* read(input.despatchNo);
        return proof!;
      });

      const setOnFile = Effect.fn("ProofOfDeliveryStore.setOnFile")(
        function* (despatchNos: ReadonlyArray<number>, onFile: boolean) {
          const by = yield* actorId;
          const asked = [...new Set(despatchNos)];
          const rows = yield* sql`
            SELECT d.despatch_no AS "despatchNo", d.status,
                   d.proof_on_file_at IS NOT NULL AS "onFile",
                   EXISTS (SELECT 1 FROM despatch_proofs p WHERE p.despatch_no = d.despatch_no)
                     AS uploaded
            FROM despatch_notes d WHERE ${sql.in("d.despatch_no", asked)}
            ORDER BY d.despatch_no FOR UPDATE
          `.pipe(Effect.flatMap(decodeOnFile));
          const found = new Set(rows.map((r) => r.despatchNo));
          const unknown = asked.find((no) => !found.has(no));
          if (unknown !== undefined) {
            return yield* new NotFound({ entity: "Despatch", key: String(unknown) });
          }
          const cancelled = rows.find((r) => r.status !== "confirmed");
          if (onFile && cancelled !== undefined) {
            return yield* new InvalidState({
              entity: "Despatch",
              key: String(cancelled.despatchNo),
              message: `BOL ${cancelled.despatchNo} is cancelled: nothing was delivered on it`,
            });
          }
          const changed = rows
            .filter((r) => r.onFile !== onFile && !(onFile && r.uploaded))
            .map((r) => r.despatchNo);
          if (changed.length > 0) {
            yield* sql`
              UPDATE despatch_notes
              SET proof_on_file_at = CASE WHEN ${onFile} THEN now() END,
                  proof_on_file_by = CASE WHEN ${onFile} THEN ${by} END
              WHERE ${sql.in("despatch_no", changed)}
            `;
          }
          return { changed };
        },
        sql.withTransaction,
        Effect.catchTags({ SqlError: Effect.die, SchemaError: Effect.die }),
      );

      const setForCustomer = Effect.fn("ProofOfDeliveryStore.setForCustomer")(function* (
        despatchNo: number,
        customerMaySee: boolean,
      ) {
        const [proof] = yield* read(despatchNo);
        if (!proof) {
          return yield* new NotFound({ entity: "ProofOfDelivery", key: String(despatchNo) });
        }
        if (proof.customerMaySee === null) {
          return yield* new InvalidState({
            entity: "ProofOfDelivery",
            key: String(despatchNo),
            message:
              "This is our driver's receipt: the customer sees their own copy of it, without the photo",
          });
        }
        yield* sql`
          UPDATE despatch_proofs SET customer_may_see = ${customerMaySee}
          WHERE despatch_no = ${despatchNo} AND file_name <> ${receiptName(despatchNo)}
        `.pipe(Effect.orDie);
        return (yield* read(despatchNo))[0] ?? proof;
      });

      const get = Effect.fn("ProofOfDeliveryStore.get")(function* (
        despatchNo: number,
        forCustomer = false,
      ) {
        const [kept] = yield* sql`
          SELECT ${sql.literal(PROOF_COLUMNS)}, p.storage_key AS "storageKey", p.content
          FROM despatch_proofs p LEFT JOIN auth_user u ON u.id = p.uploaded_by
          WHERE p.despatch_no = ${despatchNo}
        `.pipe(Effect.flatMap(decodeFiles), Effect.orDie);
        const file =
          forCustomer && kept?.fileName === receiptName(despatchNo)
            ? (yield* sql`
                SELECT ${kept.fileName}::text AS "fileName", 'image/jpeg' AS "contentType",
                       c.size_bytes AS "sizeBytes", NULL AS "uploadedBy",
                       c.created_at AS "uploadedAt", c.storage_key AS "storageKey", c.content,
                       NULL::boolean AS "customerMaySee"
                FROM delivery_customer_copies c WHERE c.despatch_no = ${despatchNo}
              `.pipe(Effect.flatMap(decodeFiles), Effect.orDie))[0]
            : kept;
        const data = file ? yield* readBytes(file) : undefined;
        if (!file || !data) {
          return yield* new NotFound({ entity: "ProofOfDelivery", key: String(despatchNo) });
        }
        const { storageKey: _, content: __, ...proof } = file;
        return { ...proof, data };
      });

      const pastReceipt = Effect.fn("ProofOfDeliveryStore.pastReceipt")(function* (
        despatchNo: number,
        id: number,
      ) {
        const [file] = yield* sql`
          SELECT ${`delivery-${despatchNo}-${id}.jpg`}::text AS "fileName",
                 'image/jpeg' AS "contentType", h.size_bytes AS "sizeBytes",
                 u.name AS "uploadedBy", h.recorded_at AS "uploadedAt",
                 h.storage_key AS "storageKey", h.content,
                 NULL::boolean AS "customerMaySee"
          FROM delivery_history h LEFT JOIN auth_user u ON u.id = h.recorded_by
          WHERE h.id = ${id} AND h.despatch_no = ${despatchNo} AND h.size_bytes IS NOT NULL
        `.pipe(Effect.flatMap(decodeFiles), Effect.orDie);
        const data = file ? yield* readBytes(file) : undefined;
        if (!file || !data) {
          return yield* new NotFound({ entity: "ProofOfDelivery", key: `${despatchNo} ${id}` });
        }
        const { storageKey: _, content: __, ...receipt } = file;
        return { ...receipt, data };
      });

      return ProofOfDeliveryStore.of({ upload, setOnFile, setForCustomer, get, pastReceipt });
    }),
  );
}
