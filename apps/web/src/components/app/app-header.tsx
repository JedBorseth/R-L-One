import { Link } from "@tanstack/react-router";
import { MoonIcon, Rows3Icon, Rows4Icon, SearchIcon, SunIcon } from "lucide-react";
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
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useCompactView } from "@/lib/compact-view";
import { useTheme } from "@/lib/theme";
import type { SessionUser } from "@/server/session";
import { useBreadcrumbs, useDocumentTitle } from "./breadcrumbs";
import { NotificationBell } from "./notification-bell";
import { NotificationSettingsDialog } from "./notification-settings";

/** Sticky top bar of the content panel: sidebar toggle, breadcrumbs, search, notifications. */
export function AppHeader({ onSearch }: { readonly onSearch: () => void }) {
  const { crumbs, title } = useBreadcrumbs();
  useDocumentTitle(title);

  return (
    <header className="bg-background sticky top-0 z-20 flex h-(--app-header-h) shrink-0 items-center gap-2 border-b px-4 md:rounded-t-xl lg:px-6">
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
        <NotificationBell />
        <NotificationSettingsDialog />
        <CompactViewSwitch />
        <ThemeToggle />
      </div>
    </header>
  );
}

function CompactViewSwitch() {
  const { compact, setCompact } = useCompactView();
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          role="switch"
          aria-checked={compact}
          aria-label="Compact view"
          className="text-muted-foreground aria-checked:bg-accent aria-checked:text-foreground size-8"
          onClick={() => setCompact(!compact)}
        >
          {compact ? <Rows4Icon /> : <Rows3Icon />}
        </Button>
      </TooltipTrigger>
      <TooltipContent>
        {compact ? "Compact view is on" : "Compact view: fit more on screen"}
      </TooltipContent>
    </Tooltip>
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
 * ⌘K / Ctrl+K: go to any staff screen, find a record or run an action. The dialog (and cmdk)
 * is its own chunk: it loads when the browser is idle or the menu first opens, whichever is first.
 */
export function CommandMenu({
  open,
  onOpenChange,
  user,
  onSignOut,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** Only what this user's permissions open is listed. */
  readonly user: SessionUser;
  readonly onSignOut: () => void;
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
      <CommandMenuDialog
        open={open}
        onOpenChange={onOpenChange}
        user={user}
        onSignOut={onSignOut}
      />
    </Suspense>
  ) : null;
}
