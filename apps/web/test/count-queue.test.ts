import { AlreadyCounted, PalletElsewhere, type StocktakeCountResult } from "@rl-one/domain";
import { describe, expect, it, vi } from "vitest";
import { type CountEntry, CountQueue, type SendResult } from "@/components/stock/count-queue";

const entry = (code: string, quantity: number): CountEntry => ({
  code,
  quantity,
  lineId: null,
  here: "WHSE",
});
const saved: SendResult = { tag: "saved", result: {} as StocktakeCountResult };

/** A queue whose sends are answered by the test, over a storage of its own. */
const queue = (storage: { text: string | null } = { text: null }) => {
  const sent: Array<{ entry: CountEntry; id: string; answer: (result: SendResult) => void }> = [];
  const made = new CountQueue(
    (e, id) => new Promise((answer) => sent.push({ entry: e, id, answer })),
    {
      read: () => storage.text,
      write: (text) => {
        storage.text = text;
      },
    },
  );
  const answer = async (result: SendResult) => {
    sent.at(-1)?.answer(result);
    await vi.waitFor(() =>
      expect(made.snapshot().some((c) => c.state.tag === "sending")).toBe(
        made.snapshot().some((c) => c.state.tag === "waiting" || c.state.tag === "sending"),
      ),
    );
  };
  return { made, sent, answer, storage };
};
const tags = (q: CountQueue) => q.snapshot().map((c) => `${c.entry.code} ${c.state.tag}`);

describe("the count screen's queue", () => {
  it("saves counts one at a time, in the order typed, each for what it was typed for", async () => {
    const { made, sent, answer } = queue();
    for (const n of [1, 2, 3]) made.add(entry(`P${n}`, n * 10));
    expect(tags(made)).toEqual(["P1 sending", "P2 waiting", "P3 waiting"]);
    await answer(saved);
    expect(tags(made)).toEqual(["P1 saved", "P2 sending", "P3 waiting"]);
    // A refusal stays to be seen, and holds nothing up.
    await answer({ tag: "refused", why: "No such pallet" });
    await answer(saved);
    expect(tags(made)).toEqual(["P1 saved", "P2 refused", "P3 saved"]);
    expect(sent.map((s) => [s.entry.code, s.entry.quantity])).toEqual([
      ["P1", 10],
      ["P2", 20],
      ["P3", 30],
    ]);
    made.drop(made.snapshot()[1]!.id);
    expect(tags(made)).toEqual(["P1 saved", "P3 saved"]);
  });

  it("sends a count without an answer again under the same key, before the ones behind it", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const { made, sent } = queue();
      made.add(entry("P1", 10));
      made.add(entry("P1", 10));
      sent[0]?.answer({ tag: "lost" });
      await vi.advanceTimersByTimeAsync(0);
      expect(tags(made)).toEqual(["P1 lost", "P1 waiting"]);
      await vi.advanceTimersByTimeAsync(5_000);
      expect(sent).toHaveLength(2);
      expect(sent[1]?.id).toBe(sent[0]?.id);
      sent[1]?.answer(saved);
      await vi.advanceTimersByTimeAsync(0);
      expect(made.snapshot()[0]?.state).toMatchObject({ tag: "saved", late: true });
      // Typed twice, it is two counts.
      expect(sent[2]?.id).not.toBe(sent[0]?.id);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps what isn't saved through a reload, and asks again what was asked", async () => {
    const { made, sent, answer, storage } = queue();
    made.add(entry("ZZ-A", 104));
    const earlier = [
      { id: 7, palletId: null, quantity: 140, countedBy: null, countedAt: new Date() },
    ];
    await answer({
      tag: "asking",
      earlier: new AlreadyCounted({
        palletId: null,
        lineId: 1,
        partNo: "ZZ-A",
        locationCode: "WHSE",
        earlier,
      }),
    });
    made.add(entry("ZZ-B", 5));
    expect(tags(made)).toEqual(["ZZ-A asking", "ZZ-B sending"]);
    // Reloaded in the middle of it: the one asked about and the one on its way.
    const again = queue({ text: storage.text });
    expect(again.made.snapshot().map((c) => [c.entry.code, c.state.tag, c.unsure])).toEqual([
      ["ZZ-A", "waiting", false],
      ["ZZ-B", "lost", true],
    ]);
    expect(again.made.snapshot()[1]?.id).toBe(sent[1]?.id);

    made.answer(made.snapshot()[0]!.id, { ifCounted: "replace", countsSeen: [7] });
    await answer(saved);
    expect(sent.at(-1)?.entry).toMatchObject({ code: "ZZ-A", ifCounted: "replace" });
    await answer(saved);
    expect(storage.text).toBeNull();
  });

  it("asks about a pallet the books have elsewhere, then sends it with the answer", async () => {
    const { made, sent, answer } = queue();
    made.add({ ...entry("P12", 25), elsewhere: { at: "ZZ-A", act: "ask" } });
    await answer({
      tag: "elsewhere",
      pallet: new PalletElsewhere({
        palletId: 12,
        partNo: "ZZ-A",
        locationCode: "ZZ-B",
        quantity: 25,
        at: "ZZ-A",
        canLeave: false,
      }),
    });
    made.add(entry("ZZ-C", 5));
    expect(tags(made)).toEqual(["P12 elsewhere", "ZZ-C sending"]);
    await answer(saved);
    made.answer(made.snapshot()[0]!.id, { elsewhere: { at: "ZZ-A", act: "move" } });
    expect(sent.at(-1)?.entry).toMatchObject({ code: "P12", elsewhere: { act: "move" } });
  });
});
