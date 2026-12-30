import { useAtomValue } from "@effect/atom-react";
import {
  type CustomerCode,
  FREIGHT_SERVICE_LABELS,
  FREIGHT_SERVICES,
  type FreightRateCard,
  freightZoneText,
} from "@rl-one/domain";
import {
  type BaseInputs,
  type CalcResult,
  intText,
  type QuoteZoneFreight,
  typedFreight,
  unitPriceText,
} from "@rl-one/domain/quoting";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Button } from "@/components/ui/button";
import { formatMoney } from "@/lib/format";
import { freightRateCardAtom, proposeFreightAtom } from "@/rpc/freight";
import { FieldGrid, QuoteForm, QuoteHint, QuoteSection, SelectInput } from "../fields";

const NONE = "";

interface Fields {
  readonly inputs: BaseInputs;
  readonly onChange: (next: BaseInputs) => void;
  readonly result: CalcResult;
  readonly customerCode: string | null;
  /** Where the quote ships; null for the customer's default delivery address. */
  readonly shipToAddressId: number | null;
  readonly readOnly: boolean;
}

/** A zone of the card as a quote keeps it, with its rates as they are now. */
const fromCard = (
  card: FreightRateCard,
  zoneCode: string,
  service: QuoteZoneFreight["service"],
): QuoteZoneFreight | null => {
  const zone = card.zones.find((z) => z.zoneCode === zoneCode);
  if (!zone) return null;
  const { cities: _, ...rates } = zone;
  return { ...rates, service, fuelPct: card.fuelPct };
};

const samePrices = (a: QuoteZoneFreight, b: QuoteZoneFreight) =>
  a.ratePer === b.ratePer &&
  a.minimum === b.minimum &&
  a.fuelPct === b.fuelPct &&
  a.rates.length === b.rates.length &&
  a.rates.every((r, i) => {
    const o = b.rates[i];
    return (
      o !== undefined &&
      r.fromPallets === o.fromPallets &&
      r.standard === o.standard &&
      r.heavy === o.heavy &&
      r.rush === o.rush
    );
  });

/**
 * Freight from the zone rate card on any quote type (docs/quoting.md, "Freight from the rate
 * card"): the zone picked gives each quantity its delivered price. Shown once the card has a
 * zone, or the quote keeps one.
 */
export function ZoneFreightFields(props: Fields) {
  const card = useAtomValue(freightRateCardAtom);
  if (!AsyncResult.isSuccess(card)) return null;
  if (card.value.zones.length === 0 && !props.inputs.zoneFreight) return null;
  return <ZoneFreight {...props} card={card.value} />;
}

function ZoneFreight({
  inputs,
  onChange,
  result,
  customerCode,
  shipToAddressId,
  readOnly,
  card,
}: Fields & { readonly card: FreightRateCard }) {
  const { zoneFreight: picked, ...rest } = inputs;
  const pick = (zone: QuoteZoneFreight | null) =>
    onChange(zone === null ? rest : { ...rest, zoneFreight: zone });
  const service = picked?.service ?? "standard";
  const now = picked ? fromCard(card, picked.zoneCode, service) : null;
  const priced = result.columns.filter((c) => typeof c.values.zoneFreight === "number");
  return (
    <QuoteForm readOnly={readOnly}>
      <QuoteSection
        title="Freight from the rate card"
        help={
          <p>
            The zone&apos;s rates (Setup › Freight) on each quantity&apos;s pallets give a delivered
            price beside the unit price, which never changes. Freight typed on the quote is used
            instead. The quote keeps the rates it was given.
          </p>
        }
      >
        <FieldGrid cols={3}>
          <SelectInput
            label="Freight zone"
            value={picked?.zoneCode ?? NONE}
            options={[
              { value: NONE, label: "No zone" },
              ...(picked && !now
                ? [{ value: picked.zoneCode, label: freightZoneText(picked) }]
                : []),
              ...card.zones.map((z) => ({ value: z.zoneCode, label: freightZoneText(z) })),
            ]}
            onChange={(code) => pick(code === NONE ? null : fromCard(card, code, service))}
          />
          {picked && (
            <SelectInput
              label="Freight service"
              value={service}
              options={FREIGHT_SERVICES.map((s) => ({
                value: s,
                label: FREIGHT_SERVICE_LABELS[s],
              }))}
              onChange={(s) => pick({ ...picked, service: s })}
            />
          )}
        </FieldGrid>
        {!readOnly && customerCode !== null && (
          <ShipToZone
            customerCode={customerCode}
            shipToAddressId={shipToAddressId}
            card={card}
            picked={picked?.zoneCode ?? null}
            onPick={(code) => pick(fromCard(card, code, service))}
          />
        )}
        {!readOnly && picked && now && !samePrices(picked, now) && (
          <QuoteHint>
            {freightZoneText(picked)} has new rates since it was picked.{" "}
            <Button
              type="button"
              variant="link"
              size="xs"
              className="h-auto p-0 text-xs"
              onClick={() => pick(now)}
            >
              Use today&apos;s rates
            </Button>
          </QuoteHint>
        )}
        {picked && typedFreight(result) && (
          <QuoteHint>The freight typed on this quote is used, not the zone&apos;s.</QuoteHint>
        )}
        {priced.length > 0 && (
          <p className="flex flex-wrap gap-x-3 text-xs" data-testid="zone-freight">
            {priced.map((c) => (
              <span key={c.key} className="whitespace-nowrap">
                <span className="text-muted-foreground">{intText(c.qty)}:</span>{" "}
                {formatMoney(Number(c.values.zoneFreight))},{" "}
                {unitPriceText(Number(c.values.freightPc))} each
              </span>
            ))}
          </p>
        )}
      </QuoteSection>
    </QuoteForm>
  );
}

/** The zone the quote's ship-to is in, offered while another or none is picked. */
function ShipToZone({
  customerCode,
  shipToAddressId,
  card,
  picked,
  onPick,
}: {
  readonly customerCode: string;
  readonly shipToAddressId: number | null;
  readonly card: FreightRateCard;
  readonly picked: string | null;
  readonly onPick: (zoneCode: string) => void;
}) {
  const result = useAtomValue(
    proposeFreightAtom({
      customerCode: customerCode as CustomerCode,
      ...(shipToAddressId === null ? {} : { deliveryAddressId: shipToAddressId }),
    }),
  );
  if (!AsyncResult.isSuccess(result)) return null;
  const { zoneCode, reason } = result.value;
  if (zoneCode === null) return <QuoteHint>{reason}</QuoteHint>;
  const zone = card.zones.find((z) => z.zoneCode === zoneCode);
  if (!zone || zoneCode === picked) return null;
  return (
    <QuoteHint>
      The ship-to is in {freightZoneText(zone)}.{" "}
      <Button
        type="button"
        variant="link"
        size="xs"
        className="h-auto p-0 text-xs"
        onClick={() => onPick(zoneCode)}
      >
        Use this zone
      </Button>
    </QuoteHint>
  );
}
