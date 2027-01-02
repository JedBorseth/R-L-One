import type { ClassValue } from "clsx";
import { PanelLeftIcon } from "lucide-react";
import { Slot } from "radix-ui";
import {
  type ComponentProps,
  type CSSProperties,
  createContext,
  type ElementType,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { slotted } from "@/components/ui/slotted";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "@/lib/utils";

const WEEK_SECONDS = 60 * 60 * 24 * 7;

// Not wider: staff screens are laid out to fit a 1440px screen beside it. A menu name too long
// for its row wraps instead (`wrap` on the menu buttons).
const WIDTHS = { "--sidebar-width": "15rem", "--sidebar-width-icon": "3rem" } as CSSProperties;
const MOBILE_WIDTH = { "--sidebar-width": "18rem" } as CSSProperties;

const SidebarContext = createContext<{
  readonly state: "expanded" | "collapsed";
  readonly openMobile: boolean;
  readonly setOpenMobile: (open: boolean) => void;
  readonly isMobile: boolean;
  readonly toggleSidebar: () => void;
} | null>(null);

export function useSidebar() {
  const context = useContext(SidebarContext);
  if (!context) throw new Error("useSidebar must be used within a SidebarProvider.");
  return context;
}

export function SidebarProvider({ children }: { readonly children: ReactNode }) {
  const isMobile = useIsMobile();
  const [openMobile, setOpenMobile] = useState(false);
  const [open, setOpen] = useState(true);
  const toggleSidebar = useCallback(() => {
    if (isMobile) return setOpenMobile((open) => !open);
    setOpen(!open);
    // biome-ignore lint/suspicious/noDocumentCookie: a plain cookie the server can read on the next request.
    document.cookie = `sidebar_state=${!open}; path=/; max-age=${WEEK_SECONDS}`;
  }, [isMobile, open]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "b" && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        toggleSidebar();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [toggleSidebar]);

  const state = open ? "expanded" : "collapsed";
  const context = useMemo(
    () => ({ state, isMobile, openMobile, setOpenMobile, toggleSidebar }) as const,
    [state, isMobile, openMobile, toggleSidebar],
  );
  return (
    <SidebarContext value={context}>
      <TooltipProvider>
        <div
          data-slot="sidebar-wrapper"
          style={WIDTHS}
          className="group/sidebar-wrapper flex min-h-svh w-full has-data-[variant=inset]:bg-sidebar"
        >
          {children}
        </div>
      </TooltipProvider>
    </SidebarContext>
  );
}

/** The menu at the left: folded to its icons (`collapsible`) on a desk, a sheet on a phone. */
export function Sidebar({
  variant,
  collapsible,
  children,
}: {
  readonly variant: "inset";
  readonly collapsible: "icon";
  readonly children: ReactNode;
}) {
  const { isMobile, state, openMobile, setOpenMobile } = useSidebar();
  if (isMobile) {
    return (
      <Sheet open={openMobile} onOpenChange={setOpenMobile}>
        <SheetContent
          data-sidebar="sidebar"
          data-slot="sidebar"
          data-mobile="true"
          className="w-(--sidebar-width) bg-sidebar p-0 text-sidebar-foreground [&>button]:hidden"
          style={MOBILE_WIDTH}
          side="left"
        >
          <SheetHeader className="sr-only">
            <SheetTitle>Sidebar</SheetTitle>
            <SheetDescription>Displays the mobile sidebar.</SheetDescription>
          </SheetHeader>
          <div className="flex h-full w-full flex-col">{children}</div>
        </SheetContent>
      </Sheet>
    );
  }
  return (
    <div
      className="group peer hidden text-sidebar-foreground md:block"
      data-state={state}
      data-collapsible={state === "collapsed" ? collapsible : ""}
      data-variant={variant}
      data-side="left"
      data-slot="sidebar"
    >
      {/* The room the page leaves for it, which itself stays put as the page scrolls. */}
      <div
        data-slot="sidebar-gap"
        className="relative w-(--sidebar-width) bg-transparent transition-[width] duration-200 ease-linear group-data-[collapsible=offcanvas]:w-0 group-data-[side=right]:rotate-180 group-data-[collapsible=icon]:w-[calc(var(--sidebar-width-icon)+(--spacing(4)))]"
      />
      <div
        data-slot="sidebar-container"
        className="fixed inset-y-0 z-10 hidden h-svh w-(--sidebar-width) transition-[left,right,width] duration-200 ease-linear md:flex left-0 group-data-[collapsible=offcanvas]:left-[calc(var(--sidebar-width)*-1)] p-2 group-data-[collapsible=icon]:w-[calc(var(--sidebar-width-icon)+(--spacing(4))+2px)]"
      >
        <div
          data-sidebar="sidebar"
          data-slot="sidebar-inner"
          className="flex h-full w-full flex-col bg-sidebar group-data-[variant=floating]:rounded-lg group-data-[variant=floating]:border group-data-[variant=floating]:border-sidebar-border group-data-[variant=floating]:shadow-sm"
        >
          {children}
        </div>
      </div>
    </div>
  );
}

export function SidebarTrigger({ className, ...props }: ComponentProps<typeof Button>) {
  const { toggleSidebar } = useSidebar();
  return (
    <Button
      data-sidebar="trigger"
      data-slot="sidebar-trigger"
      variant="ghost"
      size="icon"
      className={cn("size-7", className)}
      onClick={toggleSidebar}
      {...props}
    >
      <PanelLeftIcon />
      <span className="sr-only">Toggle Sidebar</span>
    </Button>
  );
}

export const SidebarInset = slotted("main", "sidebar-inset", [
  "relative flex w-full flex-1 flex-col bg-background",
  "md:peer-data-[variant=inset]:m-2 md:peer-data-[variant=inset]:ml-0 md:peer-data-[variant=inset]:rounded-xl md:peer-data-[variant=inset]:shadow-panel md:peer-data-[variant=inset]:peer-data-[state=collapsed]:ml-2",
]);

/** A part of the sidebar: one element, named by its `data-sidebar` too. */
const part = <Tag extends ElementType>(tag: Tag, name: string, classes: ClassValue) =>
  slotted(tag, `sidebar-${name}`, classes, { "data-sidebar": name });

const Rail = part("button", "rail", [
  "absolute inset-y-0 z-20 hidden w-4 -translate-x-1/2 transition-all ease-linear group-data-[side=left]:-right-4 group-data-[side=right]:left-0 after:absolute after:inset-y-0 after:left-1/2 after:w-[2px] hover:after:bg-sidebar-border sm:flex",
  "in-data-[side=left]:cursor-w-resize in-data-[side=right]:cursor-e-resize",
  "[[data-side=left][data-state=collapsed]_&]:cursor-e-resize [[data-side=right][data-state=collapsed]_&]:cursor-w-resize",
  "group-data-[collapsible=offcanvas]:translate-x-0 group-data-[collapsible=offcanvas]:after:left-full hover:group-data-[collapsible=offcanvas]:bg-sidebar",
  "[[data-side=left][data-collapsible=offcanvas]_&]:-right-2",
  "[[data-side=right][data-collapsible=offcanvas]_&]:-left-2",
]);

/** The edge of the sidebar, which folds and opens it. */
export function SidebarRail() {
  const { toggleSidebar } = useSidebar();
  return (
    <Rail
      aria-label="Toggle Sidebar"
      tabIndex={-1}
      onClick={toggleSidebar}
      title="Toggle Sidebar"
    />
  );
}

export const SidebarHeader = part("div", "header", "flex flex-col gap-2 p-2");

export const SidebarFooter = part("div", "footer", "flex flex-col gap-2 p-2");

export const SidebarContent = part(
  "div",
  "content",
  "flex min-h-0 flex-1 flex-col gap-2 overflow-auto [scrollbar-width:thin] group-data-[collapsible=icon]:overflow-hidden",
);

export const SidebarGroup = part("div", "group", "relative flex w-full min-w-0 flex-col p-2");

export function SidebarGroupLabel({
  className,
  asChild = false,
  ...props
}: ComponentProps<"div"> & { asChild?: boolean }) {
  const Comp = asChild ? Slot.Root : "div";
  return (
    <Comp
      data-slot="sidebar-group-label"
      data-sidebar="group-label"
      className={cn(
        "flex h-8 shrink-0 items-center rounded-md px-2 text-xs font-medium text-sidebar-foreground/70 ring-sidebar-ring outline-hidden transition-[margin,opacity] duration-200 ease-linear focus-visible:ring-2 [&>svg]:size-4 [&>svg]:shrink-0",
        "group-data-[collapsible=icon]:-mt-8 group-data-[collapsible=icon]:opacity-0",
        className,
      )}
      {...props}
    />
  );
}

export const SidebarMenu = part("ul", "menu", "flex w-full min-w-0 flex-col gap-1");

export const SidebarMenuItem = part("li", "menu-item", "group/menu-item relative");

export function SidebarMenuButton({
  asChild = false,
  isActive = false,
  size = "default",
  wrap = false,
  tooltip,
  className,
  ...props
}: ComponentProps<"button"> & {
  asChild?: boolean;
  isActive?: boolean;
  size?: "default" | "lg";
  /**
   * A label too long for the row wraps onto a second line and the row grows, instead of
   * being cut off with dots. One line still fills the usual height: the padding plus an
   * 18px line make it. The icons stay level with the first line.
   */
  wrap?: boolean;
  tooltip?: string;
}) {
  const Comp = asChild ? Slot.Root : "button";
  const { isMobile, state } = useSidebar();
  const button = (
    <Comp
      data-slot="sidebar-menu-button"
      data-sidebar="menu-button"
      data-size={size}
      data-active={isActive}
      className={cn(
        "peer/menu-button flex w-full items-center gap-2 overflow-hidden rounded-md p-2 text-left text-sm ring-sidebar-ring outline-hidden transition-[width,height,padding] group-has-data-[sidebar=menu-action]/menu-item:pr-8 group-data-[collapsible=icon]:size-8! group-data-[collapsible=icon]:p-2! hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-2 active:bg-sidebar-accent active:text-sidebar-accent-foreground disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50 data-[active=true]:bg-sidebar-accent data-[active=true]:font-medium data-[active=true]:text-sidebar-accent-foreground data-[state=open]:hover:bg-sidebar-accent data-[state=open]:hover:text-sidebar-accent-foreground [&>svg]:size-4 [&>svg]:shrink-0",
        "hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
        size === "lg" ? "h-12 text-sm group-data-[collapsible=icon]:p-0!" : "h-8 text-sm",
        wrap
          ? "h-auto items-start leading-[18px] [&>span]:min-w-0 [&>svg]:mt-px group-data-[collapsible=icon]:[&>svg]:mt-0 min-h-8 py-[7px]"
          : "[&>span:last-child]:truncate",
        className,
      )}
      {...props}
    />
  );
  if (!tooltip) return button;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{button}</TooltipTrigger>
      <TooltipContent side="right" align="center" hidden={state !== "collapsed" || isMobile}>
        {tooltip}
      </TooltipContent>
    </Tooltip>
  );
}

export const SidebarMenuAction = part("button", "menu-action", [
  "absolute top-1.5 right-1 flex aspect-square w-5 items-center justify-center rounded-md p-0 text-sidebar-foreground ring-sidebar-ring outline-hidden transition-transform peer-hover/menu-button:text-sidebar-accent-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-2 [&>svg]:size-4 [&>svg]:shrink-0",
  // Increases the hit area of the button on mobile.
  "after:absolute after:-inset-2 md:after:hidden",
  "peer-data-[size=sm]/menu-button:top-1",
  "peer-data-[size=default]/menu-button:top-1.5",
  "peer-data-[size=lg]/menu-button:top-2.5",
  "group-data-[collapsible=icon]:hidden",
]);

export const SidebarMenuSub = part("ul", "menu-sub", [
  "mx-3.5 flex min-w-0 translate-x-px flex-col gap-1 border-l border-sidebar-border px-2.5 py-0.5",
  "group-data-[collapsible=icon]:hidden",
]);

export const SidebarMenuSubItem = part("li", "menu-sub-item", "group/menu-sub-item relative");

export function SidebarMenuSubButton({
  asChild = false,
  isActive = false,
  wrap = false,
  className,
  ...props
}: ComponentProps<"a"> & {
  asChild?: boolean;
  isActive?: boolean;
  /** As on `SidebarMenuButton`. */
  wrap?: boolean;
}) {
  const Comp = asChild ? Slot.Root : "a";
  return (
    <Comp
      data-slot="sidebar-menu-sub-button"
      data-sidebar="menu-sub-button"
      data-size="md"
      data-active={isActive}
      className={cn(
        "flex min-w-0 -translate-x-px items-center gap-2 overflow-hidden rounded-md px-2 text-sidebar-foreground ring-sidebar-ring outline-hidden hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-2 active:bg-sidebar-accent active:text-sidebar-accent-foreground disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50 [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-sidebar-accent-foreground",
        wrap
          ? "min-h-7 items-start py-[5px] leading-[18px] [&>span]:min-w-0 [&>svg]:mt-px"
          : "h-7 [&>span:last-child]:truncate",
        "data-[active=true]:bg-sidebar-accent data-[active=true]:text-sidebar-accent-foreground",
        "text-sm",
        "group-data-[collapsible=icon]:hidden",
        className,
      )}
      {...props}
    />
  );
}
