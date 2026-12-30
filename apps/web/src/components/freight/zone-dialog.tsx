import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { FreightZone, FreightZoneBand } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { PlusIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { useDirtyDialog } from "@/components/confirm";
import { useAppForm, useFormDirty } from "@/components/form";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { describeExit } from "@/lib/errors";
import { freightKey, saveFreightZoneMutation, zoneCodesAtom } from "@/rpc/freight";

/** `new`, or the zone to change; null when closed. */
export type ZoneTarget =
  | { readonly kind: "new" }
  | { readonly kind: "edit"; readonly row: FreightZone }
  | null;

/** Put a zone on the freight rate card, or change its rates and cities. */
export function FreightZoneDialog({
  target,
  taken,
  onOpenChange,
}: {
  readonly target: ZoneTarget;
  /** Zones already on the card. */
  readonly taken: ReadonlyArray<string>;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={target !== null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>
            {target?.kind === "edit" ? `Freight zone ${target.row.zoneCode}` : "New freight zone"}
          </DialogTitle>
          <DialogDescription>
            What a delivery to the zone costs, in Canadian dollars. A service left blank is not
            offered.
          </DialogDescription>
        </DialogHeader>
        {target && (
          <ZoneForm
            row={target.kind === "edit" ? target.row : null}
            taken={taken}
            onDone={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

const RATES = ["fromPallets", "standard", "heavy", "rush"] as const;
type BandText = { readonly key: number } & Readonly<Record<(typeof RATES)[number], string>>;
const RATE_LABELS: Record<(typeof RATES)[number], string> = {
  fromPallets: "From pallets",
  standard: "Standard",
  heavy: "Heavy",
  rush: "Rush",
};

let nextKey = 0;
const shown = (v: number | null) => (v === null ? "" : String(v));
const bandText = (b: FreightZoneBand): BandText => ({
  key: nextKey++,
  fromPallets: String(b.fromPallets),
  standard: shown(b.standard),
  heavy: shown(b.heavy),
  rush: shown(b.rush),
});
const newBand = (): BandText => ({
  key: nextKey++,
  fromPallets: "",
  standard: "",
  heavy: "",
  rush: "",
});

/** The rows as they are saved, or what is wrong with them. */
const readBands = (rows: ReadonlyArray<BandText>): ReadonlyArray<FreightZoneBand> | string => {
  const out: Array<FreightZoneBand> = [];
  for (const row of rows) {
    const from = Number(row.fromPallets);
    if (!Number.isInteger(from) || from < 1) return "Say how many pallets each row starts at";
    const rate = (text: string) => (text.trim() === "" ? null : Number(text));
    const band = {
      fromPallets: from,
      standard: rate(row.standard),
      heavy: rate(row.heavy),
      rush: rate(row.rush),
    };
    const rates = [band.standard, band.heavy, band.rush];
    if (rates.some((r) => r !== null && !(r >= 0))) return "Enter each rate as a number";
    if (rates.every((r) => r === null)) return "Give each row at least one rate";
    out.push(band);
  }
  return out;
};

function ZoneForm({
  row,
  taken,
  onDone,
}: {
  readonly row: FreightZone | null;
  readonly taken: ReadonlyArray<string>;
  readonly onDone: () => void;
}) {
  const save = useAtomSet(saveFreightZoneMutation, { mode: "promiseExit" });
  const zones = AsyncResult.getOrElse(useAtomValue(zoneCodesAtom), () => []);
  const [error, setError] = useState<string | null>(null);
  const [opened] = useState(() =>
    row === null ? [{ ...newBand(), fromPallets: "1" }] : row.rates.map(bandText),
  );
  const [bands, setBands] = useState<ReadonlyArray<BandText>>(opened);
  const form = useAppForm({
    defaultValues: {
      zoneCode: row?.zoneCode ?? "",
      ratePer: (row?.ratePer ?? "pallet") as string,
      minimum: row?.minimum || (undefined as number | undefined),
      cities: row?.cities.join(", ") ?? "",
    },
    onSubmit: async ({ value }) => {
      setError(null);
      if (value.zoneCode === "") return setError("Pick the zone");
      const rates = readBands(bands);
      if (typeof rates === "string") return setError(rates);
      if (rates.length === 0) return setError("Add a row of rates");
      const exit = await save({
        payload: {
          zoneCode: value.zoneCode,
          ratePer: value.ratePer === "trip" ? "trip" : "pallet",
          minimum: Math.max(0, value.minimum ?? 0),
          cities: value.cities
            .split(/[,\n]/)
            .map((c) => c.trim())
            .filter(Boolean),
          rates,
        },
        reactivityKeys: [freightKey],
      });
      if (Exit.isSuccess(exit)) {
        toast.success(`Freight zone ${exit.value.zoneCode} saved`);
        onDone();
      } else setError(describeExit(exit));
    },
  });
  const formDirty = useFormDirty(form);
  useDirtyDialog(formDirty || bands !== opened);
  const setBand = (key: number, patch: Partial<BandText>) =>
    setBands((now) => now.map((b) => (b.key === key ? { ...b, ...patch } : b)));
  return (
    <form
      noValidate
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit();
      }}
    >
      <div className="grid gap-4 sm:grid-cols-3">
        <form.AppField name="zoneCode">
          {(f) => (
            <f.SelectField
              label="Zone"
              placeholder="Pick a zone"
              disabled={row !== null}
              description="Zones are kept on Setup › Codes."
              options={zones
                .filter((z) =>
                  row === null ? z.active && !taken.includes(z.code) : z.code === row.zoneCode,
                )
                .map((z) => ({ value: z.code, label: `${z.code} · ${z.description}` }))}
            />
          )}
        </form.AppField>
        <form.AppField name="ratePer">
          {(f) => (
            <f.SelectField
              label="Rates are per"
              options={[
                { value: "pallet", label: "Pallet" },
                { value: "trip", label: "Trip" },
              ]}
            />
          )}
        </form.AppField>
        <form.AppField name="minimum">
          {(f) => <f.NumberField label="Minimum" placeholder="None" min={0} step="0.01" />}
        </form.AppField>
      </div>
      <div className="grid gap-2">
        <div className="text-muted-foreground grid grid-cols-[repeat(4,minmax(0,1fr))_2rem] gap-2 text-xs font-medium">
          {RATES.map((r) => (
            <span key={r}>{RATE_LABELS[r]}</span>
          ))}
        </div>
        {bands.map((band, i) => (
          <div key={band.key} className="grid grid-cols-[repeat(4,minmax(0,1fr))_2rem] gap-2">
            {RATES.map((r) => (
              <Input
                key={r}
                aria-label={`${RATE_LABELS[r]}, row ${i + 1}`}
                inputMode="decimal"
                autoComplete="off"
                className="text-right tabular"
                value={band[r]}
                onChange={(e) => setBand(band.key, { [r]: e.target.value })}
              />
            ))}
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              aria-label={`Remove row ${i + 1}`}
              disabled={bands.length === 1}
              onClick={() => setBands((now) => now.filter((b) => b.key !== band.key))}
            >
              <Trash2Icon />
            </Button>
          </div>
        ))}
        <div>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => setBands((now) => [...now, newBand()])}
          >
            <PlusIcon />
            Add row
          </Button>
        </div>
      </div>
      <form.AppField name="cities">
        {(f) => (
          <f.TextareaField
            label="Cities"
            description="With commas between them. Used when no delivery post code below covers the address."
          />
        )}
      </form.AppField>
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
      <DialogFooter>
        <form.AppForm>
          <form.SubmitButton>Save freight zone</form.SubmitButton>
        </form.AppForm>
      </DialogFooter>
    </form>
  );
}
