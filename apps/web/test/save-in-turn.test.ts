import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { expect, test } from "vitest";
import { saveInTurn } from "../src/lib/save-in-turn";

test("a press right after another waits for it, and each gets its own answer", async () => {
  const saved: Array<number> = [];
  const save = Atom.fn<number>()((no) =>
    Effect.gen(function* () {
      yield* Effect.sleep("5 millis");
      if (no === 2) return yield* Effect.fail(`BOL ${no} is cancelled`);
      saved.push(no);
      return `BOL ${no}`;
    }),
  );
  const registry = AtomRegistry.make();
  const answers = await Promise.all([1, 2, 3].map((no) => saveInTurn(registry, save, no)));

  expect(saved).toEqual([1, 3]);
  expect(answers[0]).toEqual(Exit.succeed("BOL 1"));
  expect(answers[1]).toEqual(Exit.fail("BOL 2 is cancelled"));
  expect(answers[2]).toEqual(Exit.succeed("BOL 3"));
});
