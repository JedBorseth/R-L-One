import { scoresInches } from "@/lib/units";

interface WithMillScores {
  readonly millScores16ths: ReadonlyArray<number>;
  readonly withMillScores: boolean;
}

/**
 * "Mill scores 5.875 – 4.375 – 5.875″" when the sheets are ordered with them, "No mill scores" when
 * ordered plain, null when the line has none to choose.
 */
export const millScoresText = (line: WithMillScores): string | null =>
  line.millScores16ths.length === 0
    ? null
    : line.withMillScores
      ? `Mill scores ${scoresInches(line.millScores16ths)}`
      : "No mill scores";

export const withMillScoresLabel = (scores: ReadonlyArray<number>) =>
  `With mill scores (${scoresInches(scores)})`;
