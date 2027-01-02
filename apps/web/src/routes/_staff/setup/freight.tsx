import { type DeliveryPostCode, type FreightZone, unitPer } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { ConfirmButton } from "@/components/confirm";
import { type Column, DataTable } from "@/components/data-table";
import { FreightSettingsForm, POST_CODE_COLOURS } from "@/components/freight/freight-setup";
import { PostCodeDialog } from "@/components/freight/post-code-dialog";
import type { ZoneTarget } from "@/components/freight/zone-dialog";
import { OneLine } from "@/components/one-line";
import { Page, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import {
  AddButton,
  buttonsColumn,
  column,
  EditButton,
  figures,
  ListOf,
  mono,
  oneLine,
  useConfirmed,
} from "@/components/setup/setup-parts";
import { useAccess } from "@/lib/access";
import { money, text } from "@/lib/format";
import { openedLater } from "@/lib/preloadable";
import {
  deleteDeliveryPostCodeMutation,
  deleteFreightZoneMutation,
  deliveryPostCodesAtom,
  freightKey,
  freightRateCardAtom,
  freightSettingsAtom,
} from "@/rpc/freight";

const FreightZoneDialog = openedLater(() =>
  import("@/components/freight/zone-dialog").then((m) => m.FreightZoneDialog),
);

export const Route = createFileRoute("/_staff/setup/freight")({
  component: FreightSetupPage,
});

/**
 * How freight is worked out (off until the owner picks a method), the default delivery costs
 * (PCKm019) and the post codes' zones (PCKm020).
 */
function FreightSetupPage() {
  const { can, canCall } = useAccess();
  const canEdit = canCall("updateFreightSettings");
  const prices = can("prices.view");
  const [target, setTarget] = useState<
    { readonly kind: "new" } | { readonly kind: "edit"; readonly row: DeliveryPostCode } | null
  >(null);
  const [zoneTarget, setZoneTarget] = useState<ZoneTarget>(null);
  const edit = (row: DeliveryPostCode) => setTarget({ kind: "edit", row });
  const editZone = (row: FreightZone) => setZoneTarget({ kind: "edit", row });
  const removeZone = useConfirmed(deleteFreightZoneMutation, [freightKey]);
  const remove = useConfirmed(deleteDeliveryPostCodeMutation, [freightKey]);

  const columns: ReadonlyArray<Column<DeliveryPostCode>> = [
    {
      header: "Post code",
      cell: (p) => (
        <span className="font-mono">
          {p.postcode}
          {p.allCodes ? "…" : ""}
        </span>
      ),
      sort: (p) => p.postcode,
    },
    {
      header: "Covers",
      cell: (p) => (p.allCodes ? "Every code starting with it" : "This code"),
      sort: (p) => (p.allCodes ? 0 : 1),
    },
    column("Zone", (p) => p.zoneCode, mono),
    column("Zone name", (p) => p.zoneDescription, oneLine, { priority: 2 }),
    ...(prices ? [ownPrice] : []),
    column("Colour", (p) => p.colour && POST_CODE_COLOURS[p.colour], text, { priority: 3 }),
    ...buttonsColumn<DeliveryPostCode>(canEdit, (p) => (
      <>
        <EditButton of={p.postcode} onClick={() => edit(p)} />
        <ConfirmButton
          variant="ghost"
          size="sm"
          aria-label={`Delete ${p.postcode}`}
          title={`Delete post code ${p.postcode}?`}
          description="Addresses in it no longer belong to a delivery zone."
          confirmLabel="Delete post code"
          onConfirm={() => remove({ postcode: p.postcode }, `Post code ${p.postcode} deleted`)}
        >
          Delete
        </ConfirmButton>
      </>
    )),
  ];

  const zoneColumns: ReadonlyArray<Column<FreightZone>> = [
    column("Zone", (z) => z.zoneCode, mono),
    column("Zone name", (z) => z.zoneName, oneLine),
    {
      header: "Standard rates",
      cell: (z) => <OneLine>{standardRates(z)}</OneLine>,
      sort: (z) => z.rates[0]?.standard,
    },
    figures(
      "Minimum",
      (z) => z.minimum,
      (minimum) => (minimum > 0 ? money(minimum) : "—"),
    ),
    {
      header: "Cities",
      cell: (z) => <OneLine>{z.cities.join(", ")}</OneLine>,
      sort: (z) => z.cities[0],
      priority: 2,
    },
    ...buttonsColumn<FreightZone>(canEdit, (z) => (
      <>
        <EditButton of={`zone ${z.zoneCode}`} onClick={() => editZone(z)} />
        <ConfirmButton
          variant="ghost"
          size="sm"
          aria-label={`Remove zone ${z.zoneCode}`}
          title={`Take zone ${z.zoneCode} off the rate card?`}
          description="No freight is worked out for it any more. Quotes already priced keep its rates."
          confirmLabel="Remove zone"
          onConfirm={() =>
            removeZone({ zoneCode: z.zoneCode }, `Freight zone ${z.zoneCode} removed`)
          }
        >
          Remove
        </ConfirmButton>
      </>
    )),
  ];

  return (
    <Page
      title="Freight"
      history="freight"
      description="How freight is added to a shipment and its invoice, what a delivery to each zone costs, and which zone each post code is in. Delivery code and zone prices are on Setup › Codes."
    >
      <PostCodeDialog
        target={target}
        prices={prices}
        onOpenChange={(open) => !open && setTarget(null)}
      />
      <Section title="Freight on shipments">
        <QueryView atom={freightSettingsAtom}>
          {(settings) => (
            <FreightSettingsForm settings={settings} canEdit={canEdit} prices={prices} />
          )}
        </QueryView>
      </Section>
      {prices && (
        <QueryView atom={freightRateCardAtom}>
          {(card) => (
            <Section
              title="Freight rate card"
              actions={
                canEdit && (
                  <AddButton onClick={() => setZoneTarget({ kind: "new" })}>
                    New freight zone
                  </AddButton>
                )
              }
            >
              <FreightZoneDialog
                target={zoneTarget}
                taken={card.zones.map((z) => z.zoneCode)}
                onOpenChange={(open) => !open && setZoneTarget(null)}
              />
              <DataTable
                rows={card.zones}
                columns={zoneColumns}
                rowKey={(z) => z.zoneCode}
                onRowClick={canEdit ? editZone : undefined}
                empty="No zones on the rate card yet, so no freight is proposed on quotes or orders."
              />
            </Section>
          )}
        </QueryView>
      )}
      <Section
        title="Delivery post codes"
        actions={
          canEdit && <AddButton onClick={() => setTarget({ kind: "new" })}>New post code</AddButton>
        }
      >
        <ListOf
          atom={deliveryPostCodesAtom}
          columns={columns}
          rowKey={(p) => p.postcode}
          onEdit={canEdit && edit}
          empty="No post codes yet."
        />
      </Section>
    </Page>
  );
}

const ownPrice: Column<DeliveryPostCode> = {
  header: "Own price",
  cell: (p) =>
    p.price === null
      ? "Zone's"
      : `${money(p.price)} ${p.priceUnit === null ? "" : unitPer(p.priceUnit)}`.trim(),
  sort: (p) => p.price,
  numeric: true,
};

/** "1+ 45.00, 4+ 38.00 a pallet": the standard rates by pallets. */
const standardRates = (z: FreightZone) => {
  const rates = z.rates.flatMap((r) =>
    r.standard === null ? [] : [`${r.fromPallets}+ ${money(r.standard)}`],
  );
  return rates.length === 0 ? "None" : `${rates.join(", ")} a ${z.ratePer}`;
};
