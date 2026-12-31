import {
  createContext,
  createElement,
  type ReactNode,
  useContext,
  useEffect,
  useSyncExternalStore,
} from "react";

/**
 * Who is editing the page on screen (docs/live-updates.md, "Who else is editing"): forms say
 * here that they hold unsaved changes, `components/app/page-editing.tsx` tells the server and
 * asks who else does, and `components/app/editing-label.tsx` shows it. This file has no Effect
 * in it, as every dialog loads it.
 */

const store = <T>(initial: T) => {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set: (next: T) => {
      if (next === value) return;
      value = next;
      for (const listener of [...listeners]) listener();
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
};

const forms = store(0);
const NOBODY: ReadonlyArray<string> = [];
const others = store(NOBODY);

const EditsThisPage = createContext(true);

/** Forms inside make something new, or are about something else than the page they are over. */
export const NotEditingThisPage = ({ children }: { readonly children?: ReactNode }) =>
  createElement(EditsThisPage.Provider, { value: false }, children);

/**
 * Says that this form holds unsaved changes while `editing`, so everyone else on the page sees
 * who is editing it. Dialogs and sheets do it by themselves; a form on the page itself calls it.
 */
export function useReportEditing(editing: boolean) {
  const counts = useContext(EditsThisPage) && editing;
  useEffect(() => {
    if (!counts) return;
    forms.set(forms.get() + 1);
    return () => forms.set(forms.get() - 1);
  }, [counts]);
}

/** Whether any form on the page holds unsaved changes, asked once. */
export const anyFormEditing = () => forms.get() > 0;

/** Whether any form on the page holds unsaved changes. */
export const useEditingHere = () =>
  useSyncExternalStore(forms.subscribe, anyFormEditing, () => false);

/** The names of everyone else editing the page. */
export const useOtherEditors = () =>
  useSyncExternalStore(others.subscribe, others.get, () => NOBODY);

export const showOtherEditors = (names: ReadonlyArray<string>) =>
  others.set(names.length === 0 ? NOBODY : names);

const editingListeners = new Set<() => void>();

/** Someone, somewhere, started or stopped editing. */
export const noteEditingChange = () => {
  for (const listener of [...editingListeners]) listener();
};

export const onEditingChange = (listener: () => void): (() => void) => {
  editingListeners.add(listener);
  return () => {
    editingListeners.delete(listener);
  };
};

/**
 * Pages without a record of their own that people still edit together: setup, and lists whose
 * rows are changed in place. On any other list, two people in two dialogs are at two records.
 */
const SHARED_PAGES = [
  "/setup",
  "/tooling",
  "/planning",
  "/prices",
  "/to-order",
  "/stock/empty-pallets",
  "/stock/ink-to-order",
  "/stock/rolls-to-order",
];

const decoded = (segment: string) => {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
};

/**
 * What the page at `pathname` edits, as one name for everyone: a record's address without what
 * follows it (/orders/12 for /orders/12/acknowledgement), or a shared page's own. Undefined where
 * nobody edits the same thing.
 */
export const editedPage = (
  pathname: string,
  params: Readonly<Record<string, unknown>>,
): string | undefined => {
  const segments = pathname.split("/").filter(Boolean).map(decoded);
  const values = new Set(Object.values(params).map(String));
  const record = segments.findLastIndex((segment) => values.has(segment));
  if (record >= 0) return `/${segments.slice(0, record + 1).join("/")}`;
  const page = `/${segments.join("/")}`;
  return SHARED_PAGES.some((shared) => page === shared || page.startsWith(`${shared}/`))
    ? page
    : undefined;
};

/** "ZZ Ann is editing…", "ZZ Ann and ZZ Bob are editing…", "ZZ Ann and 2 others are editing…" */
export const editingText = (names: ReadonlyArray<string>): string => {
  const [first, second] = names;
  if (names.length <= 1) return `${first ?? "Someone"} is editing…`;
  return `${first} and ${names.length === 2 ? second : `${names.length - 1} others`} are editing…`;
};
