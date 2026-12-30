import { useAtomSet } from "@effect/atom-react";
import type { DeliveryPostCode } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import { PlusIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmButton } from "@/components/confirm";
import { type Column, DataTable } from "@/components/data-table";
import {
  FreightSettingsForm,
  POST_CODE_COLOURS,
  PostCodeDialog,
} from "@/components/freight/freight-setup";
import { OneLine } from "@/components/one-line";
import { Page, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { money, text } from "@/lib/format";
import {
  deleteDeliveryPostCodeMutation,
  deliveryPostCodesAtom,
  freightKey,
  freightSettingsAtom,
} from "@/rpc/freight";

export const Route = createFileRoute("/_staff/setup/freight")({
  component: FreightSetupPage,
});

/**
 * Setup > Freight: how freight is worked out for a despatch (off until the owner picks a
 * method), the default delivery costs (PCKm019) and the post codes mapped to zones (PCKm020).
 * Delivery code and zone prices are kept on Setup > Codes.
 */
function FreightSetupPage() {
  const { can, canCall } = useAccess();
  const canEdit = canCall("updateFreightSettings");
  const prices = can("prices.view");
  const [target, setTarget] = useState<
    { readonly kind: "new" } | { readonly kind: "edit"; readonly row: DeliveryPostCode } | null
  >(null);
  const remove = useAtomSet(deleteDeliveryPostCodeMutation, { mode: "promiseExit" });

  const columns: Array<Column<DeliveryPostCode>> = [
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
    {
      header: "Zone",
      cell: (p) => <span className="font-mono">{p.zoneCode}</span>,
      sort: (p) => p.zoneCode,
    },
    {
      header: "Zone name",
      cell: (p) => <OneLine>{p.zoneDescription}</OneLine>,
      sort: (p) => p.zoneDescription,
      priority: 2,
    },
    ...(prices
      ? [
          {
            header: "Own price",
            cell: (p: DeliveryPostCode) =>
              p.price === null ? "Zone's" : `${money(p.price)} / ${p.priceUnit}`,
            sort: (p: DeliveryPostCode) => p.price,
            numeric: true,
          },
        ]
      : []),
    {
      header: "Colour",
      cell: (p) => text(p.colour && POST_CODE_COLOURS[p.colour]),
      sort: (p) => p.colour && POST_CODE_COLOURS[p.colour],
      priority: 3,
    },
  ];
  if (canEdit) {
    columns.push({
      header: "",
      cell: (p) => (
        <div className="flex justify-end gap-2">
          <Button
            variant="outline"
            size="sm"
            aria-label={`Edit ${p.postcode}`}
            onClick={() => setTarget({ kind: "edit", row: p })}
          >
            Edit
          </Button>
          <ConfirmButton
            variant="ghost"
            size="sm"
            aria-label={`Delete ${p.postcode}`}
            title={`Delete post code ${p.postcode}?`}
            description="Addresses in it no longer belong to a delivery zone."
            confirmLabel="Delete post code"
            onConfirm={async () => {
              const exit = await remove({
                payload: { postcode: p.postcode },
                reactivityKeys: [freightKey],
              });
              if (Exit.isSuccess(exit)) toast.success(`Post code ${p.postcode} deleted`);
              return exit;
            }}
          >
            Delete
          </ConfirmButton>
        </div>
      ),
    });
  }

  return (
    <Page
      title="Freight"
      history="freight"
      description="How freight is added to a shipment and its invoice, the default delivery costs and which zone each post code is in. Delivery code and zone prices are on Setup › Codes."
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
      <Section
        title="Delivery post codes"
        actions={
          canEdit && (
            <Button size="sm" className="h-8" onClick={() => setTarget({ kind: "new" })}>
              <PlusIcon />
              New post code
            </Button>
          )
        }
      >
        <QueryView atom={deliveryPostCodesAtom}>
          {(rows) => (
            <DataTable
              rows={rows}
              columns={columns}
              rowKey={(p) => p.postcode}
              onRowClick={canEdit ? (row) => setTarget({ kind: "edit", row }) : undefined}
              empty="No post codes yet."
            />
          )}
        </QueryView>
      </Section>
    </Page>
  );
}
