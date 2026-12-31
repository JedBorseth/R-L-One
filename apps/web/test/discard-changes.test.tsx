import { Children, isValidElement, type ReactNode } from "react";
import { expect, test } from "vitest";
import { DiscardChangesDialog } from "@/components/confirm";

type Clickable = { readonly children?: ReactNode; readonly onClick?: () => void };

/** The button inside `node` that reads `label`. */
const buttonNamed = (node: ReactNode, label: string): Clickable | undefined => {
  for (const child of Children.toArray(node)) {
    if (!isValidElement<Clickable>(child)) continue;
    if (child.props.children === label) return child.props;
    const inside = buttonNamed(child.props.children, label);
    if (inside) return inside;
  }
};

test("Discard leaves: the router keeps the first answer, and closing the question means stay", async () => {
  const answer = await new Promise<"left" | "stayed">((resolve) => {
    // As the router's blocker works: one promise, which `proceed` or `reset` settles.
    const dialog = DiscardChangesDialog({
      open: true,
      onOpenChange: (open) => !open && resolve("stayed"),
      onDiscard: () => resolve("left"),
    });
    buttonNamed(dialog, "Discard")?.onClick?.();
  });
  expect(answer).toBe("left");
});
