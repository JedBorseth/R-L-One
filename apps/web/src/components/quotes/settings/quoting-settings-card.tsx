import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  type Benefits,
  type FxRate,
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
import * as Exit from "effect/Exit";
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
import { useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";
import { Panel } from "@/components/app/page";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useAccess } from "@/lib/access";
import { useReportEditing } from "@/lib/editing";
import { describeExit } from "@/lib/errors";
import { date, dateTime, formatDate, formatMoney } from "@/lib/format";
import { useHoldLiveUpdates } from "@/lib/live-updates";
import { cadTwin } from "@/lib/price-twin";
import { accountCodesAtom, crmTaskTypesAtom } from "@/rpc/customers";
import { quotesKey } from "@/rpc/quotes";
import {
  quotingSetupKey,
  refreshFxRateMutation,
  updateQuotingSettingsMutation,
} from "@/rpc/quoting-setup";

const isStaffEmail = Schema.is(StaffEmail);

/** A bank rate as the bank publishes it, to four decimals. */
const showRate = (rate: number) => rate.toFixed(4);

/** Fractions (0.0336) shown and typed as percents (3.36). */
const toPct = (fraction: number) => round(fraction * 100, 4);

/**
 * What every quote type shares (docs/quoting.md, "Rates and settings"): benefits on wages,
 * exchange rate, margins and allowances, validity, the closing and terms on the customer's
 * copy, and who approves quotes.
 * `value` is the saved settings merged over the defaults; the card keeps its own draft.
 * `readOnly` shows them without the save buttons, every field disabled. `fx` is the latest
 * Bank of Canada rate saved, which the buying FX follows while `fxAuto` is on.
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
  const [saving, setSaving] = useState(false);
  const [checking, setChecking] = useState(false);
  const fxAutoId = useId();
  const save = useAtomSet(updateQuotingSettingsMutation, { mode: "promiseExit" });
  const refreshFx = useAtomSet(refreshFxRateMutation, { mode: "promiseExit" });
  const dirty = JSON.stringify(draft) !== JSON.stringify(value);
  useHoldLiveUpdates(dirty);
  useReportEditing(dirty);

  const set = <K extends keyof QuotingSettingsValue>(key: K, v: QuotingSettingsValue[K]) =>
    setDraft((d) => ({ ...d, [key]: v }));
  const setBenefit = (key: keyof Benefits, pct: number | null) =>
    setDraft((d) => ({ ...d, benefits: { ...d.benefits, [key]: (pct ?? 0) / 100 } }));
  const setApproval = <K extends keyof QuotingSettingsValue["approval"]>(
    key: K,
    v: QuotingSettingsValue["approval"][K],
  ) => setDraft((d) => ({ ...d, approval: { ...d.approval, [key]: v } }));

  const card = useRef<HTMLFieldSetElement>(null);
  const onSave = async () => {
    if (refusedBox(card.current)) {
      toast.error("Put the marked box right first.");
      return;
    }
    setSaving(true);
    const cleaned = withCleanNames(draft);
    // Only the settings changed here: the rest keep following the defaults until set.
    const changed = Object.fromEntries(
      Object.entries(cleaned).filter(
        ([k, v]) => JSON.stringify(v) !== JSON.stringify(value[k as keyof QuotingSettingsValue]),
      ),
    );
    const exit = await save({
      payload: { settings: changed },
      reactivityKeys: [quotingSetupKey, quotesKey],
    });
    setSaving(false);
    if (Exit.isSuccess(exit)) toast.success("Quoting settings saved");
    else toast.error(describeExit(exit) ?? "Couldn't save the settings");
  };

  // Turning it back on drops a rate typed meanwhile: the server sets the bank's on save.
  const setFxAuto = (on: boolean) =>
    setDraft((d) => ({ ...d, fxAuto: on, ...(on ? { fxUSDCAD: value.fxUSDCAD } : {}) }));

  const onCheckFx = async () => {
    setChecking(true);
    const exit = await refreshFx({
      payload: undefined,
      reactivityKeys: [quotingSetupKey, quotesKey],
    });
    setChecking(false);
    if (Exit.isSuccess(exit)) {
      const latest = exit.value.fx;
      toast.success(
        latest
          ? `Bank of Canada rate ${showRate(latest.rate)} for ${date(latest.rateDate)}`
          : "Bank of Canada rate checked",
      );
    } else toast.error(describeExit(exit) ?? "Couldn't reach the Bank of Canada");
  };

  const bankLine = fx
    ? `Bank of Canada rate for ${date(fx.rateDate)} · updated ${dateTime(fx.fetchedAt)}`
    : "No Bank of Canada rate fetched yet.";
  // While following the bank, the buying rate is its latest rate plus the buffer: worked out
  // here as the server will on save.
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
                onChange={(v) => setBenefit(key, v)}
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
          {/* The bank's rate, the buffer and the buying rate they make (before the first
              fetch the rate's hint says there is none). */}
          {draft.fxAuto && fx && (
            <p className="text-sm tabular-nums">
              Bank of Canada {showRate(fx.rate)} ({formatDate(fx.rateDate)})
              {draft.fxBufferPct > 0 && ` + ${draft.fxBufferPct}% buffer`} ={" "}
              <span className="font-semibold">{showRate(buying)}</span> buying rate
            </p>
          )}
          <FieldGrid cols={2}>
            <NumberInput
              label="FX US$ → CA$"
              hint={draft.fxAuto ? bankLine : "CA$ per US$ when buying from a US$ price book"}
              value={buying}
              onChange={(v) => v !== null && v > 0 && set("fxUSDCAD", v)}
              disabled={draft.fxAuto}
            />
            <NumberInput
              label="Buffer on the bank's rate"
              hint={
                draft.fxAuto
                  ? "Added to the bank's rate: RL never buys US$ at the bank's own rate"
                  : "Applies while following the Bank of Canada"
              }
              value={draft.fxBufferPct}
              onChange={(v) =>
                v !== null && v >= 0 && v <= MAX_FX_BUFFER_PCT && set("fxBufferPct", v)
              }
              suffix="%"
              min={0}
              disabled={!draft.fxAuto}
            />
            <NumberInput
              label="US$ selling divisor"
              hint={
                fx
                  ? `CA$ price ÷ this = the US$ price on a quote. Bank of Canada, ${formatDate(fx.rateDate)}: ${showRate(fx.rate)}`
                  : "CA$ price ÷ this = the US$ price on a quote"
              }
              value={draft.usdSell}
              onChange={(v) => v !== null && v > 0 && set("usdSell", v)}
            />
            <NumberInput
              label="Overhead"
              hint="On labour, custom quotes"
              value={draft.overheadPct}
              onChange={(v) => set("overheadPct", v ?? 0)}
              suffix="%"
            />
            <NumberInput
              label="Overs"
              hint="Extra sheets for set-up and spoilage"
              value={draft.oversPct}
              onChange={(v) => set("oversPct", v ?? 0)}
              suffix="%"
              min={0}
            />
            <NumberInput
              label="Near break"
              hint="Offer a quantity within this % of a cheaper board tier"
              value={draft.nearBreakPct}
              onChange={(v) => set("nearBreakPct", v ?? 0)}
              suffix="%"
              min={0}
            />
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
            <NumberInput
              label="Valid for"
              value={draft.defaultValidDays}
              onChange={(v) => v !== null && v >= 1 && set("defaultValidDays", Math.round(v))}
              suffix="days"
              min={1}
            />
            <NumberInput
              label="Over or under"
              hint="Quantities may run this much over or under an order (on acknowledgements)"
              value={draft.overUnderPct}
              onChange={(v) => set("overUnderPct", v ?? 0)}
              suffix="%"
              min={0}
            />
            <NumberInput
              label="Minimum order value"
              hint="Each quantity break is billed at least this (0 = no minimum)"
              value={draft.minBreakValue}
              onChange={(v) => set("minBreakValue", v ?? 0)}
              prefix="$"
              min={0}
            />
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
          <PalletPricesSection
            value={draft.palletPrices}
            unsaved={JSON.stringify(draft.palletPrices) !== JSON.stringify(value.palletPrices)}
            onChange={(v) => set("palletPrices", v)}
            usdPrice={draft.usdPalletPrice}
            usdSell={draft.usdSell}
            onUsdPrice={(v) => set("usdPalletPrice", v)}
          />
        )}

        {seesPrices && (
          <StartingMarginsSection
            value={draft.startingMargins}
            onChange={(v) => set("startingMargins", v)}
          />
        )}

        <QuoteTermsSection
          printValidUntil={draft.printValidUntil}
          closing={draft.closing}
          terms={draft.terms}
          validDays={draft.defaultValidDays}
          onClosing={(v) => set("closing", v)}
          onTerms={(v) => set("terms", v)}
        />

        <QuoteSection title="Follow-up">
          <FieldGrid cols={2}>
            <NumberInput
              label="Follow up after"
              hint={
                draft.followUpDays > 0
                  ? "Working days (Mon-Fri) after a quote is sent"
                  : "0 = no follow-up task"
              }
              value={draft.followUpDays}
              onChange={(v) => set("followUpDays", Math.max(0, Math.round(v ?? 0)))}
              suffix="days"
              min={0}
            />
            <NumberInput
              label="Second follow-up after"
              hint={
                draft.secondFollowUpDays > 0
                  ? "Working days after sending, if the quote is still out"
                  : "0 = no second follow-up"
              }
              value={draft.secondFollowUpDays}
              onChange={(v) => set("secondFollowUpDays", Math.max(0, Math.round(v ?? 0)))}
              suffix="days"
              min={0}
            />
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
              onChange={(v) => setApproval("autoApproveUnder", Math.max(0, v ?? 0))}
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
              onChange={(v) => setApproval("minMarginPct", v ?? 0)}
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

/**
 * The closing and terms on the customer's copy, edited as plain text and shown as they print.
 * Opened at `#quote-terms` (the customer's copy links here), it scrolls into view and puts
 * the cursor in the terms.
 */
function QuoteTermsSection({
  printValidUntil,
  closing,
  terms,
  validDays,
  onClosing,
  onTerms,
}: {
  readonly printValidUntil: boolean;
  readonly closing: string;
  readonly terms: string;
  readonly validDays: number;
  readonly onClosing: (v: string) => void;
  readonly onTerms: (v: string) => void;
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
                  onChange={(e) => onClosing(e.target.value)}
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
                  onChange={(e) => onTerms(e.target.value)}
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
                  printValidUntil ? [`Prices are valid until ${validUntilExample(validDays)}.`] : []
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

/** Today plus the default validity, as the copy prints it. */
const validUntilExample = (days: number) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return date(
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`,
  );
};

/**
 * Pallet prices with their names and sizes trimmed, and rows with neither a name nor a price
 * dropped.
 */
const withCleanNames = (settings: QuotingSettingsValue): QuotingSettingsValue => ({
  ...settings,
  palletPrices: settings.palletPrices
    .map((o) => ({ ...o, name: o.name.trim(), size: (o.size ?? "").trim() }))
    .filter((o) => o.name !== "" || o.price !== null),
});

/** A switch with what it does under it. */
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

/** The most pallet prices the settings hold. */
const MAX_PALLET_PRICES = 12;

/**
 * What RL charges for a pallet: a short list of names and prices, one of them where a new quote
 * starts. A quote can also give pallets free or take another price.
 */
function PalletPricesSection({
  value,
  unsaved,
  onChange,
  usdPrice,
  usdSell,
  onUsdPrice,
}: {
  readonly value: QuotingSettingsValue["palletPrices"];
  /** The list differs from the one saved. */
  readonly unsaved: boolean;
  readonly onChange: (next: QuotingSettingsValue["palletPrices"]) => void;
  readonly usdPrice: QuotingSettingsValue["usdPalletPrice"];
  /** The US$ selling divisor, for what that is in Canadian dollars. */
  readonly usdSell: number;
  readonly onUsdPrice: (next: QuotingSettingsValue["usdPalletPrice"]) => void;
}) {
  const group = useId();
  const access = useAccess();
  const canApply = access.canCall("applyItemPalletCharge") && access.can("prices.edit");
  const change = (i: number, patch: Partial<(typeof value)[number]>) =>
    onChange(value.map((o, j) => (j === i ? { ...o, ...patch } : o)));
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
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={`Remove ${what}`}
                onClick={() => onChange(value.filter((_, j) => j !== i))}
              >
                <XIcon />
              </Button>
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
            usdPrice === null
              ? "Blank: a US$ order converts the item's price at its exchange rate"
              : "On US$ orders from now on. An item with no pallet charge still has none"
          }
          prefix="US$"
          twin={cadTwin({ currencyCode: "USD", exchangeRate: usdSell })}
          decimals={2}
          min={0}
          allowBlank
          placeholder="not set"
          value={usdPrice}
          onChange={onUsdPrice}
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
  const change = (i: number, patch: Partial<(typeof value)[number]>) =>
    onChange(value.map((m, j) => (j === i ? { ...m, ...patch } : m)));
  // The first type and quote type not set yet: two rows for the same quotes are refused.
  const taken = new Set(value.map((m) => `${m.classificationCode}|${m.quoteType ?? ""}`));
  const next = active.find((c) => !taken.has(`${c.code}|`));
  return (
    <QuoteSection title="Starting margins by customer type">
      <ul aria-label="Starting margins" className="space-y-2">
        {value.map((m, i) => (
          // A row is its place in the list.
          <li key={i} className="flex flex-wrap items-center gap-2">
            <Select
              value={m.classificationCode}
              onValueChange={(classificationCode) =>
                change(i, { classificationCode: classificationCode as typeof m.classificationCode })
              }
            >
              <SelectTrigger
                className="h-9 min-w-40 flex-1"
                aria-label={`Customer type of starting margin ${i + 1}`}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {codes
                  .filter((c) => c.active || c.code === m.classificationCode)
                  .map((c) => (
                    <SelectItem key={c.code} value={c.code}>
                      {c.description || c.code}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
            <Select
              value={m.quoteType ?? EVERY_TYPE}
              onValueChange={(v) =>
                change(i, { quoteType: v === EVERY_TYPE ? null : (v as typeof m.quoteType) })
              }
            >
              <SelectTrigger
                className="h-9 min-w-40 flex-1"
                aria-label={`Quote type of starting margin ${i + 1}`}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={EVERY_TYPE}>Every quote type</SelectItem>
                {QuoteTypeId.literals.map((type) => (
                  <SelectItem key={type} value={type}>
                    {quoteEngine(type).title}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <NumberInput
              aria-label={`Starting margin ${i + 1}`}
              suffix="%"
              className="w-24"
              value={m.marginPct}
              onChange={(v) => v !== null && change(i, { marginPct: v })}
            />
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={`Remove starting margin ${i + 1}`}
              onClick={() => onChange(value.filter((_, j) => j !== i))}
            >
              <XIcon />
            </Button>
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

/** The CRM task type of the follow-up raised when a quote is sent. */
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
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger className="h-9 w-full" aria-label="Follow-up task type">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {!known && <SelectItem value={value}>{value} (not set up)</SelectItem>}
          {codes.map((c) => (
            <SelectItem key={c.code} value={c.code}>
              {c.code}
              {c.description ? ` · ${c.description}` : ""}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </QField>
  );
}

/** Approvers by work email, added one at a time. */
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
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={`Remove ${a}`}
              onClick={() => onChange(value.filter((x) => x !== a))}
            >
              <XIcon />
            </Button>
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
