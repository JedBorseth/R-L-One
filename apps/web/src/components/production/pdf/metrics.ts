import { measureExtraBold } from "@/components/pdf/kit/extrabold";
import { measureText } from "@/components/pdf/kit/measure";
import { timesSigns } from "@/components/pdf/kit/text";
import { FONT } from "@/components/pdf/kit/theme";

export type Weight = 400 | 500 | 600 | 700 | 800;

/** How wide `text` sets in Inter, in the units of `size`. */
export const measure = (text: string, size: number, weight: Weight = 400, letterSpacing = 0) =>
  weight === 800
    ? measureExtraBold(text, size, { letterSpacing })
    : measureText(text, { family: FONT.sans, weight, size, letterSpacing });

/** react-pdf's own ellipsis only cuts at a line break, so one long word runs on past its box. */
export const truncateTo = (
  value: string | number | null | undefined,
  width: number,
  size: number,
  weight: Weight = 400,
  mono = false,
) => {
  const text = value == null ? "" : String(value);
  const w = (t: string) =>
    mono
      ? measureText(t, { family: FONT.mono, weight: weight === 800 ? 700 : weight, size })
      : measure(t, size, weight);
  if (w(text) <= width) return text;
  const chars = [...text];
  while (chars.length > 0 && w(`${chars.join("")}…`) > width) chars.pop();
  return `${chars.join("").trimEnd()}…`;
};

/** "16 x 12 x 6" as "16 × 12 × 6": react-pdf won't substitute the sign after digits. */
export const timesSign = timesSigns;
