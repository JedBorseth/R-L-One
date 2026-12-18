import { createContext, useContext } from "react";

/**
 * Opens the ⌘K menu, for a full-screen page that draws its own search button (the shop-floor
 * tablet). Null outside the staff layout.
 */
export const OpenSearchContext = createContext<(() => void) | null>(null);

export const useOpenSearch = () => useContext(OpenSearchContext);
