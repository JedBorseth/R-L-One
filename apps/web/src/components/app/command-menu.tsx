import type { Permission } from "@rl-one/domain";
import { useNavigate } from "@tanstack/react-router";
import { MonitorIcon, MoonIcon, SunIcon } from "lucide-react";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
} from "@/components/ui/command";
import { useTheme } from "@/lib/theme";
import { visibleNavSections } from "./nav";

/** The ⌘K dialog: jump to any staff screen or switch theme. Loaded lazily by `CommandMenu`. */
export default function CommandMenuDialog({
  open,
  onOpenChange,
  permissions,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** Only screens these permissions open are listed. */
  readonly permissions: ReadonlyArray<Permission>;
}) {
  const navigate = useNavigate();
  const { setPreference } = useTheme();

  const run = (action: () => void) => {
    onOpenChange(false);
    action();
  };

  return (
    <CommandDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Jump to"
      description="Search screens and actions"
    >
      <CommandInput placeholder="Search screens and actions…" />
      <CommandList>
        <CommandEmpty>Nothing matches.</CommandEmpty>
        {visibleNavSections(permissions).map((section) => (
          <CommandGroup key={section.label} heading={section.label}>
            {section.items.map((item) => (
              <CommandItem
                key={item.to}
                value={`${item.title} ${(item.keywords ?? []).join(" ")}`}
                onSelect={() => run(() => navigate({ to: item.to }))}
              >
                <item.icon />
                {item.title}
              </CommandItem>
            ))}
          </CommandGroup>
        ))}
        <CommandSeparator />
        <CommandGroup heading="Theme">
          <CommandItem onSelect={() => run(() => setPreference("light"))}>
            <SunIcon /> Light
          </CommandItem>
          <CommandItem onSelect={() => run(() => setPreference("dark"))}>
            <MoonIcon /> Dark
          </CommandItem>
          <CommandItem onSelect={() => run(() => setPreference("system"))}>
            <MonitorIcon /> System
            <CommandShortcut>auto</CommandShortcut>
          </CommandItem>
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  );
}
