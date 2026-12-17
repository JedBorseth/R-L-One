import { useAtomSet } from "@effect/atom-react";
import * as Exit from "effect/Exit";
import { ArrowDownIcon, ArrowUpIcon, SlidersHorizontalIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { PANELS, panelsAllowed } from "@/components/dashboard/layout";
import { DASHBOARDS, type DashboardId, type PanelId } from "@/components/dashboard/views";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { setMyDashboardMutation, staffKey } from "@/rpc/access";

/**
 * "Customize": the signed-in user picks which panels their dashboard shows and in what order,
 * from the panels their permissions allow, or puts back their role's default. Saved in their
 * preferences (`setMyDashboard`), so it follows them to any computer.
 */
export function CustomizeDashboardButton({
  dashboard,
  shown,
  custom,
}: {
  readonly dashboard: DashboardId;
  /** The panels on the dashboard now, in order. */
  readonly shown: ReadonlyArray<PanelId>;
  /** Whether they arranged it themselves (else it is the role's default). */
  readonly custom: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        <SlidersHorizontalIcon />
        Customize
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-lg">
          {open && (
            <CustomizeForm
              dashboard={dashboard}
              shown={shown}
              custom={custom}
              onDone={() => setOpen(false)}
            />
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

function CustomizeForm({
  dashboard,
  shown,
  custom,
  onDone,
}: {
  readonly dashboard: DashboardId;
  readonly shown: ReadonlyArray<PanelId>;
  readonly custom: boolean;
  readonly onDone: () => void;
}) {
  const access = useAccess();
  const save = useAtomSet(setMyDashboardMutation, { mode: "promiseExit" });
  const allowed = panelsAllowed(access, dashboard);
  // What's on the dashboard first, in its order, then everything else it could show.
  const [order, setOrder] = useState<ReadonlyArray<PanelId>>(() => [
    ...shown,
    ...allowed.filter((id) => !shown.includes(id)),
  ]);
  const [on, setOn] = useState<ReadonlySet<PanelId>>(() => new Set(shown));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const name = DASHBOARDS[dashboard].label;

  const move = (index: number, by: -1 | 1) =>
    setOrder((current) => {
      const next = [...current];
      const [id] = next.splice(index, 1);
      if (id === undefined) return current;
      next.splice(index + by, 0, id);
      return next;
    });
  const toggle = (id: PanelId, checked: boolean) =>
    setOn((current) => {
      const next = new Set(current);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });

  const submit = async (panels: ReadonlyArray<PanelId> | null) => {
    setError(null);
    setPending(true);
    const exit = await save({ payload: { dashboard, panels }, reactivityKeys: [staffKey] });
    setPending(false);
    if (Exit.isFailure(exit)) return setError(describeExit(exit));
    toast.success(
      panels === null
        ? `Your ${name} dashboard is back to the default`
        : `Saved your ${name} dashboard`,
    );
    onDone();
  };

  return (
    <div className="grid gap-4">
      <DialogHeader>
        <DialogTitle>Customize your {name} dashboard</DialogTitle>
        <DialogDescription>
          Tick the panels you want and move them up or down. Only you see this.
        </DialogDescription>
      </DialogHeader>
      <ol aria-label="Panels" className="-mx-1 max-h-[60vh] space-y-1 overflow-y-auto px-1">
        {order.map((id, index) => {
          const panel = PANELS[id];
          const inputId = `panel-${id}`;
          return (
            <li
              key={id}
              className="hover:bg-muted/40 flex items-start gap-3 rounded-lg border px-3 py-2"
            >
              <Checkbox
                id={inputId}
                className="mt-0.5"
                checked={on.has(id)}
                onCheckedChange={(checked) => toggle(id, checked === true)}
              />
              <label htmlFor={inputId} className="min-w-0 flex-1 cursor-pointer">
                <span className="block text-sm font-medium">{panel.label}</span>
                <span className="text-muted-foreground block text-xs">{panel.description}</span>
              </label>
              <div className="flex shrink-0 gap-0.5">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-7"
                  aria-label={`Move ${panel.label} up`}
                  disabled={index === 0}
                  onClick={() => move(index, -1)}
                >
                  <ArrowUpIcon />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-7"
                  aria-label={`Move ${panel.label} down`}
                  disabled={index === order.length - 1}
                  onClick={() => move(index, 1)}
                >
                  <ArrowDownIcon />
                </Button>
              </div>
            </li>
          );
        })}
      </ol>
      {error && <p className="text-destructive text-sm">{error}</p>}
      <DialogFooter className="gap-2 sm:justify-between">
        <Button
          type="button"
          variant="ghost"
          disabled={pending || !custom}
          onClick={() => submit(null)}
        >
          Reset to the {name} default
        </Button>
        <div className="flex gap-2">
          <Button type="button" variant="outline" disabled={pending} onClick={onDone}>
            Cancel
          </Button>
          <Button
            type="button"
            disabled={pending}
            onClick={() => submit(order.filter((id) => on.has(id)))}
          >
            Save
          </Button>
        </div>
      </DialogFooter>
    </div>
  );
}
