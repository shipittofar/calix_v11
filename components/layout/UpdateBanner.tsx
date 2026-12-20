"use client";

import { useEffect, useRef, useState } from "react";

/**
 * "New version" banner, adapted from the samoon_Q project's service-worker update banner, without
 * a service worker: CALIX caches nothing in the browser, so it only needs to know that a new build
 * went live while the page was open.
 *
 * On load the page asks /api/version for the build ID it is running on, then asks again every
 * five minutes while the tab is visible and whenever the visitor comes back to it. A different ID
 * means a deploy happened: the banner offers a refresh. The page never reloads by itself, and
 * "Later" hides the banner for that build for the rest of the visit.
 */

const ENDPOINT = "/api/version";
const POLL_MS = 5 * 60 * 1000;
const MIN_GAP_MS = 60 * 1000;
const DISMISSED_KEY = "calix-update-dismissed";

async function fetchBuild(): Promise<string | null> {
  try {
    const res = await fetch(ENDPOINT, { cache: "no-store" });
    if (!res.ok) return null;
    const data: unknown = await res.json();
    const build = (data as { build?: unknown }).build;
    return typeof build === "string" && build ? build : null;
  } catch {
    // Offline, or the server is restarting during a deploy: try again later.
    return null;
  }
}

function dismissedBuild(): string | null {
  try {
    return sessionStorage.getItem(DISMISSED_KEY);
  } catch {
    return null;
  }
}

export function UpdateBanner() {
  const [newBuild, setNewBuild] = useState<string | null>(null);
  const baseline = useRef<string | null>(null);

  useEffect(() => {
    let stopped = false;
    let lastCheck = 0;
    let timer: ReturnType<typeof setInterval> | undefined;

    const check = async () => {
      if (stopped || document.visibilityState !== "visible") return;
      const now = Date.now();
      if (now - lastCheck < MIN_GAP_MS) return;
      lastCheck = now;
      const build = await fetchBuild();
      if (stopped || !build || !baseline.current) return;
      if (build !== baseline.current && build !== dismissedBuild()) setNewBuild(build);
    };

    const onVisible = () => {
      if (document.visibilityState === "visible") void check();
    };

    void (async () => {
      const first = await fetchBuild();
      // No build ID (development, or the endpoint is unreachable): stay off for this visit.
      if (stopped || !first) return;
      baseline.current = first;
      lastCheck = Date.now();
      timer = setInterval(() => void check(), POLL_MS);
      document.addEventListener("visibilitychange", onVisible);
      window.addEventListener("focus", onVisible);
    })();

    return () => {
      stopped = true;
      if (timer) clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, []);

  const dismiss = () => {
    try {
      if (newBuild) sessionStorage.setItem(DISMISSED_KEY, newBuild);
    } catch {
      // Storage blocked: the banner just hides until the next check finds the same build.
    }
    setNewBuild(null);
  };

  return (
    // The live region stays mounted so screen readers announce the message when it appears.
    <div role="status" aria-live="polite" className="update-banner-region">
      {newBuild ? (
        <div className="update-banner surface-inverse">
          <p className="update-banner__text">A new version of this site is available.</p>
          <div className="update-banner__actions">
            <button type="button" className="btn btn-secondary btn-compact" onClick={() => window.location.reload()}>
              Refresh
            </button>
            <button type="button" className="update-banner__later" onClick={dismiss}>
              Later
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
