/**
 * How the worker's Postgres client talks to Hyperdrive.
 *
 * `prepare: false` keeps statements unnamed. By default `@effect/sql-pg` names each one and keeps
 * 100 a connection; the next different statement drops the oldest with a `Close` message, which
 * Hyperdrive refuses ("Protocol Error: Unexpected protocol code: C"), so any save running more than
 * 100 different statements failed: converting a quote with charges, tooling or files did. Naming
 * saves nothing here, as a connection lasts one request, and an unnamed statement is still one
 * round trip.
 */
export const HYPERDRIVE_CLIENT = { prepare: false } as const;
