import { describe, expect, it, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Sequences, StockLedger } from "../src/shared/index.ts";
import { fixtures, testLayer } from "./support.ts";

layer(testLayer(Layer.empty))("shared services", (it) => {
  it.effect("hands out increasing numbers", () =>
    Effect.gen(function* () {
      const sequences = yield* Sequences;
      const a = yield* sequences.next("grn");
      const b = yield* sequences.next("grn");
      expect(b).toBeGreaterThan(a);
    }),
  );

  it.effect("receives, takes and refuses to over-take stock", () =>
    Effect.gen(function* () {
      const ledger = yield* StockLedger;
      const { partId } = yield* fixtures.boardPart();
      const palletId = yield* ledger.receive({
        type: "adjustment",
        partId,
        quantity: 400,
        unitCost: 3.22,
        reference: "test",
      });
      const taken = yield* ledger.take({
        type: "material_issue",
        palletId,
        quantity: 150,
        reference: "test",
      });
      expect(taken.quantity).toBe(400);
      const error = yield* ledger
        .take({ type: "material_issue", palletId, quantity: 251, reference: "test" })
        .pipe(Effect.flip);
      expect(error._tag).toBe("InsufficientStock");
      const after = yield* ledger.lockPallet(palletId);
      expect(after.quantity).toBe(250);
    }),
  );
});

describe("support", () => {
  it("is importable", () => expect(fixtures.customer).toBeTypeOf("function"));
});
