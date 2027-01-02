import {
  canCall,
  type Permission,
  PREVIEW_ROLE_COOKIE,
  type Role,
  type RpcName,
} from "@rl-one/domain";
import { useRouteContext } from "@tanstack/react-router";
import { mayOpen } from "@/components/app/nav";
import type { SessionUser } from "@/server/session";

/** What the signed-in user may do, for hiding what they can't. */
export interface Access {
  readonly user: SessionUser;
  /** True when the user holds `permission`. */
  readonly can: (permission: Permission) => boolean;
  /** True when the user may call `rpc` (RPC_PERMISSIONS). */
  readonly canCall: (rpc: RpcName) => boolean;
  /**
   * True when the user may open the screen at this route ("/customers/$code"). For a link: an RPC a
   * screen reads may ask for less than the screen does, so `canCall` can lead to "You don't have
   * access to this screen".
   */
  readonly opens: (screen: string) => boolean;
  /** Set while an admin previews RL One as this role. */
  readonly previewRole: Role | undefined;
  /** True when the user (themselves, not a previewed role) can manage users. */
  readonly isAdmin: boolean;
}

export const accessOf = (user: SessionUser): Access => ({
  user,
  can: (permission) => user.permissions.includes(permission),
  canCall: (rpc) => canCall(user.permissions, rpc),
  opens: (screen) => mayOpen(user.permissions, screen),
  previewRole: user.previewRole,
  isAdmin: user.roles.includes("admin"),
});

/**
 * The signed-in user's access, on any staff screen. The server enforces every permission
 * regardless; screens use this to hide what the user can't open or do.
 *
 * ```tsx
 * const { can } = useAccess();
 * {can("sales.edit") && <Button>New customer</Button>}
 * ```
 */
export function useAccess(): Access {
  const { user } = useRouteContext({ from: "/_staff" });
  return accessOf(user);
}

/**
 * Starts (or with `undefined`, stops) previewing RL One as `role`. The website reads the
 * cookie on every request and honours it only for admins; the page reloads so every
 * screen and cached query picks up the previewed permissions.
 */
export function setPreviewRole(role: Role | undefined): void {
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  // biome-ignore lint/suspicious/noDocumentCookie: the Cookie Store API isn't in every browser staff use.
  document.cookie =
    role === undefined
      ? `${PREVIEW_ROLE_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax${secure}`
      : `${PREVIEW_ROLE_COOKIE}=${role}; Path=/; SameSite=Lax${secure}`;
  window.location.reload();
}
