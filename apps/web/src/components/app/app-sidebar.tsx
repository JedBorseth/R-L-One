import { ROLE_DEFINITIONS, ROLES, type Role } from "@rl-one/domain";
import { Link, rootRouteId, useLoaderData, useRouterState } from "@tanstack/react-router";
import {
  BellIcon,
  ChevronRightIcon,
  ChevronsDownUpIcon,
  ChevronsUpDownIcon,
  CircleHelpIcon,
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
import { showHelp } from "@/components/help/help-store";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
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
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  SidebarRail,
  useSidebar,
} from "@/components/ui/sidebar";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { setPreviewRole } from "@/lib/access";
import { useCompactView } from "@/lib/compact-view";
import { initials } from "@/lib/format";
import { prefetchOn } from "@/lib/prefetch-routes";
import { type ThemePreference, useTheme } from "@/lib/theme";
import { cn } from "@/lib/utils";
import type { SessionUser } from "@/server/session";
import { BrandMark } from "./brand";
import {
  type NavGroup,
  type NavItem,
  type NavSection,
  navItemFor,
  navRows,
  visibleNavSections,
} from "./nav";
import {
  anyFoldOpen,
  isFoldOpen,
  type NavFolds,
  navFolds,
  readNavFolds,
  rememberNavFolds,
  sectionFolds,
  setAllFolds,
  subGroupFoldKey,
} from "./nav-folds";
import {
  type NavPins,
  pinnable,
  readNavPins,
  rememberNavPins,
  sidebarActiveTo,
  togglePin,
  withoutTabs,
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
    // Read now, not when the page opened: another tab may have pinned something since.
    const next = togglePin(readNavPins(), to);
    setPins(next);
    rememberNavPins(next);
  };
  const sections = withoutTabs(withPins(visibleNavSections(user), pins));
  // Held here rather than in each group, so one button can fold or open them all.
  const [folds, setFolds] = useState(readNavFolds);
  const changeFolds = (next: NavFolds) => {
    setFolds(next);
    rememberNavFolds(next);
  };
  const onFold = (key: string, open: boolean) => changeFolds({ ...readNavFolds(), [key]: open });
  const allFolds = navFolds(sections);
  const anyOpen = anyFoldOpen(folds, allFolds);
  const foldAllLabel = anyOpen ? "Collapse all sections" : "Expand all sections";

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
          <SidebarMenuItem className="flex items-center gap-1">
            <SidebarMenuButton
              onClick={onSearch}
              tooltip="Search"
              className="bg-background text-muted-foreground shadow-card hover:bg-background hover:text-foreground h-8 min-w-0 flex-1"
            >
              <SearchIcon />
              <span>Search…</span>
              <Kbd className="ml-auto group-data-[collapsible=icon]:hidden">⌘K</Kbd>
            </SidebarMenuButton>
            {/* Not on the icon strip, where the sections don't fold. */}
            {allFolds.length > 0 && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={foldAllLabel}
                    onClick={() => changeFolds(setAllFolds(folds, allFolds, !anyOpen))}
                    className="text-muted-foreground hover:text-foreground size-8 shrink-0 group-data-[collapsible=icon]:hidden"
                  >
                    {anyOpen ? <ChevronsDownUpIcon /> : <ChevronsUpDownIcon />}
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="bottom">{foldAllLabel}</TooltipContent>
              </Tooltip>
            )}
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>

      <SidebarContent className="gap-0">
        <nav aria-label="Main">
          {sections.map((section) => (
            <NavSectionGroup
              key={section.label}
              section={section}
              activeTo={sidebarActiveTo(active, pins)}
              pins={pins}
              onTogglePin={onTogglePin}
              folds={folds}
              onFold={onFold}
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
                    showHelp({ at: "screen" });
                  }}
                >
                  <CircleHelpIcon /> Help with this screen
                </DropdownMenuItem>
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

function NavSectionGroup({
  section,
  activeTo,
  pins,
  onTogglePin,
  folds,
  onFold,
}: {
  readonly section: NavSection;
  readonly activeTo: string | undefined;
  readonly pins: NavPins;
  readonly onTogglePin: (to: string) => void;
  readonly folds: NavFolds;
  readonly onFold: (key: string, open: boolean) => void;
}) {
  const foldable = sectionFolds(section);
  const open =
    !foldable || isFoldOpen(folds, { key: section.label, startsOpen: !section.startsFolded });
  // Folded, a group still shows the screen you are on.
  const items = open ? section.items : section.items.filter((item) => item.to === activeTo);
  const toggle = () => onFold(section.label, !open);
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
          {navRows(items).map((row) =>
            row._tag === "Item" ? (
              <NavScreen
                key={row.item.to}
                item={row.item}
                activeTo={activeTo}
                pins={pins}
                onTogglePin={onTogglePin}
              />
            ) : (
              <NavSubGroup
                key={row.group.label}
                section={section.label}
                group={row.group}
                items={row.items}
                activeTo={activeTo}
                pins={pins}
                onTogglePin={onTogglePin}
                folds={folds}
                onFold={onFold}
              />
            ),
          )}
        </SidebarMenu>
      )}
    </SidebarGroup>
  );
}

/** A screen listed on its own in a section. */
function NavScreen({
  item,
  activeTo,
  pins,
  onTogglePin,
}: {
  readonly item: NavItem;
  readonly activeTo: string | undefined;
  readonly pins: NavPins;
  readonly onTogglePin: (to: string) => void;
}) {
  const isActive = activeTo === item.to;
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        asChild
        isActive={isActive}
        tooltip={item.title}
        wrap
        // The name runs to the edge: the pin button, shown on hover, covers its end (see
        // PinButton). On a phone, where the pin is always shown, the name stops short of it.
        className="data-[active=true]:bg-background data-[active=true]:shadow-card compact:min-h-7 compact:py-[5px] gap-1.5 font-[450] group-has-data-[sidebar=menu-action]/menu-item:pr-7 md:group-has-data-[sidebar=menu-action]/menu-item:pr-2 data-[active=true]:font-medium"
      >
        <Link to={item.to} {...prefetchOn(item.to)}>
          <item.icon className={isActive ? "text-brand" : "text-muted-foreground"} />
          <span>{item.title}</span>
        </Link>
      </SidebarMenuButton>
      <PinButton
        item={item}
        pins={pins}
        onTogglePin={onTogglePin}
        className="group-focus-within/menu-item:opacity-100 group-hover/menu-item:opacity-100 compact:top-1"
      />
    </SidebarMenuItem>
  );
}

/**
 * A sub-group of a section's screens. It starts folded and is remembered like the sections;
 * folded, it still shows the screen you are on. On the icon rail, where nothing can unfold,
 * its icon opens a menu of its screens.
 */
function NavSubGroup({
  section,
  group,
  items,
  activeTo,
  pins,
  onTogglePin,
  folds,
  onFold,
}: {
  readonly section: string;
  readonly group: NavGroup;
  readonly items: ReadonlyArray<NavItem>;
  readonly activeTo: string | undefined;
  readonly pins: NavPins;
  readonly onTogglePin: (to: string) => void;
  readonly folds: NavFolds;
  readonly onFold: (key: string, open: boolean) => void;
}) {
  const { state, isMobile } = useSidebar();
  const foldKey = subGroupFoldKey(section, group.label);
  const open = isFoldOpen(folds, { key: foldKey, startsOpen: false });
  const holdsActive = items.some((item) => item.to === activeTo);
  const toggle = () => onFold(foldKey, !open);

  if (state === "collapsed" && !isMobile) {
    return (
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton
              isActive={holdsActive}
              tooltip={group.label}
              className="data-[active=true]:bg-background data-[active=true]:shadow-card compact:h-7 h-8"
            >
              <group.icon className={holdsActive ? "text-brand" : "text-muted-foreground"} />
              <span>{group.label}</span>
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="right" align="start" className="min-w-52">
            <DropdownMenuLabel className="text-muted-foreground text-xs font-normal">
              {group.label}
            </DropdownMenuLabel>
            {items.map((item) => (
              <DropdownMenuItem key={item.to} asChild>
                <Link to={item.to} {...prefetchOn(item.to)}>
                  <item.icon /> {item.title}
                </Link>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    );
  }

  const shown = open ? items : items.filter((item) => item.to === activeTo);
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        aria-expanded={open}
        onClick={toggle}
        wrap
        className="text-muted-foreground hover:text-foreground compact:min-h-7 compact:py-[5px] gap-1.5 font-[450] group-has-data-[sidebar=menu-action]/menu-item:pr-2"
      >
        <group.icon />
        <span>{group.label}</span>
        <ChevronRightIcon
          className={cn("mt-0.5! ml-auto size-3.5! transition-transform", open && "rotate-90")}
        />
      </SidebarMenuButton>
      {shown.length > 0 && (
        <SidebarMenuSub className="mr-0 gap-0.5 pr-0">
          {shown.map((item) => {
            const isActive = activeTo === item.to;
            return (
              <SidebarMenuSubItem key={item.to}>
                <SidebarMenuSubButton
                  asChild
                  isActive={isActive}
                  wrap
                  // `peer/menu-button` lets the pin button match the row's colour.
                  className="peer/menu-button data-[active=true]:bg-background data-[active=true]:shadow-card group-has-data-[sidebar=menu-action]/menu-sub-item:pr-7 md:group-has-data-[sidebar=menu-action]/menu-sub-item:pr-2 font-[450] data-[active=true]:font-medium"
                >
                  <Link to={item.to} {...prefetchOn(item.to)}>
                    <span>{item.title}</span>
                  </Link>
                </SidebarMenuSubButton>
                <PinButton
                  item={item}
                  pins={pins}
                  onTogglePin={onTogglePin}
                  className="group-focus-within/menu-sub-item:opacity-100 group-hover/menu-sub-item:opacity-100 top-1"
                />
              </SidebarMenuSubItem>
            );
          })}
        </SidebarMenuSub>
      )}
    </SidebarMenuItem>
  );
}

/**
 * Pins a screen next to the dashboard, or unpins it; shown on hover (`className` says of what).
 * On a computer it sits over the end of the screen's name, in the row's colour with a short
 * fade, so names don't give up room to a button that is usually hidden.
 */
function PinButton({
  item,
  pins,
  onTogglePin,
  className,
}: {
  readonly item: NavItem;
  readonly pins: NavPins;
  readonly onTogglePin: (to: string) => void;
  readonly className: string;
}) {
  const isPinned = pins.includes(item.to);
  if (!isPinned && !pinnable(item)) return null;
  return (
    <SidebarMenuAction
      // Just "Pin": the screen's name in it would match page buttons and fields
      // ("Print", "Location") wherever the sidebar is shown. The item says which.
      aria-label={isPinned ? "Unpin" : "Pin"}
      title={isPinned ? `Unpin ${item.title}` : `Pin ${item.title} to the top`}
      onClick={() => onTogglePin(item.to)}
      className={cn(
        "text-muted-foreground data-[state=open]:opacity-100 md:opacity-0",
        "md:bg-sidebar-accent md:shadow-[-6px_0_6px_var(--sidebar-accent)] md:peer-data-[active=true]/menu-button:bg-background md:peer-data-[active=true]/menu-button:shadow-[-6px_0_6px_var(--background)]",
        className,
      )}
    >
      {isPinned ? <PinOffIcon /> : <PinIcon />}
    </SidebarMenuAction>
  );
}
