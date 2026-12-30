import {
  type CurrentUser,
  InvalidState,
  NotFound,
  PROOF_MAX_BYTES,
  type ProofContentType,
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
import { actorId } from "../shared/Actor.ts";
import { receiptName } from "../transport/DeliveryRecords.ts";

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

/** The first bytes each accepted file type starts with, so a mislabelled file is refused. */
const looksLike = (contentType: ProofContentType, data: Uint8Array): boolean => {
  const starts = (...bytes: ReadonlyArray<number>) => bytes.every((b, i) => data[i] === b);
  switch (contentType) {
    case "application/pdf":
      return starts(0x25, 0x50, 0x44, 0x46); // %PDF
    case "image/jpeg":
      return starts(0xff, 0xd8, 0xff);
    case "image/png":
      return starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
    case "image/webp":
      // RIFF....WEBP
      return (
        starts(0x52, 0x49, 0x46, 0x46) &&
        data[8] === 0x57 &&
        data[9] === 0x45 &&
        data[10] === 0x42 &&
        data[11] === 0x50
      );
  }
};

const PROOF_COLUMNS = `
  p.file_name AS "fileName", p.content_type AS "contentType", p.size_bytes AS "sizeBytes",
  u.name AS "uploadedBy", p.uploaded_at AS "uploadedAt"`;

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
                                       storage_key, uploaded_by)
          VALUES (${input.despatchNo}, ${input.fileName.trim() || "proof-of-delivery"},
                  ${input.contentType}, ${size}, ${kept.content}, ${kept.storage_key},
                  ${uploadedBy})
          ON CONFLICT (despatch_no) DO UPDATE
          SET file_name = excluded.file_name, content_type = excluded.content_type,
              size_bytes = excluded.size_bytes, content = excluded.content,
              storage_key = excluded.storage_key,
              uploaded_by = excluded.uploaded_by, uploaded_at = now()
        `.pipe(Effect.orDie, forgetOnError(kept));
        yield* purgeDueFiles(sql);
        const [proof] = yield* read(input.despatchNo);
        return proof!;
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
                       c.created_at AS "uploadedAt", c.storage_key AS "storageKey", c.content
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
                 h.storage_key AS "storageKey", h.content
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

      return ProofOfDeliveryStore.of({ upload, get, pastReceipt });
    }),
  );
}
