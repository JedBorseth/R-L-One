import * as Layer from "effect/Layer";
import { ItemNumbers } from "./ItemNumbers.ts";
import { References } from "./References.ts";
import { Sequences } from "./Sequences.ts";
import { StockLedger } from "./StockLedger.ts";

export * from "./ItemNumbers.ts";
export * from "./References.ts";
export * from "./Sequences.ts";
export * from "./StockLedger.ts";

/** Shared services every domain may use. Requires a `SqlClient`. */
export const SharedLive = Layer.mergeAll(
  Sequences.layer,
  References.layer,
  StockLedger.layer,
  ItemNumbers.layer,
);
