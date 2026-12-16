import type { PostCodeColour } from "@rl-one/domain";
import { cn } from "@/lib/utils";

/**
 * How a post code's colour (PCKm020) highlights a row on the delivery and collection
 * schedules: a light tint across the row and a stripe down its left edge, both printed.
 */
const TINT: Record<PostCodeColour, string> = {
  orange: "bg-orange-100 hover:bg-orange-100 dark:bg-orange-950/60 dark:hover:bg-orange-950/60",
  pink: "bg-pink-100 hover:bg-pink-100 dark:bg-pink-950/60 dark:hover:bg-pink-950/60",
  yellow: "bg-yellow-100 hover:bg-yellow-100 dark:bg-yellow-950/60 dark:hover:bg-yellow-950/60",
  green: "bg-green-100 hover:bg-green-100 dark:bg-green-950/60 dark:hover:bg-green-950/60",
  purple: "bg-purple-100 hover:bg-purple-100 dark:bg-purple-950/60 dark:hover:bg-purple-950/60",
  red: "bg-red-100 hover:bg-red-100 dark:bg-red-950/60 dark:hover:bg-red-950/60",
  blue: "bg-blue-100 hover:bg-blue-100 dark:bg-blue-950/60 dark:hover:bg-blue-950/60",
};

const STRIPE: Record<PostCodeColour, string> = {
  orange: "[&>td:first-child]:shadow-[inset_4px_0_0_var(--color-orange-500)]",
  pink: "[&>td:first-child]:shadow-[inset_4px_0_0_var(--color-pink-500)]",
  yellow: "[&>td:first-child]:shadow-[inset_4px_0_0_var(--color-yellow-500)]",
  green: "[&>td:first-child]:shadow-[inset_4px_0_0_var(--color-green-500)]",
  purple: "[&>td:first-child]:shadow-[inset_4px_0_0_var(--color-purple-500)]",
  red: "[&>td:first-child]:shadow-[inset_4px_0_0_var(--color-red-500)]",
  blue: "[&>td:first-child]:shadow-[inset_4px_0_0_var(--color-blue-500)]",
};

/**
 * The props that highlight a row in its post code's colour; none without one. `tint: false`
 * keeps only the stripe, for a row whose background already means something else.
 */
export const postCodeRowProps = (
  colour: PostCodeColour | null,
  { tint = true }: { readonly tint?: boolean } = {},
) =>
  colour === null
    ? {}
    : {
        className: cn(
          STRIPE[colour],
          tint && TINT[colour],
          "print:[print-color-adjust:exact] print:[-webkit-print-color-adjust:exact]",
        ),
        "data-postcode-colour": colour,
      };
