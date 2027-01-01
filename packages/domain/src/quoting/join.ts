import type { SpecClosure } from "../Spec.ts";

/**
 * The Join a quote's own steps come to: the one way they name, "" when they name none or several.
 * A laminating or labelling glue step joins no box.
 */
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
 * How the item is closed, from the quote's Join (the customer's copy: "Glued", "Stitched",
 * "Unglued", or typed). Null when it says nothing an item can hold.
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
