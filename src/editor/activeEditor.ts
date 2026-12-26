import { createContext } from "react";

/** Inactive editors remain mounted but must release window-level input handlers. */
export const ActiveEditor = createContext(false);
