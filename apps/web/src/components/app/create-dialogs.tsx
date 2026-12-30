import { useAtomValue } from "@effect/atom-react";
import { useNavigate } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { type ComponentType, useMemo } from "react";
import { NotEditingThisPage } from "@/lib/editing";
import { preloadable } from "@/lib/preloadable";
import { stockPartsAtom } from "@/rpc/stock";
import type { CreateDialogId } from "./create-commands";

/**
 * The create forms the ⌘K menu opens over whatever screen is showing: the same dialogs the
 * screens' own "New …" buttons open. Each is its own chunk, fetched when it is first asked for
 * (`preloadable`: no Suspense, so the form appears as soon as its chunk is in).
 */

interface DialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** Starts the form for this customer, where the form takes one. */
  readonly customerCode?: string | undefined;
}

const NewSpecDialog = preloadable(() =>
  import("@/components/specs/new-spec-dialog").then((m) => m.NewSpecDialog),
);
const NewSampleDialog = preloadable(() =>
  import("@/components/specs/sample-dialogs").then((m) => m.NewSampleDialog),
);
const NewCustomerDialog = preloadable(() =>
  import("@/components/customers/new-customer-dialog").then((m) => m.NewCustomerDialog),
);
const NewCrmTaskDialog = preloadable(() =>
  import("@/components/crm/crm-task-dialogs").then((m) => m.NewCrmTaskDialog),
);
const NewPurchaseOrderDialog = preloadable(() =>
  import("@/components/purchasing/new-po-dialog").then((m) => m.NewPurchaseOrderDialog),
);
const NewRollPoDialog = preloadable(() =>
  import("@/components/purchasing/new-roll-po-dialog").then((m) => m.NewRollPoDialog),
);
const NewSupplierDialog = preloadable(() =>
  import("@/components/suppliers/supplier-form").then((m) => m.NewSupplierDialog),
);
const NewStockJobDialog = preloadable(() =>
  import("@/components/production/new-stock-job-dialog").then((m) => m.NewStockJobDialog),
);
const ManualInvoiceDialog = preloadable(() =>
  import("@/components/invoices/manual-invoice-dialog").then((m) => m.ManualInvoiceDialog),
);
const CreditOnAccountDialog = preloadable(() =>
  import("@/components/invoices/credit-on-account-dialog").then((m) => m.CreditOnAccountDialog),
);
const PartFormDialog = preloadable(() =>
  import("@/components/stock/part-form-dialog").then((m) => m.PartFormDialog),
);
const AdjustStockDialog = preloadable(async () => {
  const [{ AdjustStockDialog: Dialog }, { buildPartRows }] = await Promise.all([
    import("@/components/stock/adjust-stock-dialog"),
    import("@/components/stock/model"),
  ]);
  return function AdjustAnyStockDialog({ open, onOpenChange }: DialogProps) {
    const result = useAtomValue(stockPartsAtom);
    const parts = AsyncResult.isSuccess(result) ? result.value : undefined;
    const rows = useMemo(() => (parts ? buildPartRows(parts, undefined, undefined) : []), [parts]);
    return <Dialog open={open} onOpenChange={onOpenChange} rows={rows} part={null} />;
  };
});
const NewStocktakeDialog = preloadable(() =>
  import("@/components/stock/new-stocktake-dialog").then((m) => m.NewStocktakeDialog),
);
const NewCustomerIncreaseDialog = preloadable(() =>
  import("@/components/quotes/increases/increase-dialogs").then((m) => m.NewCustomerIncreaseDialog),
);
const SupplierIncreaseDialog = preloadable(() =>
  import("@/components/quotes/increases/increase-dialogs").then((m) => m.SupplierIncreaseDialog),
);
const ToolingDialog = preloadable(() =>
  import("@/components/tooling/tooling-dialogs").then((m) => m.ToolingDialog),
);

/**
 * Each form by id. One that doesn't open its new record itself is told to here; a sample, a
 * task or a tool has no page of its own, so its toast is the end of it.
 */
const dialogs: { readonly [Id in CreateDialogId]: ComponentType<DialogProps> } = {
  spec: NewSpecDialog,
  sample: ({ open, onOpenChange }) => <NewSampleDialog open={open} onOpenChange={onOpenChange} />,
  customer: function Customer({ open, onOpenChange }) {
    const navigate = useNavigate();
    return (
      <NewCustomerDialog
        open={open}
        onOpenChange={onOpenChange}
        onCreated={({ code }) => void navigate({ to: "/customers/$code", params: { code } })}
      />
    );
  },
  "crm-task": ({ open, onOpenChange }) => (
    <NewCrmTaskDialog open={open} onOpenChange={onOpenChange} />
  ),
  "purchase-order": NewPurchaseOrderDialog,
  "roll-po": NewRollPoDialog,
  supplier: function NewSupplier({ open, onOpenChange }) {
    const navigate = useNavigate();
    return (
      <NewSupplierDialog
        open={open}
        onOpenChange={onOpenChange}
        onCreated={({ code }) => void navigate({ to: "/suppliers/$code", params: { code } })}
      />
    );
  },
  "stock-job": NewStockJobDialog,
  "manual-invoice": function ManualInvoice({ open, onOpenChange }) {
    const navigate = useNavigate();
    return (
      <ManualInvoiceDialog
        open={open}
        onOpenChange={onOpenChange}
        onCreated={(invoice) => {
          onOpenChange(false);
          void navigate({ to: "/invoices", search: { invoice } });
        }}
      />
    );
  },
  "credit-on-account": function CreditOnAccount({ open, onOpenChange }) {
    const navigate = useNavigate();
    return (
      <CreditOnAccountDialog
        open={open}
        onOpenChange={onOpenChange}
        onCreated={(invoice) => {
          onOpenChange(false);
          void navigate({ to: "/invoices", search: { invoice } });
        }}
      />
    );
  },
  part: function NewPart({ open, onOpenChange }) {
    const navigate = useNavigate();
    return (
      <PartFormDialog
        mode={open ? { kind: "new" } : null}
        onOpenChange={onOpenChange}
        onCreated={(part) =>
          void navigate({ to: "/stock/$partId", params: { partId: String(part.id) } })
        }
      />
    );
  },
  "adjust-stock": AdjustStockDialog,
  stocktake: NewStocktakeDialog,
  "customer-increase": function CustomerIncrease({ open, onOpenChange }) {
    const navigate = useNavigate();
    return (
      <NewCustomerIncreaseDialog
        open={open}
        onOpenChange={onOpenChange}
        onCreated={({ id }) =>
          void navigate({ to: "/price-increases/$id", params: { id: String(id) } })
        }
      />
    );
  },
  "supplier-increase": function SupplierIncrease({ open, onOpenChange }) {
    const navigate = useNavigate();
    return (
      <SupplierIncreaseDialog
        open={open}
        onOpenChange={onOpenChange}
        onSaved={({ id }) =>
          void navigate({ to: "/price-increases/$id", params: { id: String(id) } })
        }
      />
    );
  },
  die: ({ open, onOpenChange }) => (
    <ToolingDialog kind="die" tool={null} open={open} onOpenChange={onOpenChange} />
  ),
  plate: ({ open, onOpenChange }) => (
    <ToolingDialog kind="plate" tool={null} open={open} onOpenChange={onOpenChange} />
  ),
};

export function CreateDialog({ id, ...props }: DialogProps & { readonly id: CreateDialogId }) {
  const Dialog = dialogs[id];
  // It makes something new over whatever page is showing, which nobody is editing.
  return (
    <NotEditingThisPage>
      <Dialog {...props} />
    </NotEditingThisPage>
  );
}
