"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { startView } from "@/lib/visit-client";

/** Records a page view whenever the route changes (lib/visit-client.ts). Renders nothing. */
export function VisitTracker() {
  const pathname = usePathname();
  useEffect(() => {
    void startView(pathname);
  }, [pathname]);
  return null;
}
