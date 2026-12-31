import { Link } from "@tanstack/react-router";
import { CircleHelpIcon, LogOutIcon } from "lucide-react";
import type { ReactNode } from "react";
import { showHelp } from "@/components/help/help-store";
import { Button } from "@/components/ui/button";
import { CompactView } from "@/lib/compact-view";
import type { SessionUser } from "@/server/session";
import { PreviewBanner } from "./access-gate";
import { BrandMark } from "./brand";
import { useBreadcrumbs, useDocumentTitle } from "./breadcrumbs";
import { NotificationBell } from "./notification-bell";
import { NotificationSettingsDialog } from "./notification-settings";

/** Whether an address is one somebody from outside the company may open. */
export const isOutsidePage = (pathname: string): boolean =>
  /^\/design-requests(\/|$)/.test(pathname);

/**
 * RL One for somebody from outside the company (docs/auth.md, "People outside the company"):
 * the design requests, the bell and Sign out. No sidebar, search or page editing, which would
 * name screens they can't open and ask the server for what it refuses them.
 */
export function OutsideShell({
  user,
  onSignOut,
  children,
}: {
  readonly user: SessionUser;
  readonly onSignOut: () => void;
  readonly children: ReactNode;
}) {
  useDocumentTitle(useBreadcrumbs().title);
  return (
    <div className="bg-background flex min-h-svh flex-col">
      <CompactView />
      {user.previewRole && <PreviewBanner role={user.previewRole} />}
      <header className="bg-background sticky top-0 z-20 flex h-(--app-header-h) shrink-0 items-center gap-3 border-b px-4 lg:px-6">
        <Link to="/design-requests" className="flex min-w-0 items-center gap-2.5 font-semibold">
          <BrandMark className="size-6 shrink-0" />
          <span className="truncate">R&L Packaging design requests</span>
        </Link>
        <div className="ml-auto flex items-center gap-2">
          <span className="text-muted-foreground hidden max-w-48 truncate text-sm sm:inline">
            {user.name || user.email}
          </span>
          <Button
            variant="ghost"
            size="sm"
            className="text-muted-foreground"
            onClick={() =>
              showHelp({ at: "page", path: "sales/design-requests.md#if-you-are-the-designer" })
            }
          >
            <CircleHelpIcon />
            <span className="max-sm:sr-only">Help</span>
          </Button>
          <NotificationBell />
          <NotificationSettingsDialog />
          <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={onSignOut}>
            <LogOutIcon />
            <span className="max-sm:sr-only">Sign out</span>
          </Button>
        </div>
      </header>
      <main className="min-w-0 flex-1">{children}</main>
    </div>
  );
}
