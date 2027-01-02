import { createStore } from "@/lib/store";

/** `screen` lists the pages about the screen on show; a path opens that page. */
export type HelpView = { readonly at: "screen" } | { readonly at: "page"; readonly path: string };

const view = createStore<HelpView | null>(null);

/** Opens Help, which the staff layout shows; null closes it. */
export const showHelp = view.set;
export const useHelpView = view.useValue;
