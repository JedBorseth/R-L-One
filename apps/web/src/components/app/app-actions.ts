import { ROLE_DEFINITIONS, ROLES, type Role } from "@rl-one/domain";
import {
  BellIcon,
  CandyIcon,
  CircleHelpIcon,
  EyeIcon,
  EyeOffIcon,
  LinkIcon,
  LogOutIcon,
  type LucideIcon,
  MonitorIcon,
  MoonIcon,
  PackageIcon,
  PanelLeftIcon,
  PartyPopperIcon,
  Rows4Icon,
  SaveIcon,
  SunIcon,
} from "lucide-react";
import type { Celebration } from "@/lib/confetti";
import type { ThemePreference } from "@/lib/theme";
import type { SessionUser } from "@/server/session";
import type { MenuEntry } from "./command-search";

type AppActionRun =
  | { readonly do: "theme"; readonly preference: ThemePreference }
  | { readonly do: "toggle-sidebar" }
  | { readonly do: "toggle-compact" }
  | { readonly do: "notification-settings" }
  /** The user guide's pages about the screen on show. */
  | { readonly do: "help" }
  | { readonly do: "copy-link" }
  | { readonly do: "celebrate"; readonly celebration: Celebration }
  /** The long way to save nothing (`save-marathon.tsx`). */
  | { readonly do: "save" }
  /** `undefined` goes back to the admin's own access. */
  | { readonly do: "preview"; readonly role: Role | undefined }
  | { readonly do: "sign-out" };

export interface AppAction extends MenuEntry {
  readonly icon: LucideIcon;
  readonly run: AppActionRun;
  /** Its keyboard shortcut, shown beside it. */
  readonly shortcut?: string;
  /** Left out until something is typed: one of many alike. */
  readonly searchOnly?: true;
}

/** What the ⌘K menu does to the app itself, rather than to a record. */
export const appActionsFor = (
  user: Pick<SessionUser, "roles"> & { readonly previewRole?: Role | undefined },
): ReadonlyArray<AppAction> => [
  // First, so an admin who forgot they were previewing finds the way out.
  ...(user.previewRole
    ? [
        {
          title: "Stop preview",
          icon: EyeOffIcon,
          run: { do: "preview", role: undefined },
          keywords: ["preview as myself", "role"],
        } as const,
      ]
    : []),
  {
    title: "Help with this screen",
    icon: CircleHelpIcon,
    run: { do: "help" },
    keywords: ["guide", "manual", "how to", "docs", "instructions", "support"],
    aliases: ["help", "user guide"],
  },
  {
    title: "Copy link to this page",
    icon: LinkIcon,
    run: { do: "copy-link" },
    keywords: ["url", "share"],
    aliases: ["copy link"],
  },
  {
    title: "Toggle sidebar",
    icon: PanelLeftIcon,
    run: { do: "toggle-sidebar" },
    keywords: ["hide", "show", "menu"],
    shortcut: "⌘B",
  },
  {
    title: "Compact view on or off",
    icon: Rows4Icon,
    run: { do: "toggle-compact" },
    keywords: ["dense", "density", "small", "rows", "roomy"],
    aliases: ["compact view", "compact"],
  },
  {
    title: "Notification settings",
    icon: BellIcon,
    run: { do: "notification-settings" },
    keywords: ["bell", "push", "mentions", "preferences", "watching", "watched records"],
    aliases: ["notifications"],
  },
  {
    title: "Light theme",
    icon: SunIcon,
    run: { do: "theme", preference: "light" },
    aliases: ["light mode"],
  },
  {
    title: "Dark theme",
    icon: MoonIcon,
    run: { do: "theme", preference: "dark" },
    aliases: ["dark mode"],
  },
  {
    title: "System theme",
    icon: MonitorIcon,
    run: { do: "theme", preference: "system" },
    keywords: ["mode", "auto"],
  },
  // The server honours a preview only for an admin.
  ...(user.roles.includes("admin")
    ? ROLES.filter((role) => role !== user.previewRole).map(
        (role): AppAction => ({
          title: `Preview as ${ROLE_DEFINITIONS[role].label}`,
          icon: EyeIcon,
          run: { do: "preview", role },
          // The role id too: "estimating" finds "Preview as Quoting".
          keywords: ["role", "permissions", role],
          searchOnly: true,
        }),
      )
    : []),
  {
    title: "Throw confetti",
    icon: PartyPopperIcon,
    run: { do: "celebrate", celebration: "confetti" },
    keywords: ["celebrate", "party", "fun", "hooray"],
    aliases: ["confetti"],
  },
  {
    title: "Rain boxes",
    icon: PackageIcon,
    run: { do: "celebrate", celebration: "boxes" },
    keywords: ["celebrate", "party", "fun", "cardboard", "box rain"],
    aliases: ["box rain", "rain boxes", "make it rain"],
  },
  {
    title: "Dancing Rolo",
    icon: CandyIcon,
    run: { do: "celebrate", celebration: "rolo" },
    keywords: ["celebrate", "party", "fun", "chocolate", "caramel", "candy"],
    aliases: ["rolo", "rolos", "dance"],
  },
  {
    title: "Save",
    icon: SaveIcon,
    run: { do: "save" },
    keywords: ["update", "fun", "save changes"],
    aliases: ["save changes"],
  },
  {
    title: "Sign out",
    icon: LogOutIcon,
    run: { do: "sign-out" },
    aliases: ["log out", "logout", "log off", "logoff", "signout"],
  },
];
