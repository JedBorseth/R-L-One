import { Link } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";

export type TripsView = "day" | "list" | "schedule" | "by-day" | "collections";

const VIEWS: ReadonlyArray<{ view: TripsView; to: string; label: string }> = [
  { view: "day", to: "/trips", label: "Day board" },
  { view: "list", to: "/trips/list", label: "All trips" },
  { view: "schedule", to: "/trips/schedule", label: "Delivery schedule" },
  { view: "by-day", to: "/trips/by-day", label: "By day" },
  { view: "collections", to: "/trips/collections", label: "Collection trips" },
];

/** The transport screens, side by side: the day's trips, every trip, the schedules. */
export function TripsNav({ current }: { readonly current: TripsView }) {
  return (
    <nav aria-label="Transport views" className="flex flex-wrap gap-1 print:hidden">
      {VIEWS.map((v) => (
        <Button
          key={v.view}
          size="sm"
          variant={v.view === current ? "secondary" : "ghost"}
          aria-current={v.view === current ? "page" : undefined}
          asChild
        >
          <Link to={v.to}>{v.label}</Link>
        </Button>
      ))}
    </nav>
  );
}
