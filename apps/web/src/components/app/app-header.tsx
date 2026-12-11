import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { MonitorIcon, MoonIcon, SearchIcon, SunIcon } from "lucide-react";
import { Fragment, useEffect } from "react";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { Button } from "@/components/ui/button";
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
import { Kbd } from "@/components/ui/kbd";
import { Separator } from "@/components/ui/separator";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { useTheme } from "@/lib/theme";
import { navItemFor, navSections } from "./nav";

/** Sticky top bar of the content panel: sidebar toggle, breadcrumbs, search. */
export function AppHeader({ onSearch }: { readonly onSearch: () => void }) {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const item = navItemFor(pathname);
  const section = navSections.find((s) => s.items.some((i) => i.to === item?.to));
  const detail =
    item && item.to !== "/" && pathname !== item.to
      ? decodeURIComponent(pathname.slice(item.to.length + 1).split("/")[0] ?? "")
      : null;

  const crumbs: Array<{ label: string; to?: string }> = [];
  if (section && section.label !== "Overview") crumbs.push({ label: section.label });
  if (item) crumbs.push({ label: item.title, ...(detail ? { to: item.to } : {}) });
  if (detail) crumbs.push({ label: detail });

  return (
    <header className="bg-background/80 sticky top-0 z-20 flex h-14 shrink-0 items-center gap-2 border-b px-4 backdrop-blur-md md:rounded-t-xl lg:px-6">
      <SidebarTrigger className="text-muted-foreground -ml-1.5" />
      <Separator orientation="vertical" className="mr-1 data-[orientation=vertical]:h-4" />
      <Breadcrumb>
        <BreadcrumbList>
          {crumbs.map((crumb, index) => (
            <Fragment key={`${crumb.label}-${index}`}>
              {index > 0 && <BreadcrumbSeparator />}
              <BreadcrumbItem>
                {index === crumbs.length - 1 ? (
                  <BreadcrumbPage className="font-medium">{crumb.label}</BreadcrumbPage>
                ) : crumb.to ? (
                  <BreadcrumbLink asChild>
                    <Link to={crumb.to}>{crumb.label}</Link>
                  </BreadcrumbLink>
                ) : (
                  <span>{crumb.label}</span>
                )}
              </BreadcrumbItem>
            </Fragment>
          ))}
        </BreadcrumbList>
      </Breadcrumb>
      <div className="ml-auto flex items-center gap-2">
        <Button
          variant="outline"
          size="sm"
          onClick={onSearch}
          className="text-muted-foreground hidden h-8 w-56 justify-start gap-2 font-normal lg:flex"
        >
          <SearchIcon />
          Jump to…
          <Kbd className="ml-auto">⌘K</Kbd>
        </Button>
        <ThemeToggle />
      </div>
    </header>
  );
}

function ThemeToggle() {
  const { resolved, setPreference } = useTheme();
  return (
    <Button
      variant="ghost"
      size="icon"
      className="text-muted-foreground size-8"
      aria-label="Toggle dark mode"
      onClick={() => setPreference(resolved === "dark" ? "light" : "dark")}
    >
      {resolved === "dark" ? <SunIcon /> : <MoonIcon />}
    </Button>
  );
}

/** ⌘K / Ctrl+K: jump to any staff screen or switch theme. */
export function CommandMenu({
  open,
  onOpenChange,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const navigate = useNavigate();
  const { setPreference } = useTheme();

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() === "k" && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        onOpenChange(!open);
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, onOpenChange]);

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
        {navSections.map((section) => (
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
