import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { CsvFile, MarketingAccountType, SpecStatus } from "@rl-one/domain";
import { ClientOnly, createFileRoute } from "@tanstack/react-router";
import type * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { DownloadIcon, FileSpreadsheetIcon } from "lucide-react";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { CustomerFilter } from "@/components/account-filter";
import { EmptyMessage, Page, PageHeader, Panel } from "@/components/app/page";
import { CheckboxFilter, FilterBar, SelectFilter } from "@/components/filters";
import { accountCode } from "@/components/report/stock-filters";
import { specStatusLabel } from "@/components/specs/spec-format";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { downloadCsv } from "@/lib/csv";
import {
  exportCustomerContactsLookup,
  exportMarketingContactsLookup,
  exportSpecificationsLookup,
  exportSupplierContactsLookup,
  sectorChoicesAtom,
} from "@/rpc/special-exports";

export const Route = createFileRoute("/_staff/reports/exports")({
  component: ExportsPage,
});

/**
 * OrderlineBOX's Special Routines exports (PCKs011, SOPs016, PCKs023, PCKs027), each a CSV
 * file Excel opens. A user sees the exports of the lists they can open; the customer contact
 * exports also need contact details (`contacts.view`).
 */
function ExportsPage() {
  const { canCall, can } = useAccess();
  const contacts = can("contacts.view");
  const panels = [
    canCall("exportSpecifications") && <SpecificationsExport key="specs" />,
    canCall("exportCustomerContacts") && contacts && <CustomerContactsExport key="customers" />,
    canCall("exportMarketingContacts") && contacts && <MarketingExport key="marketing" />,
    canCall("exportSupplierContacts") && <SupplierContactsExport key="suppliers" />,
  ].filter(Boolean);
  return (
    <Page width="narrow">
      <PageHeader
        title="Exports"
        description="Items and contact lists as CSV files that open in Excel. Every list also has its own Export CSV button."
      />
      <ClientOnly>
        {panels.length > 0 ? (
          panels
        ) : (
          <Panel>
            <EmptyMessage
              icon={FileSpreadsheetIcon}
              title="Nothing to export"
              description="You can't open any of the lists these exports come from."
            />
          </Panel>
        )}
      </ClientOnly>
    </Page>
  );
}

/** Runs an export and saves the file it returns, saying how many rows it held. */
function useDownload<P>(run: (payload: P) => Promise<Exit.Exit<CsvFile, unknown>>) {
  const [busy, setBusy] = useState(false);
  const download = async (payload: P) => {
    setBusy(true);
    const exit = await run(payload);
    setBusy(false);
    if (exit._tag === "Failure") {
      toast.error("Couldn't export the list", { description: "Try again in a moment." });
      return;
    }
    const file = exit.value;
    downloadCsv(file.filename, file.csv);
    toast.success(`Exported ${file.rows.toLocaleString()} ${file.rows === 1 ? "row" : "rows"}`);
  };
  return { busy, download };
}

function ExportPanel({
  title,
  description,
  busy,
  onDownload,
  children,
}: {
  readonly title: string;
  readonly description: string;
  readonly busy: boolean;
  readonly onDownload: () => void;
  readonly children?: ReactNode;
}) {
  return (
    <Panel
      title={title}
      description={description}
      action={
        <Button size="sm" onClick={onDownload} disabled={busy} aria-label={`Download ${title}`}>
          <DownloadIcon />
          {busy ? "Exporting…" : "Download CSV"}
        </Button>
      }
    >
      {children ?? null}
    </Panel>
  );
}

const statuses = (Object.keys(specStatusLabel) as Array<SpecStatus>).map(
  (s) => [s, specStatusLabel[s]] as const,
);

function SpecificationsExport() {
  const run = useAtomSet(exportSpecificationsLookup, { mode: "promiseExit" });
  const { busy, download } = useDownload(run);
  const [customer, setCustomer] = useState<string | undefined>();
  const [status, setStatus] = useState<SpecStatus | undefined>();
  const code = accountCode(customer);
  return (
    <ExportPanel
      title="Items"
      description="Each current item's latest version, one row per quantity break, with its sizes, board, print and price."
      busy={busy}
      onDownload={() =>
        download({
          payload: { ...(code ? { customerCode: code } : {}), ...(status ? { status } : {}) },
        })
      }
    >
      <FilterBar frozen={false}>
        <CustomerFilter value={customer} onChange={setCustomer} />
        <SelectFilter label="Status" value={status} options={statuses} onChange={setStatus} />
      </FilterBar>
    </ExportPanel>
  );
}

function CustomerContactsExport() {
  const run = useAtomSet(exportCustomerContactsLookup, { mode: "promiseExit" });
  const { busy, download } = useDownload(run);
  const [emailOnly, setEmailOnly] = useState(false);
  const [withoutContactsOnly, setWithoutContactsOnly] = useState(false);
  const [activeOnly, setActiveOnly] = useState(false);
  return (
    <ExportPanel
      title="Customer contacts"
      description="Customer and prospect contacts with their account and address."
      busy={busy}
      onDownload={() =>
        download({
          payload: {
            ...(emailOnly ? { emailOnly } : {}),
            ...(withoutContactsOnly ? { withoutContactsOnly } : {}),
            ...(activeOnly ? { activeOnly } : {}),
          },
        })
      }
    >
      <FilterBar frozen={false}>
        <CheckboxFilter label="Email addresses only" checked={emailOnly} onChange={setEmailOnly} />
        <CheckboxFilter
          label="Accounts with no contacts only"
          checked={withoutContactsOnly}
          onChange={setWithoutContactsOnly}
        />
        <CheckboxFilter
          label="Active accounts only"
          checked={activeOnly}
          onChange={setActiveOnly}
        />
      </FilterBar>
    </ExportPanel>
  );
}

const accountTypes: ReadonlyArray<readonly [MarketingAccountType, string]> = [
  ["customer", "Customers only"],
  ["prospect", "Prospects only"],
];

function MarketingExport() {
  const run = useAtomSet(exportMarketingContactsLookup, { mode: "promiseExit" });
  const { busy, download } = useDownload(run);
  const sectors = useAtomValue(sectorChoicesAtom);
  const [accountType, setAccountType] = useState<MarketingAccountType | undefined>();
  const [sector, setSector] = useState<string | undefined>();
  const [lapsedOnly, setLapsedOnly] = useState(false);
  const sectorOptions = AsyncResult.isSuccess(sectors)
    ? sectors.value.map((s) => [s.code, s.description || s.code] as const)
    : [];
  return (
    <ExportPanel
      title="Marketing campaign"
      description="Contacts to mail. Leaves out contacts excluded from mailshots and accounts marked no further contact."
      busy={busy}
      onDownload={() =>
        download({
          payload: {
            ...(accountType ? { accountType } : {}),
            ...(sector ? { sectorCode: sector } : {}),
            ...(lapsedOnly ? { lapsedOnly } : {}),
          },
        })
      }
    >
      <FilterBar frozen={false}>
        <SelectFilter
          label="Account type"
          value={accountType}
          options={accountTypes}
          onChange={setAccountType}
          allLabel="Prospects and customers"
        />
        <SelectFilter
          label="Sector"
          value={sector}
          options={sectorOptions}
          onChange={setSector}
          allLabel="Every sector"
        />
        <CheckboxFilter
          label="Lapsed accounts only"
          checked={lapsedOnly}
          onChange={setLapsedOnly}
        />
      </FilterBar>
    </ExportPanel>
  );
}

function SupplierContactsExport() {
  const run = useAtomSet(exportSupplierContactsLookup, { mode: "promiseExit" });
  const { busy, download } = useDownload(run);
  const [activeOnly, setActiveOnly] = useState(false);
  return (
    <ExportPanel
      title="Supplier contacts"
      description="Every supplier contact with the supplier's phone and email."
      busy={busy}
      onDownload={() => download({ payload: activeOnly ? { activeOnly } : {} })}
    >
      <FilterBar frozen={false}>
        <CheckboxFilter
          label="Active suppliers only"
          checked={activeOnly}
          onChange={setActiveOnly}
        />
      </FilterBar>
    </ExportPanel>
  );
}
