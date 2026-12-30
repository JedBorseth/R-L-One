import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";

/** A file's content as kept in storage: its length and a stream of its bytes. */
export interface StoredFile {
  readonly size: number;
  readonly body: ReadableStream<Uint8Array>;
}

/** The content of a new file: its bytes, or a stream of exactly `size` bytes. */
export type FileBody = Uint8Array | ReadableStream<Uint8Array>;

/**
 * Object storage for file content (docs/attachments.md): attachments and proofs of delivery.
 * On the backend worker this is the R2 bucket (`infra/files.ts`); tests use `memory`. Where
 * none is provided (the demo seed, run from Node), the stores keep a file in its row instead.
 * Storage failures are defects: an upload or download that can't reach the bucket fails.
 */
export class FileStorage extends Context.Service<
  FileStorage,
  {
    /** Stores `body` (exactly `size` bytes) under `key`. */
    readonly put: (key: string, body: FileBody, size: number) => Effect.Effect<void>;
    /** The file under `key`; undefined when there is none. */
    readonly get: (key: string) => Effect.Effect<StoredFile | undefined>;
    /** The first `length` bytes of the file under `key` (fewer if it is shorter). */
    readonly head: (key: string, length: number) => Effect.Effect<Uint8Array>;
    /** Deletes the files under `keys`; a key with no file is ignored. */
    readonly remove: (keys: ReadonlyArray<string>) => Effect.Effect<void>;
  }
>()("rl-one/files/FileStorage") {
  /** Storage over a Worker's R2 bucket binding. */
  static readonly r2 = (bucket: R2Bucket): FileStorage["Service"] => {
    const run = <A>(name: string, f: () => Promise<A>) =>
      Effect.tryPromise(f).pipe(Effect.orDie, Effect.withSpan(`FileStorage.${name}`));
    return FileStorage.of({
      put: (key, body, size) =>
        run("put", async () => {
          if (body instanceof Uint8Array) {
            await bucket.put(key, body);
            return;
          }
          // R2 needs a stream's length up front; the fixed-length stream also refuses a body
          // longer or shorter than `size`.
          const { readable, writable } = new FixedLengthStream(size);
          await Promise.all([body.pipeTo(writable), bucket.put(key, readable)]);
        }),
      get: (key) =>
        run("get", async () => {
          const object = await bucket.get(key);
          return object ? { size: object.size, body: object.body } : undefined;
        }),
      head: (key, length) =>
        run("head", async () => {
          const object = await bucket.get(key, { range: { offset: 0, length } });
          return object ? new Uint8Array(await object.arrayBuffer()) : new Uint8Array();
        }),
      remove: (keys) =>
        keys.length === 0 ? Effect.void : run("remove", () => bucket.delete([...keys])),
    });
  };

  /** Storage in memory, for tests. */
  static readonly memory = Layer.sync(FileStorage, () => {
    const files = new Map<string, Uint8Array>();
    return FileStorage.of({
      put: (key, body, size) =>
        Effect.promise(async () => {
          const bytes =
            body instanceof Uint8Array
              ? body
              : new Uint8Array(await new Response(body).arrayBuffer());
          if (bytes.byteLength !== size) {
            throw new Error(`FileStorage.put: ${bytes.byteLength} bytes, expected ${size}`);
          }
          files.set(key, bytes);
        }),
      get: (key) =>
        Effect.sync(() => {
          const bytes = files.get(key);
          return bytes
            ? {
                size: bytes.byteLength,
                body: new Blob([bytes as Uint8Array<ArrayBuffer>]).stream(),
              }
            : undefined;
        }),
      head: (key, length) =>
        Effect.sync(() => files.get(key)?.slice(0, length) ?? new Uint8Array()),
      remove: (keys) =>
        Effect.sync(() => {
          for (const key of keys) files.delete(key);
        }),
    });
  });
}

/** What a stored file is, the start of its key. `emailed`: a PDF too big to attach to its email. */
export type StoredKind = "attachments" | "proofs" | "alerts" | "emailed";

/** A new, unique key for a file of `kind`. */
export const newStorageKey = (kind: StoredKind): string => `${kind}/${crypto.randomUUID()}`;

/** Reads a whole stored file into memory: only for small files (proofs of delivery). */
export const readAll = (file: StoredFile): Effect.Effect<Uint8Array> =>
  Effect.promise(async () => new Uint8Array(await new Response(file.body).arrayBuffer()));

const decodeDue = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ storageKey: Schema.String })),
);

/** How many queued deletes one call works through, so no request does much at once. */
const PURGE_BATCH = 50;

/**
 * Deletes files whose rows went more than 30 days ago (the `file_purges` queue, filled by
 * triggers). Called after uploads and deletes, so the queue empties as staff work. Does
 * nothing without storage.
 */
export const purgeDueFiles = Effect.fn("FileStorage.purgeDueFiles")(function* (
  sql: SqlClient.SqlClient,
) {
  const storage = yield* Effect.serviceOption(FileStorage);
  if (storage._tag === "None") return;
  const due = yield* sql`
    SELECT storage_key AS "storageKey" FROM file_purges
    WHERE purge_after <= now() ORDER BY purge_after LIMIT ${PURGE_BATCH}
  `.pipe(Effect.flatMap(decodeDue), Effect.orDie);
  if (due.length === 0) return;
  const keys = due.map((row) => row.storageKey);
  yield* storage.value.remove(keys);
  yield* sql`DELETE FROM file_purges WHERE storage_key IN ${sql.in(keys)}`.pipe(Effect.orDie);
});

/** Where a file's bytes went: a key in storage, or (with no storage) the row's `content`. */
export interface KeptBytes {
  readonly storage_key: string | null;
  readonly content: Uint8Array | null;
}

/**
 * Keeps a small file already in memory (a proof of delivery) for a row about to be written:
 * in storage when there is one, else in the row. Pair with `forgetOnError`.
 */
export const keepBytes = Effect.fn("FileStorage.keepBytes")(function* (
  kind: StoredKind,
  data: Uint8Array,
) {
  const storage = yield* Effect.serviceOption(FileStorage);
  if (storage._tag === "None") return { storage_key: null, content: data } satisfies KeptBytes;
  const key = newStorageKey(kind);
  yield* storage.value.put(key, data, data.byteLength);
  return { storage_key: key, content: null } satisfies KeptBytes;
});

/** Deletes what `keepBytes` stored, when no row will name it after all. */
export const forgetBytes = (kept: KeptBytes): Effect.Effect<void> =>
  kept.storage_key === null
    ? Effect.void
    : Effect.serviceOption(FileStorage).pipe(
        Effect.flatMap((storage) =>
          storage._tag === "Some" ? storage.value.remove([kept.storage_key!]) : Effect.void,
        ),
      );

/** Deletes what `keepBytes` stored when writing the row that names it fails. */
export const forgetOnError =
  (kept: KeptBytes) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    effect.pipe(Effect.onError(() => forgetBytes(kept)));

/** A row's file, wherever it is kept; undefined when storage has lost it. */
export const readBytes = Effect.fn("FileStorage.readBytes")(function* (row: {
  readonly storageKey: string | null;
  readonly content: Uint8Array | null;
}) {
  if (row.content !== null) return row.content;
  const storage = yield* Effect.serviceOption(FileStorage);
  if (storage._tag === "None" || row.storageKey === null) return undefined;
  const file = yield* storage.value.get(row.storageKey);
  return file ? yield* readAll(file) : undefined;
});
