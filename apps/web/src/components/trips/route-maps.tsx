import { useAtomValue } from "@effect/atom-react";
import { type RouteStop, routeLinks } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { MapIcon } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { transportSettingsAtom } from "@/rpc/transport";

/**
 * Send a trip on the delivery board to Google Maps (Trello card 82; docs/transport.md, "Google
 * Maps"): directions from the plant through every stop in the board's order and back, leg by leg
 * when there are more stops than one link takes. A stop with no address is listed as skipped.
 * `back`: a courier trip ends at its last drop.
 */
export function RouteMapsMenu({
  stops,
  name,
  back = true,
  className,
}: {
  readonly stops: ReadonlyArray<RouteStop>;
  /** How staff say the trip: "Trip 1". */
  readonly name: string;
  readonly back?: boolean;
  readonly className?: string;
}) {
  const settings = AsyncResult.getOrElse(useAtomValue(transportSettingsAtom), () => null);
  if (stops.length === 0) return null;
  const plant = settings?.plantLocation ?? null;
  const { urls, skipped } = routeLinks(plant, stops, back);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`Send ${name} to Google Maps`}
          title="Send to Google Maps"
          className={cn(
            "text-muted-foreground hover:text-foreground hover:bg-muted focus-visible:ring-ring/50 inline-flex size-5 shrink-0 items-center justify-center rounded outline-none focus-visible:ring-[3px]",
            className,
          )}
        >
          <MapIcon className="size-3.5" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuLabel className="text-muted-foreground text-xs">
          {name} in Google Maps
        </DropdownMenuLabel>
        {urls.length === 0 && <DropdownMenuItem disabled>No stop has an address</DropdownMenuItem>}
        {urls.map((url, i) => (
          <DropdownMenuItem key={url} asChild>
            <a href={url} target="_blank" rel="noreferrer">
              <MapIcon />
              {urls.length === 1 ? "Open in Google Maps" : `Google Maps, leg ${i + 1}`}
            </a>
          </DropdownMenuItem>
        ))}
        {plant === null && urls.length > 0 && (
          <p className="text-muted-foreground px-2 py-1 text-xs">
            Starts at the first stop: put the plant on the map in Setup &gt; Transport.
          </p>
        )}
        {skipped.length > 0 && (
          <>
            <DropdownMenuSeparator />
            <p className="text-muted-foreground px-2 py-1 text-xs" data-maps-skipped>
              Skipped (no address): {skipped.join(", ")}
            </p>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
