import { ROLE_DEFINITIONS, ROLES, type Role } from "@rl-one/domain";
import { Link, rootRouteId, useLoaderData, useRouterState } from "@tanstack/react-router";
import {
  BellIcon,
  ChevronRightIcon,
  ChevronsUpDownIcon,
  EyeIcon,
  LogOutIcon,
  MonitorIcon,
  MoonIcon,
  PinIcon,
  PinOffIcon,
  SearchIcon,
  SunIcon,
} from "lucide-react";
import { memo, useEffect, useState } from "react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Kbd } from "@/components/ui/kbd";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  useSidebar,
} from "@/components/ui/sidebar";
import { setPreviewRole } from "@/lib/access";
import { useCompactView } from "@/lib/compact-view";
import { initials } from "@/lib/format";
import { prefetchOn } from "@/lib/prefetch-routes";
import { type ThemePreference, useTheme } from "@/lib/theme";
import { cn } from "@/lib/utils";
import type { SessionUser } from "@/server/session";
import { BrandMark } from "./brand";
import { type NavSection, navItemFor, visibleNavSections } from "./nav";
import { readNavFolds, rememberNavFold } from "./nav-folds";
import {
  type NavPins,
  pinnable,
  readNavPins,
  rememberNavPins,
  togglePin,
  withPins,
} from "./nav-pins";
import { showNotificationSettings } from "./notification-settings-store";

/**
 * Memoised, like the header: it redraws when the page or its own state changes, not every
 * time the staff layout around it does.
 */
export const AppSidebar = memo(function AppSidebar({
  user,
  onSearch,
  onSignOut,
}: {
  readonly user: SessionUser;
  readonly onSearch: () => void;
  readonly onSignOut: () => void;
}) {
  const { email, name } = user;
  const appName = useLoaderData({ from: rootRouteId });
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const active = navItemFor(pathname);
  const { preference, setPreference } = useTheme();
  const { compact, setCompact } = useCompactView();
  const displayName = name || email.split("@")[0] || email;
  const isAdmin = user.roles.includes("admin");
  // On a phone the sidebar is a sheet over the page: close it once a screen is picked.
  const { setOpenMobile } = useSidebar();
  useEffect(() => setOpenMobile(false), [pathname, setOpenMobile]);
  const [pins, setPins] = useState(readNavPins);
  const onTogglePin = (to: string) => {
    const next = togglePin(pins, to);
    setPins(next);
    rememberNavPins(next);
  };

  return (
    <Sidebar variant="inset" collapsible="icon">
      <SidebarHeader className="gap-3 pt-3">
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="lg" asChild className="hover:bg-transparent">
              <Link to="/">
                {/* Wrapped: the menu button shrinks a direct child svg to an icon. */}
                <span className="text-sidebar-accent-foreground flex size-8 shrink-0 items-center justify-center">
                  <BrandMark className="size-7" />
                </span>
                <div className="grid flex-1 text-left leading-tight">
                  <span className="text-sidebar-accent-foreground text-[15px] font-semibold tracking-[-0.01em]">
                    {appName}
                  </span>
                  <span className="text-muted-foreground text-xs">RL Packaging</span>
                </div>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              onClick={onSearch}
              tooltip="Search"
              className="bg-background text-muted-foreground shadow-card hover:bg-background hover:text-foreground h-8"
            >
              <SearchIcon />
              <span>Search…</span>
              <Kbd className="ml-auto group-data-[collapsible=icon]:hidden">⌘K</Kbd>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>

      <SidebarContent className="gap-0">
        <nav aria-label="Main">
          {withPins(visibleNavSections(user), pins).map((section) => (
            <NavGroup
              key={section.label}
              section={section}
              activeTo={active?.to}
              pins={pins}
              onTogglePin={onTogglePin}
            />
          ))}
        </nav>
      </SidebarContent>

      <SidebarFooter>
        <SidebarMenu>
          <SidebarMenuItem>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <SidebarMenuButton
                  size="lg"
                  className="data-[state=open]:bg-sidebar-accent"
                  data-testid="user-menu"
                >
                  <Avatar className="size-8 rounded-lg">
                    <AvatarFallback className="bg-brand-soft text-foreground rounded-lg text-xs font-semibold">
                      {initials(displayName)}
                    </AvatarFallback>
                  </Avatar>
                  <div className="grid flex-1 text-left text-sm leading-tight">
                    <span className="text-sidebar-accent-foreground truncate font-medium">
                      {displayName}
                    </span>
                    <span
                      className="text-muted-foreground truncate text-xs"
                      data-testid="signed-in-as"
                    >
                      {email}
                    </span>
                  </div>
                  <ChevronsUpDownIcon className="text-muted-foreground ml-auto size-4" />
                </SidebarMenuButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                side="top"
                align="start"
                className="w-(--radix-dropdown-menu-trigger-width) min-w-56"
              >
                <DropdownMenuLabel className="text-muted-foreground text-xs font-normal">
                  Theme
                </DropdownMenuLabel>
                <DropdownMenuRadioGroup
                  value={preference}
                  onValueChange={(v) => setPreference(v as ThemePreference)}
                >
                  <DropdownMenuRadioItem value="light">
                    <SunIcon /> Light
                  </DropdownMenuRadioItem>
                  <DropdownMenuRadioItem value="dark">
                    <MoonIcon /> Dark
                  </DropdownMenuRadioItem>
                  <DropdownMenuRadioItem value="system">
                    <MonitorIcon /> System
                  </DropdownMenuRadioItem>
                </DropdownMenuRadioGroup>
                <DropdownMenuSeparator />
                <DropdownMenuCheckboxItem checked={compact} onCheckedChange={setCompact}>
                  Compact view
                </DropdownMenuCheckboxItem>
                <DropdownMenuItem
                  onSelect={() => {
                    setOpenMobile(false);
                    showNotificationSettings("settings");
                  }}
                >
                  <BellIcon /> Notification settings
                </DropdownMenuItem>
                {isAdmin && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuSub>
                      <DropdownMenuSubTrigger data-testid="preview-as">
                        <EyeIcon /> Preview as role
                      </DropdownMenuSubTrigger>
                      <DropdownMenuSubContent>
                        <DropdownMenuRadioGroup
                          value={user.previewRole ?? ""}
                          onValueChange={(v) => setPreviewRole(v === "" ? undefined : (v as Role))}
                        >
                          <DropdownMenuRadioItem value="">Myself</DropdownMenuRadioItem>
                          {ROLES.map((role) => (
                            <DropdownMenuRadioItem key={role} value={role}>
                              {ROLE_DEFINITIONS[role].label}
                            </DropdownMenuRadioItem>
                          ))}
                        </DropdownMenuRadioGroup>
                      </DropdownMenuSubContent>
                    </DropdownMenuSub>
                  </>
                )}
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={onSignOut}>
                  <LogOutIcon /> Sign out
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
});

function NavGroup({
  section,
  activeTo,
  pins,
  onTogglePin,
}: {
  readonly section: NavSection;
  readonly activeTo: string | undefined;
  readonly pins: NavPins;
  readonly onTogglePin: (to: string) => void;
}) {
  const foldable = section.label !== "Overview";
  const [open, setOpen] = useState(
    () => !foldable || (readNavFolds()[section.label] ?? !section.startsFolded),
  );
  // Folded, a group still shows the screen you are on.
  const items = open ? section.items : section.items.filter((item) => item.to === activeTo);
  const toggle = () => {
    setOpen(!open);
    rememberNavFold(section.label, !open);
  };
  return (
    <SidebarGroup className="compact:py-0.5 py-1.5">
      {foldable && (
        <SidebarGroupLabel
          asChild
          // Hidden on the icon rail, where it would otherwise lie unseen over the icon above.
          className="text-muted-foreground/80 hover:text-foreground h-7 text-[11px] font-medium tracking-wide uppercase group-data-[collapsible=icon]:invisible"
        >
          <button type="button" aria-expanded={open} onClick={toggle}>
            {section.label}
            <ChevronRightIcon
              className={cn("ml-auto size-3.5 transition-transform", open && "rotate-90")}
            />
          </button>
        </SidebarGroupLabel>
      )}
      {items.length > 0 && (
        <SidebarMenu className="gap-0.5">
          {items.map((item) => {
            const isActive = activeTo === item.to;
            const isPinned = pins.includes(item.to);
            return (
              <SidebarMenuItem key={item.to}>
                <SidebarMenuButton
                  asChild
                  isActive={isActive}
                  tooltip={item.title}
                  className="data-[active=true]:bg-background data-[active=true]:shadow-card compact:h-7 h-8 font-[450] data-[active=true]:font-medium"
                >
                  <Link to={item.to} {...prefetchOn(item.to)}>
                    <item.icon className={isActive ? "text-brand" : "text-muted-foreground"} />
                    <span>{item.title}</span>
                  </Link>
                </SidebarMenuButton>
                {(isPinned || pinnable(item)) && (
                  <SidebarMenuAction
                    showOnHover
                    // Just "Pin": the screen's name in it would match page buttons and fields
                    // ("Print", "Location") wherever the sidebar is shown. The item says which.
                    aria-label={isPinned ? "Unpin" : "Pin"}
                    title={isPinned ? `Unpin ${item.title}` : `Pin ${item.title} to the top`}
                    onClick={() => onTogglePin(item.to)}
                    className="text-muted-foreground compact:top-1"
                  >
                    {isPinned ? <PinOffIcon /> : <PinIcon />}
                  </SidebarMenuAction>
                )}
              </SidebarMenuItem>
            );
          })}
        </SidebarMenu>
      )}
    </SidebarGroup>
  );
}
