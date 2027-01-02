import { CircleAlertIcon } from "lucide-react";
import { EmptyMessage, Panel } from "@/components/app/page";
import { describeCause } from "@/lib/errors";

export const notLoaded = (what: string) => (cause: Parameters<typeof describeCause>[0]) => (
  <Panel>
    <EmptyMessage
      icon={CircleAlertIcon}
      title={`Couldn't load ${what}`}
      description={describeCause(cause)}
    />
  </Panel>
);
