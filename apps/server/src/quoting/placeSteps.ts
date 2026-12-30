/** A step a route has, and its number. */
export interface PlacedStep {
  readonly seq: number;
  readonly machineCode: string;
}

/** A step of the quoted job, in order. */
export interface WantedStep {
  readonly machineCode: string | null;
  /** The notes say it is not on the route. */
  readonly missing: boolean;
}

/**
 * Where the missing steps go on a route: each after the quoted step ahead of it, in the numbers
 * free between its neighbours, so the others keep theirs; with no number free, every step takes
 * a new one, in tens. A step somebody has added by hand since is found by its machine and not
 * added twice. `added` gives the number for each wanted step that goes on, by its place in
 * `wanted`; `renumber` the new number of each step already there, when they change.
 */
export const placeSteps = (
  route: ReadonlyArray<PlacedStep>,
  wanted: ReadonlyArray<WantedStep>,
): {
  readonly added: ReadonlyMap<number, number>;
  readonly renumber: ReadonlyMap<number, number>;
} => {
  const merged: Array<{ seq: number | null; wanted: number | null; machineCode: string }> = [
    ...route,
  ]
    .sort((a, b) => a.seq - b.seq)
    .map((s) => ({ seq: s.seq, wanted: null, machineCode: s.machineCode }));
  const find = (i: number) => {
    const at = merged.findIndex(
      (m) => m.wanted === null && m.machineCode === wanted[i]!.machineCode,
    );
    if (at >= 0) merged[at]!.wanted = i;
    return at >= 0;
  };
  // The steps converting did put on claim theirs first, so a missing one on the same machine
  // is not mistaken for them.
  wanted.forEach((w, i) => {
    if (!w.missing) find(i);
  });
  const toAdd = wanted.flatMap((w, i) =>
    w.missing && w.machineCode !== null && !find(i) ? [{ i, machineCode: w.machineCode }] : [],
  );
  for (const { i, machineCode } of toAdd) {
    const ahead = merged.findLastIndex((m) => m.wanted !== null && m.wanted < i);
    merged.splice(ahead + 1, 0, { seq: null, wanted: i, machineCode });
  }

  const added = new Map<number, number>();
  const renumber = new Map<number, number>();
  for (let at = 0; at < merged.length; at++) {
    if (merged[at]!.seq !== null) continue;
    let end = at;
    while (end < merged.length && merged[end]!.seq === null) end++;
    const before = at === 0 ? 0 : merged[at - 1]!.seq!;
    const count = end - at;
    const after = merged[end]?.seq ?? before + 10 * (count + 1);
    const gap = (after - before) / (count + 1);
    if (gap < 1) {
      merged.forEach((m, n) => {
        const seq = (n + 1) * 10;
        if (m.seq === null || added.has(m.wanted ?? -1)) added.set(m.wanted!, seq);
        else if (m.seq !== seq) renumber.set(m.seq, seq);
      });
      return { added, renumber };
    }
    for (let n = 0; n < count; n++) {
      const step = merged[at + n]!;
      step.seq = before + Math.floor(gap * (n + 1));
      added.set(step.wanted!, step.seq);
    }
    at = end - 1;
  }
  return { added, renumber };
};
