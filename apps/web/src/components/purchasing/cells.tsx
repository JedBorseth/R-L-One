import type { ReactNode } from "react";
import { CustomerLink, SupplierLink } from "@/components/links";
import { cutShort } from "@/components/one-line";
import { cn } from "@/lib/utils";

/** A record's code, linked, with its name beside it as far as it fits. */
function CodeAndName({
  link,
  code,
  name,
  className,
}: {
  readonly link: ReactNode;
  readonly code: string;
  readonly name: string | null;
  readonly className?: string | undefined;
}) {
  return (
    <span
      data-whole=""
      title={name ? `${code} ${name}` : code}
      className={cn(
        "flex max-w-36 items-baseline gap-1.5 min-[1400px]:max-w-44 min-[1800px]:max-w-64 print:max-w-none",
        className,
      )}
    >
      {link} {name && <span className={cn("text-muted-foreground min-w-0", cutShort)}>{name}</span>}
    </span>
  );
}

export function SupplierCell({
  code,
  name,
  className,
}: {
  readonly code: string;
  readonly name: string;
  readonly className?: string;
}) {
  return (
    <CodeAndName
      link={<SupplierLink code={code} />}
      code={code}
      name={name}
      className={className}
    />
  );
}

export function CustomerCell({
  code,
  name,
  className,
}: {
  readonly code: string | null;
  readonly name: string | null;
  readonly className?: string;
}) {
  if (code === null) return <span className="text-muted-foreground/60">—</span>;
  return (
    <CodeAndName
      link={<CustomerLink code={code} />}
      code={code}
      name={name}
      className={className}
    />
  );
}
