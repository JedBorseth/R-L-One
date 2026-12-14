import { AlertCircleIcon } from "lucide-react";

/** Why a stock form could not be saved, shown above its buttons. */
export function FormAlert({ message }: { readonly message: string | null }) {
  if (!message) return null;
  return (
    <div
      role="alert"
      className="bg-critical-soft text-critical-ink flex items-start gap-2 rounded-lg px-3 py-2.5 text-sm"
    >
      <AlertCircleIcon className="mt-0.5 size-4 shrink-0" />
      {message}
    </div>
  );
}
