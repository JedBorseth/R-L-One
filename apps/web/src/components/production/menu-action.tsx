import type { LucideIcon } from "lucide-react";
import type { ComponentProps } from "react";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";

export function MenuAction({
  icon: Icon,
  label,
  run,
  ...item
}: {
  readonly icon: LucideIcon;
  readonly label: string;
  readonly run: () => unknown;
} & Pick<ComponentProps<typeof DropdownMenuItem>, "variant" | "disabled">) {
  return (
    <DropdownMenuItem onSelect={() => void run()} {...item}>
      <Icon />
      {label}
    </DropdownMenuItem>
  );
}
