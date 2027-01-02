import { describe, expect, it } from "vitest";
import { type MoveQueue, type MoveStep, nextMove, noMoves } from "@/components/stock/move-queue";

const tag = (palletId: number): MoveStep => ({ tag: "pallet", palletId });
const label = (to: string): MoveStep => ({ tag: "place", to });
const after = (steps: ReadonlyArray<MoveStep>, from: MoveQueue = noMoves) =>
  steps.reduce(nextMove, from);
const sent = (moves: MoveQueue) => moves.runs.map((r) => [r.palletId, r.to]);

describe("moving pallets by scanning", () => {
  const five = [1, 2, 3, 4, 5].flatMap((n) => [tag(n), label(`ZZ${n}`)]);
  const pairs = [1, 2, 3, 4, 5].map((n) => [n, `ZZ${n}`]);

  it("makes five moves of ten scans, whenever the saves finish", () => {
    expect(sent(after(five))).toEqual(pairs);
    // A save finishing after any of the scans changes nothing about where the rest go.
    const went: Array<unknown> = [];
    let moves = noMoves;
    for (const step of five) {
      moves = nextMove(moves, step);
      if (moves.runs[0] !== undefined) {
        went.push(...sent(moves).slice(0, 1));
        moves = nextMove(moves, { tag: "moved" });
      }
    }
    expect(went).toEqual(pairs);
    expect(moves).toMatchObject({ open: null, runs: [], left: [], refused: [], error: null });
  });

  it("sends nothing twice for a code read twice", () => {
    expect(sent(after([tag(1), tag(1), label("ZZA"), label("ZZA"), tag(2), label("ZZA")]))).toEqual(
      [
        [1, "ZZA"],
        [2, "ZZA"],
      ],
    );
    const done = after([{ tag: "moved" }, label("ZZA")], after([tag(1), label("ZZA")]));
    expect(done).toMatchObject({ runs: [], error: null });
  });

  it("puts the tag scanned last at the location, and keeps the one before in sight", () => {
    const moves = after([tag(1), tag(2), label("ZZA")]);
    expect(sent(moves)).toEqual([[2, "ZZA"]]);
    expect(moves.left).toEqual([1]);
    expect(after([tag(1), label("ZZB")], moves).left).toEqual([]);
  });

  it("asks for a tag when a location comes first", () => {
    const moves = after([label("ZZA")]);
    expect(moves.error).toContain("tag first");
    expect(after([tag(1)], moves).error).toBeNull();
  });

  it("moves it from where it was shown, unless it has been sent on since", () => {
    const shown = { palletId: 1, at: "ZZX" };
    const moves = after([tag(1), { tag: "place", to: "ZZA", seen: shown }]);
    expect(moves.runs[0]?.from).toBe("ZZX");
    const again = after([tag(1), { tag: "place", to: "ZZB", seen: shown }], moves);
    expect(again.runs[1]).toEqual({ palletId: 1, to: "ZZB", from: undefined });
    const other = after([tag(2), { tag: "place", to: "ZZA", seen: shown }]);
    expect(other.runs[0]?.from).toBeUndefined();
  });

  it("says what was refused and goes on, asking again only when nothing else is asked", () => {
    const refused: MoveStep = { tag: "refused", why: "ZZ moved", again: true };
    const alone = after([tag(1), label("ZZA"), refused]);
    expect(alone).toMatchObject({ open: 1, left: [], refused: [{ palletId: 1, why: "ZZ moved" }] });
    const busy = after([tag(1), label("ZZA"), tag(2), refused, label("ZZB")]);
    expect(busy).toMatchObject({ open: null, left: [1], refused: [{ palletId: 1 }] });
    expect(sent(busy)).toEqual([[2, "ZZB"]]);
    // No such pallet: there is nothing to ask again.
    const none = after([tag(9), label("ZZA"), { ...refused, again: false }]);
    expect(none).toMatchObject({ open: null, left: [], refused: [{ palletId: 9 }] });
  });
});
