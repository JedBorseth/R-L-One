import { useAtomValue } from "@effect/atom-react";
import {
  type CustomerSummary,
  canCall,
  type Permission,
  type RpcName,
  type SpecSummary,
} from "@rl-one/domain";
import { type UseNavigateResult, useNavigate } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import {
  BookUserIcon,
  ClipboardListIcon,
  FactoryIcon,
  FileSpreadsheetIcon,
  type LucideIcon,
  MonitorIcon,
  MoonIcon,
  ReceiptIcon,
  RulerIcon,
  ShoppingCartIcon,
  SunIcon,
  TruckIcon,
} from "lucide-react";
import { useState } from "react";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
} from "@/components/ui/command";
import { useSettled } from "@/hooks/use-settled";
import { useTheme } from "@/lib/theme";
import { customerSearchAtom } from "@/rpc/customers";
import { specSearchQuery } from "@/rpc/specs";
import { visibleNavSections } from "./nav";

/**
 * Records a number typed into the menu can open directly. No lookup: the record's page says
 * if there is no such number. Each needs the RPC its page loads with.
 */
const numberedRecords: ReadonlyArray<{
  readonly label: string;
  readonly rpc: RpcName;
  readonly icon: LucideIcon;
  readonly go: (navigate: UseNavigateResult<string>, no: string) => Promise<void>;
}> = [
  {
    label: "Order",
    rpc: "getSalesOrder",
    icon: ShoppingCartIcon,
    go: (navigate, orderNo) => navigate({ to: "/orders/$orderNo", params: { orderNo } }),
  },
  {
    label: "Job",
    rpc: "getWorksOrder",
    icon: FactoryIcon,
    go: (navigate, woNo) => navigate({ to: "/production/$woNo", params: { woNo } }),
  },
  {
    label: "Purchase order",
    rpc: "getPurchaseOrder",
    icon: ClipboardListIcon,
    go: (navigate, poNo) => navigate({ to: "/purchasing/$poNo", params: { poNo } }),
  },
  {
    label: "Invoice",
    rpc: "getInvoice",
    icon: ReceiptIcon,
    go: (navigate, invoiceNo) => navigate({ to: "/invoices/$invoiceNo", params: { invoiceNo } }),
  },
  {
    label: "Quote",
    rpc: "getQuote",
    icon: FileSpreadsheetIcon,
    go: (navigate, quoteNo) => navigate({ to: "/quotes/$quoteNo", params: { quoteNo } }),
  },
  {
    label: "Despatch note",
    rpc: "getDespatch",
    icon: TruckIcon,
    go: (navigate, despatchNo) =>
      navigate({ to: "/despatches/$despatchNo", params: { despatchNo } }),
  },
  {
    label: "Spec",
    rpc: "getSpec",
    icon: RulerIcon,
    go: (navigate, specNo) => navigate({ to: "/specs/$specNo", params: { specNo } }),
  },
];

const isRecordNumber = (text: string) => /^\d{1,9}$/.test(text);

const noCustomers = Atom.make(AsyncResult.success<ReadonlyArray<CustomerSummary>>([]));
const noSpecs = Atom.make(AsyncResult.success<ReadonlyArray<SpecSummary>>([]));

/** The ⌘K dialog: jump to any staff screen or record, or switch theme. Loaded lazily by `CommandMenu`. */
export default function CommandMenuDialog({
  open,
  onOpenChange,
  permissions,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** Only screens these permissions open are listed. */
  readonly permissions: ReadonlyArray<Permission>;
}) {
  const navigate = useNavigate();
  const { setPreference } = useTheme();
  const [search, setSearch] = useState("");
  const typed = search.trim();
  const number = isRecordNumber(typed) ? typed : null;
  const records = number ? numberedRecords.filter((r) => canCall(permissions, r.rpc)) : [];
  // Words look up customers and specs on the server once typing pauses.
  const settled = useSettled(typed);
  const lookup = open && settled.length >= 3 && !isRecordNumber(settled) ? settled : null;
  const customers = useAtomValue(
    lookup && canCall(permissions, "listCustomers") ? customerSearchAtom(lookup) : noCustomers,
  );
  const specs = useAtomValue(
    lookup && canCall(permissions, "listSpecs") ? specSearchQuery(lookup) : noSpecs,
  );
  const foundCustomers = AsyncResult.isSuccess(customers) ? customers.value.slice(0, 6) : [];
  const foundSpecs = AsyncResult.isSuccess(specs) ? specs.value.slice(0, 6) : [];

  const run = (action: () => void) => {
    onOpenChange(false);
    setSearch("");
    action();
  };

  return (
    <CommandDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Jump to"
      description="Search screens and records, or type a number"
    >
      <CommandInput
        placeholder="Search screens, customers, specs, or type a number…"
        value={search}
        onValueChange={setSearch}
      />
      <CommandList>
        <CommandEmpty>Nothing matches.</CommandEmpty>
        {records.length > 0 && (
          <CommandGroup heading="Go to" forceMount>
            {records.map((record) => (
              <CommandItem
                key={record.label}
                value={`${record.label} ${number}`}
                forceMount
                onSelect={() => run(() => void record.go(navigate, number ?? ""))}
              >
                <record.icon />
                {record.label} {number}
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        {foundCustomers.length > 0 && (
          <CommandGroup heading="Customers" forceMount>
            {foundCustomers.map((customer) => (
              <CommandItem
                key={customer.code}
                value={`customer ${customer.code} ${customer.name}`}
                forceMount
                onSelect={() =>
                  run(() => navigate({ to: "/customers/$code", params: { code: customer.code } }))
                }
              >
                <BookUserIcon />
                <span className="truncate">{customer.name}</span>
                <CommandShortcut className="font-mono">{customer.code}</CommandShortcut>
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        {foundSpecs.length > 0 && (
          <CommandGroup heading="Specs" forceMount>
            {foundSpecs.map((spec) => (
              <CommandItem
                key={spec.specNo}
                value={`spec ${spec.specNo} ${spec.customerRef} ${spec.altRef} ${spec.description}`}
                forceMount
                onSelect={() =>
                  run(() =>
                    navigate({ to: "/specs/$specNo", params: { specNo: String(spec.specNo) } }),
                  )
                }
              >
                <RulerIcon />
                <span className="truncate">
                  {spec.description || spec.customerRef || `Spec ${spec.specNo}`}
                </span>
                <CommandShortcut className="font-mono">{spec.specNo}</CommandShortcut>
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        {visibleNavSections(permissions).map((section) => (
          <CommandGroup key={section.label} heading={section.label}>
            {section.items.map((item) => (
              <CommandItem
                key={item.to}
                value={`${item.title} ${(item.keywords ?? []).join(" ")}`}
                onSelect={() => run(() => navigate({ to: item.to }))}
              >
                <item.icon />
                {item.title}
              </CommandItem>
            ))}
          </CommandGroup>
        ))}
        <CommandSeparator />
        <CommandGroup heading="Theme">
          <CommandItem onSelect={() => run(() => setPreference("light"))}>
            <SunIcon /> Light
          </CommandItem>
          <CommandItem onSelect={() => run(() => setPreference("dark"))}>
            <MoonIcon /> Dark
          </CommandItem>
          <CommandItem onSelect={() => run(() => setPreference("system"))}>
            <MonitorIcon /> System
            <CommandShortcut>auto</CommandShortcut>
          </CommandItem>
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  );
}
