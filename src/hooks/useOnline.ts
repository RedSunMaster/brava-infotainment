import { useSyncExternalStore } from "react";
import { internet } from "../lib/internet";

/** Whether there is internet (see lib/internet.ts). A hotspot that has lost its own signal is offline too, after a while. */
export const useOnline = (): boolean => useSyncExternalStore(internet.subscribe, internet.online, internet.online);
