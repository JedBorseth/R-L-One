import { Link } from "@tanstack/react-router";
import {
  ArrowLeftIcon,
  ArrowRightLeftIcon,
  LogOutIcon,
  MaximizeIcon,
  MenuIcon,
  MinimizeIcon,
  MoonIcon,
  SunIcon,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useTheme } from "@/lib/theme";
import { useSignOut } from "@/lib/use-sign-out";
import { cn } from "@/lib/utils";
import { bigButton } from "./touch";

const item = "min-h-14 gap-4 rounded-lg px-4 text-lg [&_svg:not([class*='size-'])]:size-6";

/** What is needed once a shift or less, kept off the screen the operator works from. */
export function FloorMenu({ onChangeMachine }: { readonly onChangeMachine: () => void }) {
  const { resolved, setPreference } = useTheme();
  const signOut = useSignOut("/floor");
  const fullScreen = useFullScreen();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" className={cn(bigButton, "bg-card h-14 px-5")}>
          <MenuIcon />
          Menu
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={8} className="w-72 rounded-xl p-2">
        <DropdownMenuItem className={item} onSelect={onChangeMachine}>
          <ArrowRightLeftIcon />
          Change machine
        </DropdownMenuItem>
        {fullScreen && (
          <DropdownMenuItem className={item} onSelect={fullScreen.toggle}>
            {fullScreen.on ? <MinimizeIcon /> : <MaximizeIcon />}
            {fullScreen.on ? "Leave full screen" : "Full screen"}
          </DropdownMenuItem>
        )}
        <DropdownMenuItem
          className={item}
          onSelect={() => setPreference(resolved === "dark" ? "light" : "dark")}
        >
          {resolved === "dark" ? <SunIcon /> : <MoonIcon />}
          {resolved === "dark" ? "Light screen" : "Dark screen"}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem className={item} asChild>
          <Link to="/production">
            <ArrowLeftIcon />
            Office screens
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem className={item} onSelect={signOut}>
          <LogOutIcon />
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Hides the browser's bars. Null where the device has no full screen (iPhones). */
function useFullScreen() {
  const [on, setOn] = useState(() => document.fullscreenElement !== null);
  useEffect(() => {
    const update = () => setOn(document.fullscreenElement !== null);
    document.addEventListener("fullscreenchange", update);
    return () => document.removeEventListener("fullscreenchange", update);
  }, []);
  if (!document.fullscreenEnabled) return null;
  return {
    on,
    toggle: () => {
      // Refused only when the browser does not count the press as one; pressing again works.
      const done = on ? document.exitFullscreen() : document.documentElement.requestFullscreen();
      done.catch(() => {});
    },
  };
}
