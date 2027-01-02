import { useAtomValue } from "@effect/atom-react";
import type { IsoDate, QuotingRatesImpactInput, ScheduledQuotingRates } from "@rl-one/domain";
import type { BaseInputs, QuoteEngine, QuotingContext } from "@rl-one/domain/quoting";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  CalendarClockIcon,
  type LucideIcon,
  RotateCcwIcon,
  SaveIcon,
  ScaleIcon,
  Undo2Icon,
} from "lucide-react";
import { type ComponentProps, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Panel, StatusBadge } from "@/components/app/page";
import { LeaveGuard } from "@/components/quotes/editor/leave-guard";
import { refusedBox } from "@/components/quotes/fields";
import { RATES_EDITORS } from "@/components/quotes/types";
import { StartingRates } from "@/components/quotes/types/starting-rate";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { useReportEditing } from "@/lib/editing";
import { formatDate } from "@/lib/format";
import { useHoldLiveUpdates } from "@/lib/live-updates";
import { openedLater } from "@/lib/preloadable";
import { toastRefusal } from "@/lib/toast-refusal";
import { useSave } from "@/lib/use-save";
import {
  quotingSetupKey,
  scheduledQuotingRatesAtom,
  setQuotingRatesMutation,
} from "@/rpc/quoting-setup";
import { WaitingRates } from "./rates-schedule";

const RatesImpactDialog = openedLater(() =>
  import("./rates-dialogs").then((m) => m.RatesImpactDialog),
);
const RatesDateDialog = openedLater(() => import("./rates-dialogs").then((m) => m.RatesDateDialog));

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** One rate table: the quote type's own editor, saved whole, for today or for a date to come. */
export function RatesCard({
  ratesKey,
  types,
  ctx,
  readOnly = false,
}: {
  readonly ratesKey: string;
  readonly types: ReadonlyArray<QuoteEngine<BaseInputs>>;
  readonly ctx: QuotingContext;
  readonly readOnly?: boolean;
}) {
  const engine = types[0]!;
  const title = types.map((t) => t.title).join(" · ");
  const current = useMemo(() => engine.rates(ctx), [engine, ctx]);
  const defaults = useMemo(() => engine.defaultRates(), [engine]);
  const currentJson = useMemo(() => JSON.stringify(current), [current]);
  const defaultsJson = useMemo(() => JSON.stringify(defaults), [defaults]);
  const [draft, setDraft] = useState<unknown>(current);
  const stored = ctx.savedRates(ratesKey);
  // An untouched draft follows a newer table; a touched one names the one it was typed over, so the
  // server can refuse to write it over a colleague's.
  const [base, setBase] = useState({ json: currentJson, stored });
  /** The waiting changes on show; null for today's table. */
  const [waiting, setWaiting] = useState<ScheduledQuotingRates | null>(null);
  const [dialog, setDialog] = useState<"date" | "impact" | null>(null);
  const seesPrices = useAccess().can("prices.view");
  const scheduled = useAtomValue(scheduledQuotingRatesAtom);
  const allWaiting = AsyncResult.isSuccess(scheduled) ? scheduled.value : [];
  const { run: save, busy: saving } = useSave(
    setQuotingRatesMutation,
    [quotingSetupKey],
    toastRefusal("Couldn't save the rates"),
  );
  const Editor = RATES_EDITORS[ratesKey];
  const draftJson = useMemo(() => JSON.stringify(draft), [draft]);
  const dirty = draftJson !== base.json;
  const follow = () => {
    setBase({ json: currentJson, stored });
    setDraft(current);
    setWaiting(null);
  };
  const openWaiting = (w: ScheduledQuotingRates) => {
    const then = { ...(current as Record<string, unknown>), ...w.changes };
    setBase({ json: JSON.stringify(then), stored });
    setDraft(then);
    setWaiting(w);
  };
  const [read, setRead] = useState(currentJson);
  if (read !== currentJson) {
    setRead(currentJson);
    if (!dirty && !saving) follow();
  }
  const card = useRef<HTMLDivElement>(null);
  useHoldLiveUpdates(dirty);
  useReportEditing(dirty);
  const atDefaults = draftJson === defaultsJson;
  // An empty table is what "Reset to defaults" saves: nothing of its own, all placeholders.
  const saved = stored !== undefined && !same(stored, {});

  /** Saves for today, or the day given: the waiting changes on show move with it. */
  const onSave = async (effectiveDate: string | undefined = waiting?.effectiveDate) => {
    if (refusedBox(card.current)) return;
    // An empty table keeps following the defaults and reads as "Starting figures".
    const done = await save({
      ratesKey,
      // For a date to come, the server keeps what differs from today's table.
      value: atDefaults && effectiveDate === undefined ? {} : draft,
      seen: base.stored ?? null,
      ...(effectiveDate === undefined ? {} : { effectiveDate: effectiveDate as IsoDate }),
      ...(waiting === null ? {} : { scheduledId: waiting.id }),
    });
    if (!done) return;
    if (effectiveDate === undefined) {
      setBase({ json: draftJson, stored: atDefaults ? {} : draft });
      toast.success(`${title} rates saved`);
    } else {
      setDialog(null);
      follow();
      toast.success(`${title} rates wait for ${formatDate(effectiveDate)}`);
    }
  };

  return (
    <Panel
      title={
        <span className="flex flex-wrap items-center gap-2">
          {title}
          {dirty ? (
            <StatusBadge tone="warning">Unsaved changes</StatusBadge>
          ) : waiting !== null ? (
            <StatusBadge tone="info">Starts {formatDate(waiting.effectiveDate)}</StatusBadge>
          ) : saved ? null : (
            <StatusBadge tone="neutral">Starting figures</StatusBadge>
          )}
        </span>
      }
      description={
        saved
          ? "What each new quote is worked out with."
          : "None of these are your own yet: enter them and save."
      }
      action={
        <div className="flex flex-wrap items-center justify-end gap-2">
          {seesPrices && (saved || dirty || waiting !== null) && (
            <QuietButton
              name="What it affects"
              title="Items and open quotes whose margin these rates take under the minimum"
              icon={ScaleIcon}
              onClick={() => setDialog("impact")}
            />
          )}
          {!readOnly && (
            <>
              <QuietButton
                name="Reset to defaults"
                title="Reset to defaults"
                icon={RotateCcwIcon}
                disabled={atDefaults || saving}
                onClick={() => setDraft(defaults)}
              />
              <QuietButton
                name="Discard"
                title={waiting === null ? "Discard changes" : "Back to today's rates"}
                icon={Undo2Icon}
                disabled={(!dirty && waiting === null) || saving}
                onClick={follow}
              >
                {waiting === null || dirty ? "Discard" : "Today's rates"}
              </QuietButton>
              <Button
                variant="outline"
                size="sm"
                disabled={(!dirty && waiting === null) || saving}
                onClick={() => {
                  if (!refusedBox(card.current)) setDialog("date");
                }}
              >
                <CalendarClockIcon />
                {waiting === null ? "Save for a date…" : "Change date…"}
              </Button>
              <Button size="sm" disabled={!dirty || saving} onClick={() => void onSave()}>
                <SaveIcon />
                {saving ? "Saving…" : "Save"}
              </Button>
            </>
          )}
        </div>
      }
    >
      {Editor ? (
        // Clipped: an editor's visually hidden labels (absolute) would widen the page on a phone.
        <div ref={card}>
          <LeaveGuard
            withinPage
            shouldBlock={() => dirty && !saving && !readOnly}
            description={`The ${title} rates you changed are not saved. Leaving now throws them away.`}
          />
          <WaitingRates
            waiting={allWaiting.filter((w) => w.ratesKey === ratesKey)}
            opened={waiting?.id ?? null}
            readOnly={readOnly}
            openDisabled={dirty || saving}
            onOpen={openWaiting}
            onRemoved={(id) => waiting?.id === id && follow()}
          />
          <fieldset disabled={readOnly} className="relative min-w-0 overflow-x-clip">
            <StartingRates card={card}>
              <Editor value={draft} onChange={setDraft} ctx={ctx} />
            </StartingRates>
          </fieldset>
        </div>
      ) : (
        <p className="text-muted-foreground text-sm">These rates can't be changed here.</p>
      )}
      {dialog === "date" && (
        <RatesDateDialog
          title={title}
          start={waiting?.effectiveDate ?? null}
          saving={saving}
          onClose={() => setDialog(null)}
          onSave={(day) => void onSave(day)}
        />
      )}
      {dialog === "impact" && (
        <RatesImpactDialog
          title={title}
          input={{
            ratesKey,
            ...(dirty
              ? { value: draft as NonNullable<QuotingRatesImpactInput["value"]> }
              : waiting === null
                ? {}
                : { scheduledId: waiting.id }),
          }}
          description={
            dirty
              ? "Items and open quotes whose margin falls at the rates on screen, at the prices they sell at now."
              : waiting === null
                ? "Items and open quotes whose margin fell when these rates last changed, at the prices they sell at now."
                : `Items and open quotes whose margin falls when these rates start on ${formatDate(waiting.effectiveDate)}, at the prices they sell at now.`
          }
          onClose={() => setDialog(null)}
        />
      )}
    </Panel>
  );
}

function QuietButton({
  name,
  icon: Icon,
  children = name,
  ...button
}: { readonly name: string; readonly icon: LucideIcon } & ComponentProps<typeof Button>) {
  return (
    <Button variant="ghost" size="sm" aria-label={name} {...button}>
      <Icon />
      <span className="hidden sm:inline">{children}</span>
    </Button>
  );
}
