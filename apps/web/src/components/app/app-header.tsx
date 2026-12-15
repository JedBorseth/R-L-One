import type { Permission } from "@rl-one/domain";
import { Link, useRouterState } from "@tanstack/react-router";
import { MoonIcon, SearchIcon, SunIcon } from "lucide-react";
import { Fragment, lazy, Suspense, useEffect, useState } from "react";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { Button } from "@/components/ui/button";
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

const CommandMenuDialog = lazy(() => import("./command-menu"));

/** Starts loading the command menu once the browser is idle, so ⌘K opens it at once. */
const preloadCommandMenu = () => {
  const load = () => void import("./command-menu");
  if (typeof window.requestIdleCallback === "function") {
    const id = window.requestIdleCallback(load, { timeout: 5000 });
    return () => window.cancelIdleCallback(id);
  }
  const id = window.setTimeout(load, 2000);
  return () => window.clearTimeout(id);
};

/**
 * ⌘K / Ctrl+K: jump to any staff screen or switch theme. The dialog (and cmdk) is its own
 * chunk: it loads when the browser is idle or the menu first opens, whichever is first.
 */
export function CommandMenu({
  open,
  onOpenChange,
  permissions,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** Only screens these permissions open are listed. */
  readonly permissions: ReadonlyArray<Permission>;
}) {
  const [mounted, setMounted] = useState(open);
  if (open && !mounted) setMounted(true);

  useEffect(preloadCommandMenu, []);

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

  return mounted ? (
    <Suspense fallback={null}>
      <CommandMenuDialog open={open} onOpenChange={onOpenChange} permissions={permissions} />
    </Suspense>
  ) : null;
}
