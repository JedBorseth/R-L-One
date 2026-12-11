import { Link, useRouterState } from "@tanstack/react-router";
import {
  ChevronRightIcon,
  ChevronsUpDownIcon,
  LogOutIcon,
  MonitorIcon,
  MoonIcon,
  SearchIcon,
  SunIcon,
} from "lucide-react";
import { useState } from "react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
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
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
} from "@/components/ui/sidebar";
import { initials } from "@/lib/format";
import { type ThemePreference, useTheme } from "@/lib/theme";
import { cn } from "@/lib/utils";
import { type NavSection, navItemFor, navSections } from "./nav";

/** The RL One mark: a folded box flap in kraft amber. */
export function BrandMark({ className }: { readonly className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden>
      <rect width="32" height="32" rx="8" fill="var(--brand)" />
      <path
        d="M8 12.5 16 8l8 4.5v9L16 26l-8-4.5v-9Z"
        fill="none"
        stroke="var(--brand-foreground)"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
      <path
        d="M8 12.5 16 17l8-4.5M16 17v9"
        fill="none"
        stroke="var(--brand-foreground)"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function AppSidebar({
  email,
  name,
  onSearch,
  onSignOut,
}: {
  readonly email: string;
  readonly name?: string | null;
  readonly onSearch: () => void;
  readonly onSignOut: () => void;
}) {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const active = navItemFor(pathname);
  const { preference, setPreference } = useTheme();
  const displayName = name || email.split("@")[0] || email;

  return (
    <Sidebar variant="inset" collapsible="icon">
      <SidebarHeader className="gap-3 pt-3">
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="lg" asChild className="hover:bg-transparent">
              <Link to="/">
                <BrandMark className="size-8 shrink-0" />
                <div className="grid flex-1 text-left leading-tight">
                  <span className="text-sidebar-accent-foreground text-[15px] font-semibold tracking-[-0.01em]">
                    RL One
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
          {navSections.map((section) => (
            <NavGroup key={section.label} section={section} activeTo={active?.to} />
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
}

function NavGroup({
  section,
  activeTo,
}: {
  readonly section: NavSection;
  readonly activeTo: string | undefined;
}) {
  const holdsActive = section.items.some((item) => item.to === activeTo);
  const [open, setOpen] = useState(!section.collapsible || holdsActive);
  const shown = open || holdsActive;
  return (
    <SidebarGroup className="py-1.5">
      {section.label !== "Overview" &&
        (section.collapsible ? (
          <SidebarGroupLabel asChild className={groupLabelClass}>
            <button type="button" aria-expanded={shown} onClick={() => setOpen((o) => !o)}>
              {section.label}
              <ChevronRightIcon
                className={cn("ml-auto size-3.5 transition-transform", shown && "rotate-90")}
              />
            </button>
          </SidebarGroupLabel>
        ) : (
          <SidebarGroupLabel className={groupLabelClass}>{section.label}</SidebarGroupLabel>
        ))}
      {shown && (
        <SidebarMenu className="gap-0.5">
          {section.items.map((item) => {
            const isActive = activeTo === item.to;
            return (
              <SidebarMenuItem key={item.to}>
                <SidebarMenuButton
                  asChild
                  isActive={isActive}
                  tooltip={item.title}
                  className="data-[active=true]:bg-background data-[active=true]:shadow-card h-8 font-[450] data-[active=true]:font-medium"
                >
                  <Link to={item.to}>
                    <item.icon className={isActive ? "text-brand" : "text-muted-foreground"} />
                    <span>{item.title}</span>
                  </Link>
                </SidebarMenuButton>
              </SidebarMenuItem>
            );
          })}
        </SidebarMenu>
      )}
    </SidebarGroup>
  );
}

const groupLabelClass =
  "text-muted-foreground/80 h-7 text-[11px] font-medium tracking-wide uppercase";
