import { useAtomValue } from "@effect/atom-react";
import type { ItemFlag, ItemFlagColour } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { cn } from "@/lib/utils";
import { itemFlagsAtom } from "@/rpc/item-flags";

/**
 * Item flags (Setup > Item flags; Trello card 70): small coloured dots that say what kind of
 * product an item is (Box, Pad, Die Cut, ...), shown next to items, quotes, order lines and
 * jobs wherever they are listed. One component, so every screen shows them the same way.
 */

/** The dot for each palette colour: a solid fill, ringed so it reads on light and dark. */
export const ITEM_FLAG_DOT: Record<ItemFlagColour, string> = {
  yellow: "bg-yellow-400",
  orange: "bg-orange-500",
  red: "bg-red-600",
  pink: "bg-pink-400",
  purple: "bg-purple-600",
  blue: "bg-blue-600",
  sky: "bg-sky-400",
  teal: "bg-teal-500",
  green: "bg-green-600",
  lime: "bg-lime-400",
  brown: "bg-amber-800",
  grey: "bg-zinc-400",
};

const dotClass =
  "inline-block size-2.5 shrink-0 rounded-full ring-1 ring-black/25 dark:ring-white/40";

/** One flag's dot, with its name for a tooltip and screen readers. */
export function ItemFlagDot({
  flag,
  className,
}: {
  readonly flag: Pick<ItemFlag, "name" | "colour">;
  readonly className?: string;
}) {
  return (
    <span
      role="img"
      aria-label={flag.name}
      title={flag.name}
      className={cn(dotClass, ITEM_FLAG_DOT[flag.colour], className)}
    />
  );
}

/** The flags with these ids, in the setup's order; unknown ids (just deleted) are skipped. */
export function useItemFlags(ids: ReadonlyArray<number> | undefined): ReadonlyArray<ItemFlag> {
  const result = useAtomValue(itemFlagsAtom);
  if (!ids || ids.length === 0 || !AsyncResult.isSuccess(result)) return [];
  const wanted = new Set(ids);
  return result.value.flags.filter((f) => wanted.has(f.id));
}

/**
 * The flags on a row, side by side; nothing when it has none. `ids` comes from the row's
 * `flagIds`. Pass `labelled` to print the names beside the dots (item and job headings).
 */
export function ItemFlags({
  ids,
  labelled = false,
  className,
}: {
  readonly ids: ReadonlyArray<number> | undefined;
  readonly labelled?: boolean;
  readonly className?: string;
}) {
  const flags = useItemFlags(ids);
  if (flags.length === 0) return null;
  if (labelled) {
    return (
      <span className={cn("inline-flex flex-wrap items-center gap-x-2 gap-y-1", className)}>
        {flags.map((f) => (
          <span key={f.id} className="inline-flex items-center gap-1 text-muted-foreground text-xs">
            <ItemFlagDot flag={f} />
            {f.name}
          </span>
        ))}
      </span>
    );
  }
  return (
    <span
      data-testid="item-flags"
      className={cn("inline-flex shrink-0 items-center gap-0.5 align-middle", className)}
    >
      {flags.map((f) => (
        <ItemFlagDot key={f.id} flag={f} />
      ))}
    </span>
  );
}
