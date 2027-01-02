import type { SpecClosure } from "../Spec.ts";

/** "" when the steps name no way, or several. A laminating or labelling glue step joins no box. */
export const joinOfSteps = (steps: ReadonlyArray<string>): string => {
  const ways = new Set(
    steps
      .filter((s) => !/laminat|label|lamina|partition/i.test(s))
      .flatMap((s) => [
        ...(/\bglu(e|ed|er|ing)\b/i.test(s) ? ["Glued"] : []),
        ...(/\b(stitch|stapl)/i.test(s) ? ["Stitched"] : []),
        ...(/\btap(e|ed|er|ing)\b/i.test(s) ? ["Taped"] : []),
      ]),
  );
  return ways.size === 1 ? ([...ways][0] ?? "") : "";
};

/**
 * From the quote's Join on the customer's copy, which may be typed. Null when it says nothing an
 * item can hold.
 */
export const closureOfJoin = (join: string): SpecClosure | null => {
  const text = join.trim().toLowerCase();
  if (text === "") return null;
  if (/\b(un-?glued|not glued|no glue|flat|none|knocked down)\b/.test(text)) return "none";
  const stitched = /stitch|stapl/.test(text);
  if (/hot[- ]?(melt|glue)/.test(text)) return stitched ? null : "hot_glue";
  const glued = /glue/.test(text);
  const taped = /\btaped?\b/.test(text);
  if (taped) return stitched || glued ? null : "tape";
  if (stitched && glued) return /\bor\b|\//.test(text) ? "either" : "stitch_and_glue";
  if (stitched) return "stitch";
  return glued ? "glue" : null;
};
