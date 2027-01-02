import { useAtomValue } from "@effect/atom-react";
import {
  type Benefits,
  type FxRate,
  LIMITS,
  MAX_FX_BUFFER_PCT,
  QuoteTypeId,
  type QuotingSettingsValue,
  STAFF_EMAIL_DOMAIN,
  StaffEmail,
} from "@rl-one/domain";
import {
  BENEFIT_LABELS,
  benefitsTotal,
  bufferedFxRate,
  quoteEngine,
  round,
} from "@rl-one/domain/quoting";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import {
  PlusIcon,
  RefreshCwIcon,
  RotateCcwIcon,
  SaveIcon,
  TriangleAlertIcon,
  XIcon,
} from "lucide-react";
import { type ComponentProps, useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";
import { Panel } from "@/components/app/page";
import { Choice } from "@/components/choice";
import { useQuoteApprovers } from "@/components/quotes/approvers";
import { LeaveGuard } from "@/components/quotes/editor/leave-guard";
import {
  FieldGrid,
  NumberInput,
  QField,
  QuantityListInput,
  QuoteHint,
  QuoteSection,
  refusedBox,
  Segmented,
} from "@/components/quotes/fields";
import { LabelledField } from "@/components/quotes/increases/increase-meta";
import { PrintedTerms, PrintedText, QUOTE_TERMS_ANCHOR } from "@/components/quotes/quote-terms";
import { ApplyPalletChargeButton } from "@/components/quotes/settings/apply-pallet-charge";
import { StaffInput } from "@/components/staff-input";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useAccess } from "@/lib/access";
import { changedFields } from "@/lib/changed-fields";
import { useReportEditing } from "@/lib/editing";
import { addDays, date, dateTime, formatDate, formatMoney, todayIso } from "@/lib/format";
import { useHoldLiveUpdates } from "@/lib/live-updates";
import { cadTwin } from "@/lib/price-twin";
import { toastRefusal } from "@/lib/toast-refusal";
import { useSave } from "@/lib/use-save";
import { accountCodesAtom, crmTaskTypesAtom } from "@/rpc/customers";
import { quotesKey } from "@/rpc/quotes";
import {
  quotingSetupKey,
  refreshFxRateMutation,
  updateQuotingSettingsMutation,
} from "@/rpc/quoting-setup";

const isStaffEmail = Schema.is(StaffEmail);

type SetSetting = <K extends keyof QuotingSettingsValue>(
  key: K,
  value: QuotingSettingsValue[K],
) => void;

type NumberKey = {
  [K in keyof QuotingSettingsValue]: QuotingSettingsValue[K] extends number ? K : never;
}[keyof QuotingSettingsValue];

const showRate = (rate: number) => rate.toFixed(4);

/** Kept as fractions (0.0336), shown and typed as percents (3.36). */
const toPct = (fraction: number) => round(fraction * 100, 4);

/**
 * What every quote type shares. `value` is the saved settings over the defaults, `fx` the latest
 * Bank of Canada rate.
 */
export function QuotingSettingsCard({
  value,
  fx,
  readOnly = false,
}: {
  readonly value: QuotingSettingsValue;
  readonly fx: FxRate | null;
  readonly readOnly?: boolean;
}) {
  const [draft, setDraft] = useState(value);
  const seesPrices = useAccess().can("prices.view");
  const fxAutoId = useId();
  const { run: save, busy: saving } = useSave(
    updateQuotingSettingsMutation,
    [quotingSetupKey, quotesKey],
    toastRefusal("Couldn't save the settings"),
  );
  const { run: refreshFx, busy: checking } = useSave(
    refreshFxRateMutation,
    [quotingSetupKey, quotesKey],
    toastRefusal("Couldn't reach the Bank of Canada"),
  );
  const dirty = JSON.stringify(draft) !== JSON.stringify(value);
  useHoldLiveUpdates(dirty);
  useReportEditing(dirty);

  const set: SetSetting = (key, v) => setDraft((d) => ({ ...d, [key]: v }));
  const setApproval = <K extends keyof QuotingSettingsValue["approval"]>(
    key: K,
    v: QuotingSettingsValue["approval"][K],
  ) => setDraft((d) => ({ ...d, approval: { ...d.approval, [key]: v } }));
  /** `take` makes the setting of what was typed, or refuses it (null). */
  const numberInput = (
    key: NumberKey,
    label: string,
    {
      take = (v) => v,
      ...input
    }: Partial<ComponentProps<typeof NumberInput>> & {
      readonly take?: (typed: number) => number | null;
    },
  ) => (
    <NumberInput
      label={label}
      value={draft[key]}
      onChange={(typed) => {
        const next = typed === null ? null : take(typed);
        if (next !== null) set(key, next);
      }}
      {...input}
    />
  );
  const overZero = (v: number) => (v > 0 ? v : null);

  const card = useRef<HTMLFieldSetElement>(null);
  const onSave = async () => {
    if (refusedBox(card.current)) return;
    // Only the settings changed here: the rest keep following the defaults until set.
    const settings = changedFields(withCleanNames(draft), value);
    if (await save({ settings })) toast.success("Quoting settings saved");
  };

  // Turning it back on drops a rate typed meanwhile: the server sets the bank's on save.
  const setFxAuto = (on: boolean) =>
    setDraft((d) => ({ ...d, fxAuto: on, ...(on ? { fxUSDCAD: value.fxUSDCAD } : {}) }));

  const onCheckFx = async () => {
    const checked = await refreshFx(undefined);
    if (!checked) return;
    const latest = checked.value.fx;
    toast.success(
      latest
        ? `Bank of Canada rate ${showRate(latest.rate)} for ${date(latest.rateDate)}`
        : "Bank of Canada rate checked",
    );
  };

  const bankLine = fx
    ? `Bank of Canada rate for ${date(fx.rateDate)} · updated ${dateTime(fx.fetchedAt)}`
    : "No Bank of Canada rate fetched yet.";
  // Worked out as the server will on save.
  const buying = draft.fxAuto && fx ? bufferedFxRate(fx.rate, draft.fxBufferPct) : draft.fxUSDCAD;

  return (
    <Panel
      title="Quoting settings"
      description="Shared by every quote type. New prices use them as soon as they are saved."
      action={
        !readOnly && (
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              disabled={!dirty || saving}
              onClick={() => setDraft(value)}
            >
              <RotateCcwIcon />
              Discard
            </Button>
            <Button size="sm" disabled={!dirty || saving} onClick={onSave}>
              <SaveIcon />
              {saving ? "Saving…" : "Save settings"}
            </Button>
          </div>
        )
      }
      contentClassName="grid gap-4 lg:grid-cols-2"
    >
      <LeaveGuard
        withinPage
        shouldBlock={() => dirty && !saving && !readOnly}
        description="The quoting settings you changed are not saved. Leaving now throws them away."
      />
      <fieldset ref={card} disabled={readOnly} className="contents">
        <QuoteSection
          title="Benefits on wages"
          hint={`Total ${round(benefitsTotal(draft) * 100, 2)}%`}
        >
          <FieldGrid cols={3}>
            {(Object.keys(BENEFIT_LABELS) as Array<keyof Benefits>).map((key) => (
              <NumberInput
                key={key}
                label={BENEFIT_LABELS[key]}
                value={toPct(draft.benefits[key])}
                onChange={(pct) =>
                  pct !== null && set("benefits", { ...draft.benefits, [key]: pct / 100 })
                }
                suffix="%"
                min={0}
              />
            ))}
          </FieldGrid>
          <QuoteHint>Added to every wage rate to give the burdened labour cost per hour.</QuoteHint>
        </QuoteSection>

        <QuoteSection title="Currency and costing">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Switch id={fxAutoId} checked={draft.fxAuto} onCheckedChange={setFxAuto} />
              <label htmlFor={fxAutoId} className="text-sm">
                Follow the Bank of Canada daily rate
              </label>
            </div>
            {!readOnly && (
              <Button
                variant="outline"
                size="sm"
                disabled={checking || dirty}
                title={dirty ? "Save or discard your changes first" : undefined}
                onClick={onCheckFx}
              >
                <RefreshCwIcon className={checking ? "animate-spin" : undefined} />
                Check now
              </Button>
            )}
          </div>
          {draft.fxAuto && fx && (
            <p className="text-sm tabular-nums">
              Bank of Canada {showRate(fx.rate)} ({formatDate(fx.rateDate)})
              {draft.fxBufferPct > 0 && ` + ${draft.fxBufferPct}% buffer`} ={" "}
              <span className="font-semibold">{showRate(buying)}</span> buying rate
            </p>
          )}
          <FieldGrid cols={2}>
            {numberInput("fxUSDCAD", "FX US$ → CA$", {
              hint: draft.fxAuto ? bankLine : "CA$ per US$ when buying from a US$ price book",
              value: buying,
              take: overZero,
              disabled: draft.fxAuto,
            })}
            {numberInput("fxBufferPct", "Buffer on the bank's rate", {
              hint: draft.fxAuto
                ? "Added to the bank's rate: RL never buys US$ at the bank's own rate"
                : "Applies while following the Bank of Canada",
              take: (v) => (v <= MAX_FX_BUFFER_PCT ? v : null),
              suffix: "%",
              min: 0,
              disabled: !draft.fxAuto,
            })}
            {numberInput("usdSell", "US$ selling divisor", {
              hint: `CA$ price ÷ this = the US$ price on a quote${fx ? `. Bank of Canada, ${formatDate(fx.rateDate)}: ${showRate(fx.rate)}` : ""}`,
              take: overZero,
            })}
            {numberInput("overheadPct", "Overhead", {
              hint: "On labour, custom quotes",
              suffix: "%",
            })}
            {numberInput("oversPct", "Overs", {
              hint: "Extra sheets for set-up and spoilage",
              suffix: "%",
              min: 0,
              max: LIMITS.overs,
            })}
            {numberInput("nearBreakPct", "Near break", {
              hint: "Offer a quantity within this % of a cheaper board tier",
              suffix: "%",
              min: 0,
            })}
          </FieldGrid>
          <QuoteHint>
            {draft.fxAuto
              ? "The buying rate follows the Bank of Canada's daily US dollar rate plus the buffer, checked every business day. The selling divisor is always set by hand."
              : "The buying rate is set by hand. Turn on the Bank of Canada rate to have it follow the bank's daily US dollar rate."}{" "}
            A new quote starts with these rates and keeps them; the person quoting can change either
            on the quote.
          </QuoteHint>
        </QuoteSection>

        <QuoteSection title="Customer's quote">
          <FieldGrid cols={2}>
            {numberInput("defaultValidDays", "Valid for", {
              take: Math.round,
              suffix: "days",
              min: 1,
            })}
            {numberInput("overUnderPct", "Over or under", {
              hint: "Quantities may run this much over or under an order (on acknowledgements)",
              suffix: "%",
              min: 0,
            })}
            {numberInput("minBreakValue", "Minimum order value", {
              hint: "Each quantity break is billed at least this (0 = no minimum)",
              prefix: "$",
              min: 0,
            })}
            <QField
              label="Price breaks by MSF"
              hint="The bands a quote priced by sq ft starts with. Its quantities round up to reach each one."
            >
              <QuantityListInput
                aria-label="Price breaks by MSF"
                value={draft.msfBands}
                onChange={(msfBands) => {
                  const bands = [...new Set(msfBands)].sort((a, b) => a - b).slice(0, 10);
                  if (bands.length > 0) set("msfBands", bands);
                }}
              />
            </QField>
          </FieldGrid>
          <div className="space-y-2">
            <SettingSwitch
              label="Print an approval line"
              hint="A line for the customer to sign. Off when they send a PO instead."
              checked={draft.printApprovalLine}
              onChange={(v) => set("printApprovalLine", v)}
            />
            <SettingSwitch
              label="Print “Prices are valid until …” with the terms"
              hint="Turn it off when your terms already say how long prices hold. The date still prints at the top."
              checked={draft.printValidUntil}
              onChange={(v) => set("printValidUntil", v)}
            />
          </div>
          <QuoteHint>
            The closing and terms printed on the quote are below, under Quote terms.
          </QuoteHint>
        </QuoteSection>

        {seesPrices && (
          <>
            <PalletPricesSection
              draft={draft}
              set={set}
              unsaved={JSON.stringify(draft.palletPrices) !== JSON.stringify(value.palletPrices)}
            />
            <StartingMarginsSection
              value={draft.startingMargins}
              onChange={(v) => set("startingMargins", v)}
            />
          </>
        )}

        <QuoteTermsSection draft={draft} set={set} />

        <QuoteSection title="Follow-up">
          <FieldGrid cols={2}>
            {numberInput("followUpDays", "Follow up after", {
              hint:
                draft.followUpDays > 0
                  ? "Working days (Mon-Fri) after a quote is sent"
                  : "0 = no follow-up task",
              take: Math.round,
              suffix: "days",
              min: 0,
            })}
            {numberInput("secondFollowUpDays", "Second follow-up after", {
              hint:
                draft.secondFollowUpDays > 0
                  ? "Working days after sending, if the quote is still out"
                  : "0 = no second follow-up",
              take: Math.round,
              suffix: "days",
              min: 0,
            })}
            <FollowUpTaskType
              value={draft.followUpTaskType}
              onChange={(v) => set("followUpTaskType", v)}
            />
          </FieldGrid>
          <QuoteHint>
            Sending a quote raises a CRM task to chase it, and a second one later on, for the
            account's rep (its author when the rep has no login). A resend or a requote keeps the
            same tasks; winning or losing the quote completes them. A task type marked Initial
            default task in Setup › Codes is used instead of the one chosen here.
          </QuoteHint>
        </QuoteSection>

        <QuoteSection title="Approval">
          <Segmented
            label="Approval required"
            value={draft.approval.required}
            options={[
              { value: "all", label: "Every quote" },
              { value: "off", label: "Off" },
            ]}
            onChange={(v) => setApproval("required", v)}
          />
          <ApproversEditor
            value={draft.approval.approvers}
            onChange={(v) => setApproval("approvers", v)}
          />
          <FieldGrid cols={2}>
            <NumberInput
              label="Auto-approve under"
              hint={
                draft.approval.autoApproveUnder > 0
                  ? `Quotes whose largest break is under ${formatMoney(draft.approval.autoApproveUnder)} approve themselves${draft.approval.minMarginPct > 0 ? ", unless a margin is under the minimum" : ""}`
                  : "0 = never"
              }
              value={draft.approval.autoApproveUnder}
              onChange={(v) => v !== null && setApproval("autoApproveUnder", v)}
              prefix="$"
              min={0}
            />
            <NumberInput
              label="Minimum margin"
              hint={
                draft.approval.minMarginPct > 0
                  ? "A quote with any margin under this needs approval, whatever it is worth"
                  : "0 = no minimum"
              }
              value={draft.approval.minMarginPct}
              onChange={(v) => v !== null && setApproval("minMarginPct", v)}
              suffix="%"
            />
          </FieldGrid>
          <QuoteHint>
            With approval on and at least one approver named, a quote needs approval before it is
            sent, printed for the customer or converted, unless its author is an approver. With no
            approvers named, nothing needs approval. Approvers are notified when a quote is
            submitted, and each working morning while it waits.
          </QuoteHint>
        </QuoteSection>
      </fieldset>
    </Panel>
  );
}

/** Opened at `#quote-terms` (the customer's copy links here), it puts the cursor in the terms. */
function QuoteTermsSection({
  draft: { printValidUntil, closing, terms, defaultValidDays },
  set,
}: {
  readonly draft: QuotingSettingsValue;
  readonly set: SetSetting;
}) {
  const termsRef = useRef<HTMLTextAreaElement>(null);
  const sectionRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (window.location.hash !== `#${QUOTE_TERMS_ANCHOR}`) return;
    sectionRef.current?.scrollIntoView({ block: "start" });
    termsRef.current?.focus({ preventScroll: true });
  }, []);
  return (
    <div ref={sectionRef} id={QUOTE_TERMS_ANCHOR} className="scroll-mt-20 lg:col-span-2">
      <QuoteSection
        title="Quote terms"
        hint="Printed at the end of every customer's copy of a quote"
      >
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="grid content-start gap-3">
            <LabelledField label="Closing (printed above the terms)">
              {(id) => (
                <Textarea
                  id={id}
                  value={closing}
                  onChange={(e) => set("closing", e.target.value)}
                  rows={5}
                  placeholder={
                    "A line inviting questions, then the sign-off:\nSincerely,\nName\nTitle"
                  }
                  className="text-sm"
                />
              )}
            </LabelledField>
            <LabelledField label="Terms">
              {(id) => (
                <Textarea
                  ref={termsRef}
                  id={id}
                  value={terms}
                  onChange={(e) => set("terms", e.target.value)}
                  rows={14}
                  className="min-h-64 text-sm"
                />
              )}
            </LabelledField>
            <QuoteHint>
              Each line prints on a line of its own and a blank line starts a new paragraph, so
              paste the terms as they should read. A line starting with its own number or dash (1.
              -, or •) keeps it, with the text lined up after it. A first line on its own with
              “terms” in it replaces the Terms heading.{" "}
              {printValidUntil &&
                "The quote adds “Prices are valid until …” after the terms by itself, before a closing line of thanks. "}
              Long terms run onto a second page.
            </QuoteHint>
          </div>
          <div className="grid content-start gap-1.5">
            <span className="text-muted-foreground text-xs font-medium">How it prints</span>
            <div className="bg-background ring-border/60 rounded-lg p-4 ring-1">
              {closing.trim() !== "" && <PrintedText text={closing} className="mb-4 text-sm" />}
              <PrintedTerms
                text={terms}
                extra={
                  printValidUntil
                    ? [`Prices are valid until ${date(addDays(todayIso(), defaultValidDays))}.`]
                    : []
                }
                className="text-muted-foreground text-xs"
              />
            </div>
          </div>
        </div>
      </QuoteSection>
    </div>
  );
}

const withCleanNames = (settings: QuotingSettingsValue): QuotingSettingsValue => ({
  ...settings,
  palletPrices: settings.palletPrices
    .map((o) => ({ ...o, name: o.name.trim(), size: (o.size ?? "").trim() }))
    .filter((o) => o.name !== "" || o.price !== null),
});

function SettingSwitch({
  label,
  hint,
  checked,
  onChange,
}: {
  readonly label: string;
  readonly hint: string;
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="flex items-start gap-2.5">
      <Switch id={id} checked={checked} onCheckedChange={onChange} className="mt-0.5" />
      <div>
        <label htmlFor={id} className="text-sm">
          {label}
        </label>
        <p className="text-muted-foreground text-xs">{hint}</p>
      </div>
    </div>
  );
}

const rowEdits = <T extends object>(
  rows: ReadonlyArray<T>,
  save: (next: ReadonlyArray<T>) => void,
) => ({
  change: (i: number, patch: Partial<T>) =>
    save(rows.map((row, j) => (j === i ? { ...row, ...patch } : row))),
  remove: (i: number) => save(rows.filter((_, j) => j !== i)),
});

function RemoveButton({ what, onClick }: { readonly what: string; readonly onClick: () => void }) {
  return (
    <Button variant="ghost" size="icon-xs" aria-label={`Remove ${what}`} onClick={onClick}>
      <XIcon />
    </Button>
  );
}

const MAX_PALLET_PRICES = 12;

function PalletPricesSection({
  draft: { palletPrices: value, usdPalletPrice, usdSell },
  set,
  unsaved,
}: {
  readonly draft: QuotingSettingsValue;
  readonly set: SetSetting;
  readonly unsaved: boolean;
}) {
  const group = useId();
  const access = useAccess();
  const canApply = access.canCall("applyItemPalletCharge") && access.can("prices.edit");
  const onChange = (next: typeof value) => set("palletPrices", next);
  const { change, remove } = rowEdits(value, onChange);
  return (
    <QuoteSection title="Pallet prices">
      <ul aria-label="Pallet prices" className="space-y-2">
        {value.map((o, i) => {
          const what = o.name.trim() || `pallet price ${i + 1}`;
          return (
            // A row is its place in the list: its name is typed here.
            <li key={i} className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <Input
                aria-label={`Name of pallet price ${i + 1}`}
                autoComplete="off"
                maxLength={40}
                placeholder="Name"
                className="h-9 min-w-32 flex-1"
                value={o.name}
                onChange={(e) => change(i, { name: e.target.value })}
              />
              <Input
                aria-label={`Size of ${what}`}
                autoComplete="off"
                maxLength={40}
                placeholder="Size, e.g. 40 × 48"
                className="h-9 w-32"
                value={o.size ?? ""}
                onChange={(e) => change(i, { size: e.target.value })}
              />
              <NumberInput
                aria-label={`Price of ${what}`}
                prefix="$"
                min={0}
                allowBlank
                placeholder="not set"
                className="w-28"
                value={o.price}
                onChange={(price) => change(i, { price })}
              />
              <label className="inline-flex items-center gap-1.5 text-sm">
                <input
                  type="radio"
                  name={group}
                  aria-label={`New quotes start at ${what}`}
                  className="accent-foreground size-4"
                  checked={o.isDefault}
                  onChange={() => onChange(value.map((x, j) => ({ ...x, isDefault: j === i })))}
                />
                Default
              </label>
              <RemoveButton what={what} onClick={() => remove(i)} />
            </li>
          );
        })}
      </ul>
      <div className="flex flex-wrap gap-2">
        {value.length < MAX_PALLET_PRICES && (
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              onChange([
                ...value,
                { name: "", size: "", price: null, isDefault: value.length === 0 },
              ])
            }
          >
            <PlusIcon />
            Add a pallet price
          </Button>
        )}
        {canApply && <ApplyPalletChargeButton unsaved={unsaved} />}
      </div>
      <QuoteHint>
        What each pallet costs the customer, charged per pallet beside the goods, and the pallet it
        is for. Every new quote starts at the default (the standard 40 × 48 at $12) and prints it;
        staff take it off or pick a custom pallet on the quote. While the default has no price, new
        quotes have no pallet charge. The price then stays with the item: changing it here changes
        no quote, item or order already made. To give items already made the default, use Apply to
        items.
      </QuoteHint>
      <FieldGrid cols={2}>
        <NumberInput
          label="US$ price per pallet"
          hint={
            usdPalletPrice === null
              ? "Blank: a US$ order converts the item's price at its exchange rate"
              : "On US$ orders from now on. An item with no pallet charge still has none"
          }
          prefix="US$"
          twin={cadTwin({ currencyCode: "USD", exchangeRate: usdSell })}
          decimals={2}
          min={0}
          allowBlank
          placeholder="not set"
          value={usdPalletPrice}
          onChange={(v) => set("usdPalletPrice", v)}
        />
      </FieldGrid>
    </QuoteSection>
  );
}

const EVERY_TYPE = "every";

/** The margin a new quote starts at, by the customer's type (Classification, Setup › Codes). */
function StartingMarginsSection({
  value,
  onChange,
}: {
  readonly value: QuotingSettingsValue["startingMargins"];
  readonly onChange: (next: QuotingSettingsValue["startingMargins"]) => void;
}) {
  const codes = AsyncResult.getOrElse(useAtomValue(accountCodesAtom("classification")), () => []);
  const active = codes.filter((c) => c.active);
  const { change, remove } = rowEdits(value, onChange);
  // The first type and quote type not set yet: two rows for the same quotes are refused.
  const taken = new Set(value.map((m) => `${m.classificationCode}|${m.quoteType ?? ""}`));
  const next = active.find((c) => !taken.has(`${c.code}|`));
  return (
    <QuoteSection title="Starting margins by customer type">
      <ul aria-label="Starting margins" className="space-y-2">
        {value.map((m, i) => (
          <li key={i} className="flex flex-wrap items-center gap-2">
            <Choice
              value={m.classificationCode}
              onChange={(classificationCode) =>
                change(i, { classificationCode: classificationCode as typeof m.classificationCode })
              }
              options={codes
                .filter((c) => c.active || c.code === m.classificationCode)
                .map((c) => [c.code, c.description || c.code])}
              className="h-9 min-w-40 flex-1"
              aria-label={`Customer type of starting margin ${i + 1}`}
            />
            <Choice
              value={m.quoteType ?? EVERY_TYPE}
              onChange={(v) =>
                change(i, { quoteType: v === EVERY_TYPE ? null : (v as typeof m.quoteType) })
              }
              options={[
                [EVERY_TYPE, "Every quote type"],
                ...QuoteTypeId.literals.map((type) => [type, quoteEngine(type).title] as const),
              ]}
              className="h-9 min-w-40 flex-1"
              aria-label={`Quote type of starting margin ${i + 1}`}
            />
            <NumberInput
              aria-label={`Starting margin ${i + 1}`}
              suffix="%"
              className="w-24"
              value={m.marginPct}
              onChange={(v) => v !== null && change(i, { marginPct: v })}
            />
            <RemoveButton what={`starting margin ${i + 1}`} onClick={() => remove(i)} />
          </li>
        ))}
      </ul>
      {next && (
        <Button
          variant="outline"
          size="sm"
          onClick={() =>
            onChange([...value, { classificationCode: next.code, quoteType: null, marginPct: 40 }])
          }
        >
          <PlusIcon />
          Add a starting margin
        </Button>
      )}
      <QuoteHint>
        Where a new quote's margin starts for a customer of that type (Classification on the
        customer). A row for one quote type goes before the one for every type. A customer with no
        row starts at the quote type's own rate table, and staff can always change the margin on the
        quote. Quotes already made keep theirs.
      </QuoteHint>
    </QuoteSection>
  );
}

function FollowUpTaskType({
  value,
  onChange,
}: {
  readonly value: string;
  readonly onChange: (code: string) => void;
}) {
  const types = useAtomValue(crmTaskTypesAtom);
  const codes = AsyncResult.isSuccess(types) ? types.value : [];
  const known = codes.some((c) => c.code === value);
  return (
    <QField label="Task type">
      <Choice
        value={value}
        onChange={onChange}
        options={[
          !known && [value, `${value} (not set up)`],
          ...codes.map(
            (c) => [c.code, c.description ? `${c.code} · ${c.description}` : c.code] as const,
          ),
        ]}
        className="h-9 w-full"
        aria-label="Follow-up task type"
      />
    </QField>
  );
}

function ApproversEditor({
  value,
  onChange,
}: {
  readonly value: ReadonlyArray<string>;
  readonly onChange: (next: ReadonlyArray<string>) => void;
}) {
  const [text, setText] = useState("");
  const approvers = useQuoteApprovers(value);
  const email = text.trim().toLowerCase();
  const valid = isStaffEmail(email) && !value.includes(email);
  const add = () => {
    if (!valid) return;
    onChange([...value, email]);
    setText("");
  };
  return (
    <QField label="Approvers">
      <div className="flex flex-wrap gap-1.5">
        {value.length === 0 && (
          <span className="text-muted-foreground text-sm">
            Nobody named: nothing needs approval.
          </span>
        )}
        {value.map((a) => (
          <span
            key={a}
            className="bg-muted inline-flex h-7 items-center gap-1 rounded-full pr-1 pl-3 text-sm"
          >
            {a}
            <RemoveButton what={a} onClick={() => onChange(value.filter((x) => x !== a))} />
          </span>
        ))}
      </div>
      {approvers !== undefined && approvers.unable.length > 0 && (
        <div
          role="alert"
          className="bg-warning-soft text-warning-ink mt-1.5 flex gap-2 rounded-md px-3 py-2 text-sm"
        >
          <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" />
          <div className="space-y-1">
            {approvers.unable.map(({ email: who, why }) => (
              <p key={who}>
                {who} can't approve quotes:{" "}
                {why === "role"
                  ? "their role doesn't allow it. An admin can give them Quoting or Manager on Users and roles."
                  : "they haven't signed in to RL One, or their account is disabled."}
              </p>
            ))}
            {approvers.anyone && (
              <p>Until someone named here can, anyone allowed to approve quotes may decide.</p>
            )}
          </div>
        </div>
      )}
      <div className="mt-1.5 flex gap-2">
        <StaffInput
          fill="email"
          exclude={value}
          value={text}
          placeholder={`name@${STAFF_EMAIL_DOMAIN}`}
          aria-label="Approver email"
          className="h-9"
          onChange={setText}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add();
            }
          }}
        />
        <Button variant="outline" size="sm" className="h-9" disabled={!valid} onClick={add}>
          <PlusIcon />
          Add
        </Button>
      </div>
      {email !== "" && !isStaffEmail(email) && (
        <span className="text-muted-foreground text-[11px]">
          Use a work email ending in @{STAFF_EMAIL_DOMAIN}.
        </span>
      )}
    </QField>
  );
}
