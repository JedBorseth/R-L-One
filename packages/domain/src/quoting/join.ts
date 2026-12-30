import type { SpecClosure } from "../Spec.ts";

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
