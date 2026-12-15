import { useAtomSet } from "@effect/atom-react";
import type { BaseInputs, QuoteEngine, QuotingContext } from "@rl-one/domain/quoting";
import * as Exit from "effect/Exit";
import { RotateCcwIcon, SaveIcon, Undo2Icon } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Panel, StatusBadge } from "@/components/app/page";
import { RATES_EDITORS } from "@/components/quotes/types";
import { Button } from "@/components/ui/button";
import { describeExit } from "@/lib/errors";
import { useHoldLiveUpdates } from "@/lib/live-updates";
import { quotingSetupKey, setQuotingRatesMutation } from "@/rpc/quoting-setup";

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * One rate table on the Quoting rates screen: the quote type's own editor
 * (`RATES_EDITORS[ratesKey]`) over the table in use (saved values merged over the engine's
 * defaults), saved whole with `setQuotingRates`. `readOnly` shows it without the buttons,
 * every field disabled.
 */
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
  const current = useMemo(() => engine.rates(ctx), [engine, ctx]);
  const defaults = useMemo(() => engine.defaultRates(), [engine]);
  const currentJson = useMemo(() => JSON.stringify(current), [current]);
  const defaultsJson = useMemo(() => JSON.stringify(defaults), [defaults]);
  const [draft, setDraft] = useState<unknown>(current);
  const [saving, setSaving] = useState(false);
  const save = useAtomSet(setQuotingRatesMutation, { mode: "promiseExit" });
  const Editor = RATES_EDITORS[ratesKey];
  const draftJson = useMemo(() => JSON.stringify(draft), [draft]);
  const dirty = draftJson !== currentJson;
  useHoldLiveUpdates(dirty);
  const atDefaults = draftJson === defaultsJson;
  // An empty table is what "Reset to defaults" saves: nothing of its own, all placeholders.
  const stored = ctx.savedRates(ratesKey);
  const saved = stored !== undefined && !same(stored, {});

  const onSave = async () => {
    setSaving(true);
    // At the defaults, save an empty table rather than a copy of the placeholders, so the
    // table keeps following the defaults and still reads as "Placeholder defaults".
    const exit = await save({
      payload: { ratesKey, value: atDefaults ? {} : draft },
      reactivityKeys: [quotingSetupKey],
    });
    setSaving(false);
    if (Exit.isSuccess(exit)) toast.success(`${title(types)} rates saved`);
    else toast.error(describeExit(exit) ?? "Couldn't save the rates");
  };

  return (
    <Panel
      title={
        <span className="flex flex-wrap items-center gap-2">
          {title(types)}
          {dirty ? (
            <StatusBadge tone="warning">Unsaved changes</StatusBadge>
          ) : saved ? null : (
            <StatusBadge tone="neutral">Placeholder defaults</StatusBadge>
          )}
        </span>
      }
      description={
        saved
          ? "Values not saved here use the defaults."
          : "These are made-up starting rates: enter your own and save."
      }
      action={
        !readOnly && (
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button
              variant="ghost"
              size="sm"
              aria-label="Reset to defaults"
              title="Reset to defaults"
              disabled={atDefaults || saving}
              onClick={() => setDraft(defaults)}
            >
              <RotateCcwIcon />
              <span className="hidden sm:inline">Reset to defaults</span>
            </Button>
            <Button
              variant="ghost"
              size="sm"
              aria-label="Discard"
              title="Discard changes"
              disabled={!dirty || saving}
              onClick={() => setDraft(current)}
            >
              <Undo2Icon />
              <span className="hidden sm:inline">Discard</span>
            </Button>
            <Button size="sm" disabled={!dirty || saving} onClick={onSave}>
              <SaveIcon />
              {saving ? "Saving…" : "Save"}
            </Button>
          </div>
        )
      }
    >
      {Editor ? (
        // Positioned and clipped: an editor's visually hidden labels (absolute) inside a
        // scrolling table would otherwise widen the page on a phone.
        <fieldset disabled={readOnly} className="relative min-w-0 overflow-x-clip">
          <Editor value={draft} onChange={setDraft} ctx={ctx} />
        </fieldset>
      ) : (
        <p className="text-muted-foreground text-sm">These rates can't be changed here.</p>
      )}
    </Panel>
  );
}

/** "Slotted box · Pad · Tray": the quote types that share a rate table. */
const title = (types: ReadonlyArray<QuoteEngine<BaseInputs>>) =>
  types.map((t) => t.title).join(" · ");
