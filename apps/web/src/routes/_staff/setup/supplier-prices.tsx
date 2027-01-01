import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type {
  IsoDate,
  PriceCurrency,
  PriceIncreaseRounding,
  SupplierPriceBandValue,
  SupplierPriceChangeMethod,
  SupplierPriceChangePreview,
} from "@rl-one/domain";
import { ClientOnly, createFileRoute } from "@tanstack/react-router";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useState } from "react";
import { toast } from "sonner";
import { DataTable } from "@/components/data-table";
import { MoreRowsToCome } from "@/components/data-table/growing";
import { SelectFilter } from "@/components/filters";
import { SupplierLink } from "@/components/links";
import { OneLine } from "@/components/one-line";
import { Page, Section } from "@/components/page";
import { PriceInput } from "@/components/price-input";
import { QueryView } from "@/components/query-view";
import { Refusal } from "@/components/refusal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAccess } from "@/lib/access";
import { useCadRates } from "@/lib/cad-rates";
import { describeExit } from "@/lib/errors";
import { dateTime, formatDate, formatMoneyIn, price, qty, text, todayIso } from "@/lib/format";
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
    if (typeof payload === "string") {
      setError(payload);
      return;
    }
    setPending(true);
    setError(null);
    const exit = await previewCall({ payload });
    setPending(false);
    if (Exit.isFailure(exit)) {
      setError(describeExit(exit) ?? "The server did not answer.");
      return;
    }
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
    if (typeof payload === "string") {
      setError(payload);
      return;
    }
    if (reason.trim() === "") {
      setError("Give the reason for the change.");
      return;
    }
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
    if (refused?._tag === "InvalidState") {
      await previewAgain(payload);
      setPending(false);
      return;
    }
    setPending(false);
    if (Exit.isFailure(exit)) {
      setError(describeExit(exit) ?? "The server did not answer.");
      return;
    }
    toast.success(
      exit.value.appliedAt === null
        ? `The change for ${exit.value.supplierName} waits for ${formatDate(exit.value.effectiveDate)}`
        : `Changed ${exit.value.materials} grade${exit.value.materials === 1 ? "" : "s"} for ${exit.value.supplierName}`,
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
          <div className="grid gap-1.5">
            <Label htmlFor="price-change-value">{method === "pct" ? "%" : "Per MSF"}</Label>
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
          </div>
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
          <div className="grid gap-1.5">
            <Label htmlFor="price-change-grades">Grades containing</Label>
            <Input
              id="price-change-grades"
              className="w-40"
              value={gradeFilter}
              placeholder="Every grade"
              onChange={(e) => {
                setGradeFilter(e.target.value);
                changed();
              }}
            />
          </div>
          <Button data-save onClick={() => void runPreview()} disabled={pending}>
            {pending && !preview ? "Checking…" : "Preview"}
          </Button>
        </div>

        {preview && (
          <div className="grid gap-4">
            <p className="text-sm" aria-live="polite">
              {preview.lines.length === 0
                ? `No priced grade of ${preview.supplierName} is in the range.`
                : `${preview.lines.length} grade${preview.lines.length === 1 ? "" : "s"} of ${preview.supplierName} will change.`}
            </p>
            {preview.lines.length > 0 && (
              <section aria-label="Price changes">
                <DataTable
                  rows={preview.lines}
                  rowKey={(l) => l.supplierMaterialId}
                  columns={[
                    { header: "Grade", cell: (l) => l.grade, sort: (l) => l.grade },
                    {
                      header: "Currency",
                      cell: (l) => l.currencyCode,
                      sort: (l) => l.currencyCode,
                    },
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
                <div className="grid flex-1 gap-1.5">
                  <Label htmlFor="price-change-reason">Reason</Label>
                  <Input
                    id="price-change-reason"
                    value={reason}
                    maxLength={500}
                    placeholder="Kept with the old and new prices"
                    onChange={(e) => setReason(e.target.value)}
                  />
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="price-change-starts">Starts on</Label>
                  <Input
                    id="price-change-starts"
                    type="date"
                    min={todayIso()}
                    value={startsOn}
                    title="Blank: now"
                    onChange={(e) => setStartsOn(e.target.value)}
                  />
                </div>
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

/** Takes back a change that has not started. */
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
        else toast.error(describeExit(exit) ?? "The server did not answer.");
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
                {
                  header: "When",
                  cell: (c) => dateTime(c.createdAt),
                  sort: (c) => c.createdAt,
                },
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
                {
                  header: "Supplier",
                  cell: (c) => (
                    <OneLine text={c.supplierName}>
                      <SupplierLink code={c.supplierCode}>{c.supplierName}</SupplierLink>
                    </OneLine>
                  ),
                  sort: (c) => c.supplierName,
                },
                {
                  header: "Code",
                  cell: (c) => c.supplierCode,
                  sort: (c) => c.supplierCode,
                  priority: 3,
                },
                {
                  header: "Change",
                  cell: (c) =>
                    c.method === "pct"
                      ? `${c.value > 0 ? "+" : ""}${c.value}%`
                      : `${c.value > 0 ? "+" : ""}${formatMoneyIn(c.value, buying(suppliers.find((s) => s.code === c.supplierCode)), price)}/MSF`,
                },
                {
                  header: "Grades containing",
                  cell: (c) => c.gradeFilter || "Every grade",
                  sort: (c) => c.gradeFilter,
                  priority: 2,
                },
                {
                  header: "Grades",
                  cell: (c) => qty(c.materials),
                  sort: (c) => c.materials,
                  numeric: true,
                },
                {
                  header: "Reason",
                  cell: (c) => <OneLine className="max-w-64">{c.reason}</OneLine>,
                  sort: (c) => c.reason,
                },
                {
                  header: "By",
                  cell: (c) => text(c.createdBy),
                  sort: (c) => c.createdBy,
                  priority: 2,
                },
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
                  {
                    header: "When",
                    cell: (e) => dateTime(e.changedAt),
                    sort: (e) => e.changedAt,
                  },
                  {
                    header: "Supplier",
                    cell: (e) => <SupplierLink code={e.supplierCode} />,
                    sort: (e) => e.supplierCode,
                  },
                  { header: "Grade", cell: (e) => e.grade, sort: (e) => e.grade },
                  { header: "Before", cell: (e) => bandText(e.oldBands, buying(e)) },
                  { header: "After", cell: (e) => bandText(e.newBands, buying(e)) },
                  {
                    header: "Reason",
                    cell: (e) => <OneLine className="max-w-64">{e.reason}</OneLine>,
                    sort: (e) => e.reason,
                  },
                  {
                    header: "By",
                    cell: (e) => text(e.changedBy),
                    sort: (e) => e.changedBy,
                    priority: 2,
                  },
                ]}
              />
            </MoreRowsToCome>
          )}
        </QueryView>
      </section>
    </Section>
  );
}
