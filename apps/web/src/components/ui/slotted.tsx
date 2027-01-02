import type { ClassValue } from "clsx";
import type { ComponentProps, ElementType, FunctionComponent, JSX } from "react";
import { cn } from "@/lib/utils";

/**
 * A part that is one element: `tag` with its `data-slot`, its `classes`, to which a `className`
 * adds, and any `fixed` props, which those it is given replace.
 */
export function slotted<Tag extends ElementType>(
  tag: Tag,
  slot: string,
  classes?: ClassValue,
  fixed?: Readonly<Record<string, unknown>>,
): (props: ComponentProps<Tag>) => JSX.Element {
  const Tag: ElementType = tag;
  const own = { "data-slot": slot, ...fixed };
  /** The classes alone, worked out once: a long table draws thousands of cells that add none. */
  let alone: string | undefined;
  const classesWith = (className: string | undefined) => {
    if (className) return cn(classes, className);
    alone ??= cn(classes);
    return alone;
  };
  const Part: FunctionComponent<{ readonly className?: string }> = classes
    ? ({ className, ...props }) => <Tag {...own} className={classesWith(className)} {...props} />
    : (props) => <Tag {...own} {...props} />;
  // What React DevTools calls it: "dialog-title" is DialogTitle.
  Part.displayName = slot.replace(/(?:^|-)(\w)/g, (_, first: string) => first.toUpperCase());
  return Part as (props: ComponentProps<Tag>) => JSX.Element;
}
