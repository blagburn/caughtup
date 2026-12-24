import { useEffect } from "react";
import { hydrateRoot } from "react-dom/client";
import { Edition } from "@/components/edition/Edition";
import { toEditionView } from "@/lib/edition-view";

declare global {
  interface Window {
    __EDITION_PAYLOAD__?: unknown;
    __HYDRATED__?: boolean;
    __notifyHydrated?: () => void;
  }
}

export function HydratedEdition({ payload }: { payload: unknown }) {
  useEffect(() => {
    window.__HYDRATED__ = true;
    window.__notifyHydrated?.();
  }, []);

  return <Edition view={toEditionView(payload)} theme="gazette" />;
}

export function createEditionElement(payload: unknown) {
  return <HydratedEdition payload={payload} />;
}

if (typeof document !== "undefined") {
  const root = document.getElementById("edition-root");
  if (root && window.__EDITION_PAYLOAD__ !== undefined) {
    hydrateRoot(root, createEditionElement(window.__EDITION_PAYLOAD__));
  }
}
