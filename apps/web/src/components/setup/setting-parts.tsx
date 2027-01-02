import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { ClientOnly } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type * as Atom from "effect/reactivity/Atom";
import { Loader2Icon } from "lucide-react";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { describeExit } from "@/lib/errors";

/** What the settings kept with the system parameters share. */

interface SettingProps<T, E> {
  readonly atom: Atom.Atom<AsyncResult.AsyncResult<T, E>>;
  readonly failed: string;
  readonly className?: string;
  readonly children: (setting: T) => ReactNode;
}

export function Setting<T, E>({ className = "h-16 w-full", ...setting }: SettingProps<T, E>) {
  const loading = <Skeleton className={className} />;
  return (
    <ClientOnly fallback={loading}>
      <Loaded loading={loading} {...setting} />
    </ClientOnly>
  );
}

function Loaded<T, E>({
  atom,
  failed,
  loading,
  children,
}: SettingProps<T, E> & { readonly loading: ReactNode }) {
  const result = useAtomValue(atom);
  if (AsyncResult.isSuccess(result)) return children(result.value);
  if (AsyncResult.isFailure(result)) {
    return <p className="text-muted-foreground text-sm">{failed}</p>;
  }
  return loading;
}

/** Saves a setting and says so (`done`), or that it couldn't (`failed`) and why. */
export function useSettingSave<Payload, A, E>(
  atom: Atom.AtomResultFn<
    { readonly payload: Payload; readonly reactivityKeys?: ReadonlyArray<unknown> | undefined },
    A,
    E
  >,
  keys: ReadonlyArray<unknown>,
  { done, failed }: { readonly done: string; readonly failed: string },
) {
  const set = useAtomSet(atom, { mode: "promiseExit" });
  const [busy, setBusy] = useState(false);
  const run = async (payload: Payload) => {
    setBusy(true);
    const exit = await set({ payload, reactivityKeys: keys });
    setBusy(false);
    if (Exit.isSuccess(exit)) toast.success(done);
    else toast.error(failed, { description: describeExit(exit) });
    return exit;
  };
  return { busy, run };
}

export const SettingButton = ({
  busy,
  disabled,
  children,
}: {
  readonly busy: boolean;
  readonly disabled: boolean;
  readonly children: ReactNode;
}) => (
  <Button type="submit" disabled={busy || disabled}>
    {busy && <Loader2Icon className="animate-spin" />}
    {children}
  </Button>
);
