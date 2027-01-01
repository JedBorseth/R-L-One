/**
 * Pallets being moved by scanning: a load tag, then a location's label, one pallet after another and
 * faster than they save. What a scan does depends only on those before it, never on what has loaded
 * or saved by then: a location goes to the tag scanned last, and each pair saves in its turn.
 */

/** A pallet on its way to a location. */
export interface PalletRun {
  readonly palletId: number;
  /** Where it was seen to be; left out when it was sent on before anybody saw. */
  readonly from?: string | undefined;
  readonly to: string;
}

export interface MoveQueue {
  /** The pallet asked about, which has no place yet. */
  readonly open: number | null;
  /** Those with a place, in the order they got it. The first is being saved. */
  readonly runs: ReadonlyArray<PalletRun>;
  /** Scanned, and then another before they had a place: still where they were. */
  readonly left: ReadonlyArray<number>;
  /** What became of those that could not be moved, by pallet. */
  readonly refused: ReadonlyArray<{ readonly palletId: number; readonly why: string }>;
  /** The last one put at its place. */
  readonly last: PalletRun | null;
  /** Why the last thing scanned or typed did nothing. */
  readonly error: string | null;
}

export const noMoves: MoveQueue = {
  open: null,
  runs: [],
  left: [],
  refused: [],
  last: null,
  error: null,
};

export type MoveStep =
  | { readonly tag: "pallet"; readonly palletId: number }
  /** `seen`: what the screen showed of the pallet asked about. */
  | {
      readonly tag: "place";
      readonly to: string;
      readonly seen?: { readonly palletId: number; readonly at: string } | null;
    }
  | { readonly tag: "moved" }
  /** `again`: it can still be moved, so it is asked about once more if nothing else is. */
  | { readonly tag: "refused"; readonly why: string; readonly again: boolean }
  /** Its refusal has been read. */
  | { readonly tag: "read"; readonly palletId: number }
  | { readonly tag: "unknown"; readonly why: string };

const without = (ids: ReadonlyArray<number>, id: number) => ids.filter((other) => other !== id);

export const nextMove = (now: MoveQueue, step: MoveStep): MoveQueue => {
  switch (step.tag) {
    case "pallet": {
      const { palletId } = step;
      if (palletId === now.open) return { ...now, error: null };
      const left = without(now.left, palletId);
      return {
        ...now,
        open: palletId,
        left: now.open === null ? left : [...left, now.open],
        error: null,
      };
    }
    case "place": {
      const { to, seen } = step;
      if (now.open === null) {
        // The label of the place the last one went to, read twice.
        if ((now.runs.at(-1) ?? now.last)?.to === to) return now;
        return { ...now, error: `Scan a pallet's tag first, then ${to}.` };
      }
      const palletId = now.open;
      // Seen before its last move saved, it is not there any more.
      const fresh = seen?.palletId === palletId && now.runs.every((r) => r.palletId !== palletId);
      return {
        ...now,
        open: null,
        runs: [...now.runs, { palletId, to, from: fresh ? seen.at : undefined }],
        refused: now.refused.filter((r) => r.palletId !== palletId),
        error: null,
      };
    }
    case "moved": {
      const [done = null, ...runs] = now.runs;
      return { ...now, runs, last: done };
    }
    case "refused": {
      const [stuck, ...runs] = now.runs;
      if (stuck === undefined) return now;
      const { palletId } = stuck;
      const asked = step.again && now.open === null && runs.length === 0;
      return {
        ...now,
        runs,
        open: asked ? palletId : now.open,
        left:
          step.again && !asked && now.open !== palletId
            ? [...without(now.left, palletId), palletId]
            : now.left,
        refused: [
          ...now.refused.filter((r) => r.palletId !== palletId),
          { palletId, why: step.why },
        ],
      };
    }
    case "read":
      return { ...now, refused: now.refused.filter((r) => r.palletId !== step.palletId) };
    case "unknown":
      return { ...now, error: step.why };
  }
};
