import { originOf, type SpecDetail } from "@rl-one/domain";
import { useId, useState } from "react";
import { toast } from "sonner";
import { submits } from "@/components/dialog-parts";
import { Labelled } from "@/components/field-box";
import { Input } from "@/components/ui/input";
import { countryName } from "@/lib/customs";
import { inToast } from "@/lib/toast-refusal";
import { useSave } from "@/lib/use-save";
import { despatchKey } from "@/rpc/despatch";
import { setSpecCustomsMutation, specsKey } from "@/rpc/specs";
import type { SpecFormProps } from "./spec-dialog";
import { NotSet, OwnPanel, OwnPanelButtons } from "./spec-own-panel";

/** What customs asks of the item when it ships outside Canada. */
export function SpecCustoms({
  spec,
  canEdit,
}: {
  readonly spec: SpecDetail;
  readonly canEdit: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const origin = originOf(spec);
  return (
    <OwnPanel
      title="Customs"
      description="For the commercial invoice when it ships outside Canada"
      edit="Edit customs details"
      onEdit={canEdit && (() => setEditing(true))}
      form={editing && <CustomsForm spec={spec} onDone={() => setEditing(false)} />}
    >
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-2 text-sm">
        <dt className="text-muted-foreground">HS code</dt>
        <dd className="tabular text-right" data-testid="spec-hs-code">
          {spec.hsCode || <NotSet />}
        </dd>
        <dt className="text-muted-foreground">Country of origin</dt>
        <dd className="text-right" data-testid="spec-origin">
          {origin === null ? <NotSet /> : countryName(origin)}
        </dd>
      </dl>
    </OwnPanel>
  );
}

function CustomsForm({ spec, onDone }: SpecFormProps) {
  const id = useId();
  const { run, busy } = useSave(
    setSpecCustomsMutation,
    [specsKey, despatchKey],
    inToast("Couldn't save the customs details"),
  );
  const [hsCode, setHsCode] = useState(spec.hsCode);
  const [origin, setOrigin] = useState(spec.originCountry ?? "");

  const submit = async () => {
    const code = hsCode.trim();
    const country = origin.trim().toUpperCase();
    if (!/^[0-9.]{0,14}$/.test(code)) {
      return toast.error("An HS code is digits and dots, such as 4819.10");
    }
    if (!/^([A-Z]{2})?$/.test(country)) {
      return toast.error("Enter the country's two-letter code, such as CA or US");
    }
    const { specNo } = spec;
    if (!(await run({ specNo, hsCode: code, originCountry: country || null }))) return;
    toast.success(`Customs details saved for item ${specNo}`);
    onDone();
  };

  return (
    <form className="grid gap-3" onSubmit={submits(submit)}>
      <Labelled tight id={`${id}-hs`} label="HS code">
        <Input
          id={`${id}-hs`}
          autoFocus
          autoComplete="off"
          maxLength={14}
          value={hsCode}
          onChange={(e) => setHsCode(e.target.value)}
          placeholder="Leave empty if unknown"
        />
      </Labelled>
      <Labelled tight id={`${id}-origin`} label="Country of origin (two-letter code)">
        <Input
          id={`${id}-origin`}
          autoComplete="off"
          maxLength={2}
          className="w-24 uppercase"
          value={origin}
          onChange={(e) => setOrigin(e.target.value)}
          placeholder={spec.boughtIn ? "" : "CA"}
        />
      </Labelled>
      <OwnPanelButtons busy={busy} onCancel={onDone} />
    </form>
  );
}
