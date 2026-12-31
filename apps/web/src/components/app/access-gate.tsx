import { type Permission, ROLE_DEFINITIONS, type Role } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import {
  ClockIcon,
  EyeIcon,
  HourglassIcon,
  LockIcon,
  LogOutIcon,
  ShieldOffIcon,
  XIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { setPreviewRole } from "@/lib/access";
import { whoCan } from "@/lib/who-can";
import type { SessionUser } from "@/server/session";
import { BrandMark } from "./brand";

/**
 * The whole page for a signed-in user who can't use RL One now: pending (no admin has
 * given them a role), disabled, or outside the hours they may use it.
 */
export function NoAccessYet({
  user,
  onSignOut,
}: {
  readonly user: SessionUser;
  readonly onSignOut: () => void;
}) {
  const disabled = user.status === "disabled";
  const restricted = user.status === "restricted";
  const hours = user.accessHours ? `${user.accessHours.from} to ${user.accessHours.until}` : "";
  return (
    <main className="bg-sidebar flex min-h-screen items-center justify-center px-6 py-12">
      <div className="bg-card shadow-card w-full max-w-md rounded-2xl p-8">
        <div className="mb-6 flex items-center gap-3">
          <BrandMark className="size-9" />
          <span className="text-lg font-semibold tracking-tight">RL One</span>
        </div>
        <div className="mb-4 flex items-center gap-2">
          {disabled ? (
            <ShieldOffIcon className="text-critical-ink size-5" />
          ) : restricted ? (
            <ClockIcon className="text-warning-ink size-5" />
          ) : (
            <HourglassIcon className="text-muted-foreground size-5" />
          )}
          <h1 className="text-xl font-semibold tracking-[-0.02em]" data-testid="no-access-title">
            {disabled
              ? "Your account is disabled"
              : restricted
                ? "Outside your access hours"
                : "Waiting for access"}
          </h1>
        </div>
        <p className="text-muted-foreground text-sm">
          {disabled
            ? "An admin has turned off your RL One account. Ask them to turn it back on if you still need it."
            : restricted
              ? `You can use RL One from ${hours} (Vancouver time). Ask an admin if you need it at other times.`
              : "You're signed in, but an admin hasn't given you a role yet. Ask them to open Setup → Users and roles and give you one, then reload this page."}
        </p>
        <p className="text-muted-foreground mt-4 text-xs">
          Signed in as <span className="text-foreground font-medium">{user.email}</span>
        </p>
        <div className="mt-6 flex gap-2">
          {!disabled && (
            <Button variant="outline" onClick={() => window.location.reload()}>
              Reload
            </Button>
          )}
          <Button variant="ghost" onClick={onSignOut}>
            <LogOutIcon /> Sign out
          </Button>
        </div>
      </div>
    </main>
  );
}

/** In place of a screen the user's roles don't cover. */
export function NoAccess({ needs }: { readonly needs?: Permission | undefined }) {
  return (
    <Empty className="min-h-[60vh]" data-testid="no-access">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <LockIcon />
        </EmptyMedia>
        <EmptyTitle>You don't have access to this screen</EmptyTitle>
        <EmptyDescription>
          Your roles don't include it.
          {needs !== undefined && ` It is for ${whoCan(needs)}.`} Ask an admin if you need it for
          your work.
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button variant="outline" asChild>
          <Link to="/">Go to the dashboard</Link>
        </Button>
      </EmptyContent>
    </Empty>
  );
}

/** Across the top of every screen while an admin previews a role. */
export function PreviewBanner({ role }: { readonly role: Role }) {
  return (
    <div
      className="bg-brand-soft text-foreground flex items-center gap-2 px-4 py-2 text-sm"
      data-testid="preview-banner"
    >
      <EyeIcon className="size-4 shrink-0" />
      <span className="min-w-0 flex-1">
        Previewing RL One as <strong>{ROLE_DEFINITIONS[role].label}</strong>. You see and can do
        only what that role can.
      </span>
      <Button size="sm" variant="outline" onClick={() => setPreviewRole(undefined)}>
        <XIcon /> Stop preview
      </Button>
    </div>
  );
}
