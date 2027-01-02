import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type {
  IsoDate,
  PriceCurrency,
  PriceIncreaseRounding,
  SupplierPriceBandValue,
  SupplierPriceChange,
  SupplierPriceChangeLine,
  SupplierPriceChangeMethod,
  SupplierPriceChangePreview,
  SupplierPriceHistoryEntry,
} from "@rl-one/domain";
import { ClientOnly, createFileRoute } from "@tanstack/react-router";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useState } from "react";
import { toast } from "sonner";
import { type Column, DataTable } from "@/components/data-table";
import { MoreRowsToCome } from "@/components/data-table/growing";
import { Labelled } from "@/components/field-box";
import { SelectFilter } from "@/components/filters";
import { SupplierLink } from "@/components/links";
import { OneLine } from "@/components/one-line";
import { Page, Section } from "@/components/page";
import { PriceInput } from "@/components/price-input";
import { QueryView } from "@/components/query-view";
import { Refusal } from "@/components/refusal";
import { column, figures, LabelledInput, supplierColumn } from "@/components/setup/setup-parts";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { useCadRates } from "@/lib/cad-rates";
import { describeExit } from "@/lib/errors";
import { dateTime, formatDate, formatMoneyIn, price, text, todayIso } from "@/lib/format";
import { useLongForm } from "@/lib/long-form";
import { cadTwin } from "@/lib/price-twin";
import { number, searchParams } from "@/lib/search-params";
import {
  applySupplierPriceChangeMutation,
  cancelSupplierPriceChangeMutation,
  previewSupplierPriceChangeLookup,
  supplierPriceChangesAtom,
  supplierPriceHistoryAtom,
  supplierPriceKeys,
} from "@/rpc/price-changes";
import { suppliersAtom } from "@/rpc/suppliers";

/** A supplier code; one that looks like a number arrives from the URL as a number. */
const code = (value: unknown) =>
  typeof value === "number" ? String(value) : typeof value === "string" ? value : undefined;

const supplierPricesSearch = searchParams({ supplier: code, change: number });

export const Route = createFileRoute("/_staff/setup/supplier-prices")({
  validateSearch: supplierPricesSearch,
  component: SupplierPricesPage,
});

const NO_ANSWER = "The server did not answer.";

const ROUNDING: ReadonlyArray<readonly [PriceIncreaseRounding, string]> = [
  ["none", "No rounding"],
  ["nearest", "Nearest whole unit"],
  ["up", "Up to the next unit"],
  ["down", "Down to the unit"],
];

const METHODS: ReadonlyArray<readonly [SupplierPriceChangeMethod, string]> = [
  ["pct", "By a %"],
  ["amount", "By an amount per MSF"],
];

const bandText = (bands: ReadonlyArray<SupplierPriceBandValue>, currency: PriceCurrency) =>
  bands.length === 0
    ? "—"
    : bands.map((b) => formatMoneyIn(b.pricePerMsf, currency, price)).join(" · ");

const reasonColumn: Column<{ readonly reason: string }> = {
  header: "Reason",
  cell: (row) => <OneLine className="max-w-64">{row.reason}</OneLine>,
  sort: (row) => row.reason,
};

const gradesCount = (n: number) => `${n} grade${n === 1 ? "" : "s"}`;

function SupplierPricesPage() {
  const search = Route.useSearch();
  return (
    <Page
      title="Supplier price changes"
      description="Change a supplier's board purchase prices together, by a % or an amount per MSF, and see every price band change. Quotes and items cost from the price books under Board prices, not from these."
    >
      <ClientOnly>
        <ChangeForm key={search.supplier ?? ""} />
        <PastChanges />
        <PriceHistory />
      </ClientOnly>
    </Page>
  );
}

function ChangeForm() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const access = useAccess();
  const suppliers = AsyncResult.getOrElse(useAtomValue(suppliersAtom), () => []).filter(
    (supplier) => !supplier.inactive,
  );
  const previewCall = useAtomSet(previewSupplierPriceChangeLookup, { mode: "promiseExit" });
  const applyCall = useAtomSet(applySupplierPriceChangeMutation, { mode: "promiseExit" });
  const { buying } = useCadRates();
  const [method, setMethod] = useState<SupplierPriceChangeMethod>("pct");
  const currency = buying(suppliers.find((s) => s.code === search.supplier));
  const [value, setValue] = useState("");
  const [rounding, setRounding] = useState<PriceIncreaseRounding>("none");
  const [gradeFilter, setGradeFilter] = useState("");
  const [startsOn, setStartsOn] = useState("");
  const [reason, setReason] = useState("");
  const [preview, setPreview] = useState<SupplierPriceChangePreview | null>(null);
  const [pending, setPending] = useState(false);
  const longForm = useLongForm<HTMLDivElement>(pending);
  const [error, setError] = useState<string | null>(null);

  const waits = startsOn > todayIso();

  const changed = () => {
    setPreview(null);
    setError(null);
  };

  const input = () => {
    const amount = Number(value);
    if (!search.supplier) return "Choose the supplier.";
    if (value.trim() === "" || !Number.isFinite(amount) || amount === 0) {
      return "Enter the change.";
    }
    return {
      supplierCode: search.supplier,
      method,
      value: amount,
      rounding,
      ...(gradeFilter.trim() ? { gradeFilter: gradeFilter.trim() } : {}),
    };
  };

  const runPreview = async () => {
    const payload = input();
    if (typeof payload === "string") return setError(payload);
    setPending(true);
    setError(null);
    const exit = await previewCall({ payload });
    setPending(false);
    if (Exit.isFailure(exit)) return setError(describeExit(exit) ?? NO_ANSWER);
    setPreview(exit.value);
  };

  /** The prices moved since the preview: shows them as they are now, for the person to judge. */
  const previewAgain = async (payload: Exclude<ReturnType<typeof input>, string>) => {
    const fresh = await previewCall({ payload });
    if (Exit.isFailure(fresh)) {
      setPreview(null);
      setError(describeExit(fresh));
      return;
    }
    setPreview(fresh.value);
    setError(
      "These prices have changed since your preview, so nothing was changed now. Your change may already have gone on, or a colleague made one: look at Changes below. The preview now starts from today's prices.",
    );
  };

  const runApply = async () => {
    const payload = input();
    if (typeof payload === "string") return setError(payload);
    if (reason.trim() === "") return setError("Give the reason for the change.");
    setPending(true);
    setError(null);
    const exit = await applyCall({
      payload: {
        ...payload,
        reason: reason.trim(),
        ...(startsOn === "" ? {} : { effectiveDate: startsOn as IsoDate }),
        seen: (preview?.lines ?? []).map(({ supplierMaterialId, oldBands }) => ({
          supplierMaterialId,
          oldBands,
        })),
      },
      reactivityKeys: supplierPriceKeys,
    });
    const refused = Exit.isFailure(exit)
      ? Option.getOrUndefined(Cause.findErrorOption(exit.cause))
      : undefined;
    const moved = refused?._tag === "InvalidState";
    if (moved) await previewAgain(payload);
    setPending(false);
    if (moved) return;
    if (Exit.isFailure(exit)) return setError(describeExit(exit) ?? NO_ANSWER);
    toast.success(
      exit.value.appliedAt === null
        ? `The change for ${exit.value.supplierName} waits for ${formatDate(exit.value.effectiveDate)}`
        : `Changed ${gradesCount(exit.value.materials)} for ${exit.value.supplierName}`,
    );
    setPreview(null);
    setReason("");
    setStartsOn("");
    setValue("");
    void navigate({ search: (prev) => ({ ...prev, change: exit.value.id }), replace: true });
  };

  return (
    <Section title="New change">
      <div {...longForm} className="grid gap-5">
        <div className="flex flex-wrap items-end gap-4">
          <SelectFilter
            label="Supplier"
            value={search.supplier}
            allLabel="Choose a supplier"
            options={suppliers.map((s) => [s.code, `${s.name} (${s.code})`] as const)}
            onChange={(supplier) => {
              changed();
              void navigate({ search: (prev) => ({ ...prev, supplier }), replace: true });
            }}
          />
          <SelectFilter
            label="Change"
            value={method}
            options={METHODS}
            allLabel="By a %"
            onChange={(next) => {
              setMethod(next ?? "pct");
              changed();
            }}
          />
          <Labelled tight id="price-change-value" label={method === "pct" ? "%" : "Per MSF"}>
            <PriceInput
              twin={method === "pct" ? null : cadTwin(currency)}
              id="price-change-value"
              className="w-28"
              inputMode="decimal"
              value={value}
              placeholder={method === "pct" ? "5 or -2.5" : "3.50"}
              onChange={(e) => {
                setValue(e.target.value);
                changed();
              }}
            />
          </Labelled>
          <SelectFilter
            label="Rounding"
            value={rounding}
            options={ROUNDING}
            allLabel="No rounding"
            onChange={(next) => {
              setRounding(next ?? "none");
              changed();
            }}
          />
          <LabelledInput
            tight
            id="price-change-grades"
            label="Grades containing"
            inputClass="w-40"
            value={gradeFilter}
            placeholder="Every grade"
            onValue={(grades) => {
              setGradeFilter(grades);
              changed();
            }}
          />
          <Button data-save onClick={() => void runPreview()} disabled={pending}>
            {pending && !preview ? "Checking…" : "Preview"}
          </Button>
        </div>

        {preview && (
          <div className="grid gap-4">
            <p className="text-sm" aria-live="polite">
              {preview.lines.length === 0
                ? `No priced grade of ${preview.supplierName} is in the range.`
                : `${gradesCount(preview.lines.length)} of ${preview.supplierName} will change.`}
            </p>
            {preview.lines.length > 0 && (
              <section aria-label="Price changes">
                <DataTable
                  rows={preview.lines}
                  rowKey={(l) => l.supplierMaterialId}
                  columns={[
                    column("Grade", (l: SupplierPriceChangeLine) => l.grade),
                    column("Currency", (l: SupplierPriceChangeLine) => l.currencyCode),
                    {
                      header: "Now (per MSF, by band)",
                      cell: (l) => bandText(l.oldBands, buying(l)),
                    },
                    { header: "New", cell: (l) => bandText(l.newBands, buying(l)) },
                  ]}
                />
              </section>
            )}
            {access.canCall("applySupplierPriceChange") && preview.lines.length > 0 && (
              <div className="flex flex-wrap items-end gap-3">
                <LabelledInput
                  tight
                  id="price-change-reason"
                  label="Reason"
                  className="flex-1"
                  value={reason}
                  maxLength={500}
                  placeholder="Kept with the old and new prices"
                  onValue={setReason}
                />
                <LabelledInput
                  tight
                  id="price-change-starts"
                  label="Starts on"
                  type="date"
                  min={todayIso()}
                  value={startsOn}
                  title="Blank: now"
                  onValue={setStartsOn}
                />
                <Button
                  data-save
                  variant="destructive"
                  disabled={pending}
                  onClick={() => void runApply()}
                >
                  {pending ? "Changing…" : waits ? "Set change" : "Apply change"}
                </Button>
                <p className="text-muted-foreground w-full text-xs">
                  {waits
                    ? `Today's prices stay until ${formatDate(startsOn)}. The change is worked out again on that day, from the prices then.`
                    : "Leave Starts on blank to change the prices now."}
                </p>
              </div>
            )}
          </div>
        )}
        <Refusal message={error} plain />
      </div>
    </Section>
  );
}

function CancelChange({ id, name }: { readonly id: number; readonly name: string }) {
  const cancel = useAtomSet(cancelSupplierPriceChangeMutation, { mode: "promiseExit" });
  const [busy, setBusy] = useState(false);
  return (
    <Button
      variant="outline"
      size="sm"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        const exit = await cancel({ payload: { id }, reactivityKeys: supplierPriceKeys });
        setBusy(false);
        if (Exit.isSuccess(exit)) toast.success(`The change for ${name} won't happen`);
        else toast.error(describeExit(exit) ?? NO_ANSWER);
      }}
    >
      Cancel
    </Button>
  );
}

function PastChanges() {
  const navigate = Route.useNavigate();
  const { buying } = useCadRates();
  const suppliers = AsyncResult.getOrElse(useAtomValue(suppliersAtom), () => []);
  const mayCancel = useAccess().canCall("cancelSupplierPriceChange");
  return (
    <Section title="Changes">
      <QueryView atom={supplierPriceChangesAtom}>
        {(changes) => (
          // The last 200 come: with more there may be, a sort would leave some out.
          <MoreRowsToCome value={changes.length >= 200}>
            <DataTable
              label="Changes"
              rows={changes}
              rowKey={(c) => c.id}
              empty="No supplier price changes yet."
              columns={[
                column("When", (c: SupplierPriceChange) => c.createdAt, dateTime),
                {
                  header: "Starts on",
                  cell: (c) => (
                    <span className="flex items-baseline gap-2">
                      {formatDate(c.effectiveDate)}
                      {c.appliedAt === null && c.problem === "" && (
                        <span className="text-muted-foreground"> (waiting)</span>
                      )}
                      {c.problem !== "" && (
                        <OneLine
                          className="text-critical-ink text-xs"
                          text={`Not made: ${c.problem}`}
                        />
                      )}
                    </span>
                  ),
                  sort: (c) => c.effectiveDate,
                },
                supplierColumn,
                column("Code", (c: SupplierPriceChange) => c.supplierCode, text, { priority: 3 }),
                {
                  header: "Change",
                  cell: (c) =>
                    `${c.value > 0 ? "+" : ""}${
                      c.method === "pct"
                        ? `${c.value}%`
                        : `${formatMoneyIn(c.value, buying(suppliers.find((s) => s.code === c.supplierCode)), price)}/MSF`
                    }`,
                },
                column(
                  "Grades containing",
                  (c: SupplierPriceChange) => c.gradeFilter,
                  (part) => part || "Every grade",
                  {
                    priority: 2,
                  },
                ),
                figures("Grades", (c: SupplierPriceChange) => c.materials),
                reasonColumn,
                column("By", (c: SupplierPriceChange) => c.createdBy, text, { priority: 2 }),
                {
                  header: "",
                  cell: (c) =>
                    c.appliedAt === null ? (
                      mayCancel && <CancelChange id={c.id} name={c.supplierName} />
                    ) : (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          navigate({ search: (prev) => ({ ...prev, change: c.id }), replace: true })
                        }
                      >
                        Show
                      </Button>
                    ),
                  className: "text-right",
                },
              ]}
            />
          </MoreRowsToCome>
        )}
      </QueryView>
    </Section>
  );
}

function PriceHistory() {
  const { buying } = useCadRates();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const query =
    search.change !== undefined
      ? { changeId: search.change }
      : search.supplier
        ? { supplierCode: search.supplier }
        : {};
  return (
    <Section
      title="Price history"
      description={
        search.change !== undefined
          ? "The grades one change moved."
          : search.supplier
            ? "Every price band change for this supplier, by hand or by a change."
            : "Every price band change, by hand on Board grades or by a change."
      }
      actions={
        search.change !== undefined && (
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              navigate({ search: (prev) => ({ ...prev, change: undefined }), replace: true })
            }
          >
            Show all
          </Button>
        )
      }
    >
      <section aria-label="Price history">
        <QueryView atom={supplierPriceHistoryAtom(query)}>
          {(entries) => (
            <MoreRowsToCome value={entries.length >= 500}>
              <DataTable
                rows={entries}
                rowKey={(e) => e.id}
                empty="No price changes recorded yet."
                limit={500}
                columns={[
                  column("When", (e: SupplierPriceHistoryEntry) => e.changedAt, dateTime),
                  column(
                    "Supplier",
                    (e: SupplierPriceHistoryEntry) => e.supplierCode,
                    (code) => <SupplierLink code={code} />,
                  ),
                  column("Grade", (e: SupplierPriceHistoryEntry) => e.grade),
                  { header: "Before", cell: (e) => bandText(e.oldBands, buying(e)) },
                  { header: "After", cell: (e) => bandText(e.newBands, buying(e)) },
                  reasonColumn,
                  column("By", (e: SupplierPriceHistoryEntry) => e.changedBy, text, {
                    priority: 2,
                  }),
                ]}
              />
            </MoreRowsToCome>
          )}
        </QueryView>
      </section>
    </Section>
  );
}
