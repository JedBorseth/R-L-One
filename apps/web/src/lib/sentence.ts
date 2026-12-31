/**
 * The full stop after a name that ends a sentence: none when the name brings its own, as
 * "ZZ Boxes Corp." and "ZZ Packaging Ltd." do.
 */
export const fullStop = (name: string | null | undefined): "." | "" =>
  name?.trimEnd().endsWith(".") ? "" : ".";

/** A name with its full stop, to end a sentence on: "From ZZ Boxes Corp." */
export const endOn = (name: string | null | undefined): string => `${name ?? ""}${fullStop(name)}`;
