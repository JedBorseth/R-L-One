import type { ReactNode } from "react";
import { Page as AppPage, PageHeader, Panel } from "@/components/app/page";
import { cn } from "@/lib/utils";

/**
 * The body of a staff page: a title row and the page's sections. Kept for the older
 * screens; it renders the current `Page` and `PageHeader` from `components/app/page.tsx`,
 * which new screens should use directly.
 */
export function Page({
  title,
  description,
  actions,
  tabs,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  /** A row of tabs above the title, for a screen that is one tab of a page ("To order"). */
  tabs?: ReactNode;
  children: ReactNode;
}) {
  return (
    <AppPage>
      {tabs}
      <PageHeader title={title} description={description} actions={actions} />
      {children}
    </AppPage>
  );
}

/** A titled panel around one part of a page: the current `Panel` with a wrapping action row. */
export function Section({
  title,
  description,
  actions,
  className,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Panel
      title={title}
      description={description}
      action={actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      className={cn(className)}
    >
      {children}
    </Panel>
  );
}
