import { useAtomValue } from "@effect/atom-react";
import type { CsvFile, MarketingAccountType, SpecStatus } from "@rl-one/domain";
import { ClientOnly, createFileRoute } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type * as Atom from "effect/reactivity/Atom";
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
import { useSave } from "@/lib/use-save";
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

interface ExportPanelProps<P, E> {
  readonly title: string;
  readonly description: string;
  readonly atom: Atom.AtomResultFn<{ readonly payload: P }, CsvFile, E>;
  /** What the filters ask for. */
  readonly payload: P;
  readonly children: ReactNode;
}

/** An export and its filters: saves the file it returns, saying how many rows it held. */
function ExportPanel<P, E>({
  title,
  description,
  atom,
  payload,
  children,
}: ExportPanelProps<P, E>) {
  const save = useSave(atom, []);
  const download = async () => {
    const file = (await save.run(payload))?.value;
    if (!file) {
      toast.error("Couldn't export the list", { description: "Try again in a moment." });
      return;
    }
    downloadCsv(file.filename, file.csv);
    toast.success(`Exported ${file.rows.toLocaleString()} ${file.rows === 1 ? "row" : "rows"}`);
  };
  return (
    <Panel
      title={title}
      description={description}
      action={
        <Button size="sm" onClick={download} disabled={save.busy} aria-label={`Download ${title}`}>
          <DownloadIcon />
          {save.busy ? "Exporting…" : "Download CSV"}
        </Button>
      }
    >
      <FilterBar frozen={false}>{children}</FilterBar>
    </Panel>
  );
}

const statuses = (Object.keys(specStatusLabel) as Array<SpecStatus>).map(
  (s) => [s, specStatusLabel[s]] as const,
);

function SpecificationsExport() {
  const [customer, setCustomer] = useState<string | undefined>();
  const [status, setStatus] = useState<SpecStatus | undefined>();
  const customerCode = accountCode(customer);
  return (
    <ExportPanel
      title="Items"
      description="Each current item's latest version, one row per quantity break, with its sizes, board, print and price."
      atom={exportSpecificationsLookup}
      payload={{ ...(customerCode ? { customerCode } : {}), ...(status ? { status } : {}) }}
    >
      <CustomerFilter value={customer} onChange={setCustomer} />
      <SelectFilter label="Status" value={status} options={statuses} onChange={setStatus} />
    </ExportPanel>
  );
}

function CustomerContactsExport() {
  const [emailOnly, setEmailOnly] = useState(false);
  const [withoutContactsOnly, setWithoutContactsOnly] = useState(false);
  const [activeOnly, setActiveOnly] = useState(false);
  return (
    <ExportPanel
      title="Customer contacts"
      description="Customer and prospect contacts with their account and address."
      atom={exportCustomerContactsLookup}
      payload={{
        ...(emailOnly ? { emailOnly } : {}),
        ...(withoutContactsOnly ? { withoutContactsOnly } : {}),
        ...(activeOnly ? { activeOnly } : {}),
      }}
    >
      <CheckboxFilter label="Email addresses only" checked={emailOnly} onChange={setEmailOnly} />
      <CheckboxFilter
        label="Accounts with no contacts only"
        checked={withoutContactsOnly}
        onChange={setWithoutContactsOnly}
      />
      <CheckboxFilter label="Active accounts only" checked={activeOnly} onChange={setActiveOnly} />
    </ExportPanel>
  );
}

const accountTypes: ReadonlyArray<readonly [MarketingAccountType, string]> = [
  ["customer", "Customers only"],
  ["prospect", "Prospects only"],
];

function MarketingExport() {
  const sectors = AsyncResult.getOrElse(useAtomValue(sectorChoicesAtom), () => []);
  const [accountType, setAccountType] = useState<MarketingAccountType | undefined>();
  const [sectorCode, setSectorCode] = useState<string | undefined>();
  const [lapsedOnly, setLapsedOnly] = useState(false);
  return (
    <ExportPanel
      title="Marketing campaign"
      description="Contacts to mail. Leaves out contacts excluded from mailshots and accounts marked no further contact."
      atom={exportMarketingContactsLookup}
      payload={{
        ...(accountType ? { accountType } : {}),
        ...(sectorCode ? { sectorCode } : {}),
        ...(lapsedOnly ? { lapsedOnly } : {}),
      }}
    >
      <SelectFilter
        label="Account type"
        value={accountType}
        options={accountTypes}
        onChange={setAccountType}
        allLabel="Prospects and customers"
      />
      <SelectFilter
        label="Sector"
        value={sectorCode}
        options={sectors.map((s) => [s.code, s.description || s.code] as const)}
        onChange={setSectorCode}
        allLabel="Every sector"
      />
      <CheckboxFilter label="Lapsed accounts only" checked={lapsedOnly} onChange={setLapsedOnly} />
    </ExportPanel>
  );
}

function SupplierContactsExport() {
  const [activeOnly, setActiveOnly] = useState(false);
  return (
    <ExportPanel
      title="Supplier contacts"
      description="Every supplier contact with the supplier's phone and email."
      atom={exportSupplierContactsLookup}
      payload={activeOnly ? { activeOnly } : {}}
    >
      <CheckboxFilter label="Active suppliers only" checked={activeOnly} onChange={setActiveOnly} />
    </ExportPanel>
  );
}
