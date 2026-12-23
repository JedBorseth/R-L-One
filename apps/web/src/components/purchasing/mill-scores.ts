import { scoresInches } from "@/lib/units";

interface WithMillScores {
  readonly millScores16ths: ReadonlyArray<number>;
  readonly withMillScores: boolean;
}

/**
 * How a board PO line's mill scores read (Trello card 86): "Mill scores 5.875 – 4.375 –
 * 5.875″" when the sheets are ordered with them, "No mill scores" when ordered plain, and
 * null when the line has none to choose (not board for a job whose item has mill scores).
 */
export const millScoresText = (line: WithMillScores): string | null =>
  line.millScores16ths.length === 0
    ? null
    : line.withMillScores
      ? `Mill scores ${scoresInches(line.millScores16ths)}`
      : "No mill scores";

/** The label of the "with mill scores" tick, with the scores it orders. */
export const withMillScoresLabel = (scores: ReadonlyArray<number>) =>
  `With mill scores (${scoresInches(scores)})`;
