/**
 * Conversion events (docs/conversion-audit.md §6). Event names supersede the
 * draft names in docs/conversion-strategy.md §7.1.
 *
 * Events are dispatched in the page as a "calix:analytics" DOM event (used by
 * tests) and recorded by the site's own visit statistics (lib/visit-client.ts),
 * attached to the page view they happened on. No third-party provider is used.
 *
 * Properties are a closed, non-personal set: never names, emails, companies or
 * free-text answers.
 */

import { sendVisitEvent } from "./visit-client";

export type AnalyticsEvent =
  | "primary_cta_clicked"
  | "service_page_viewed"
  | "case_study_opened"
  | "project_form_started"
  | "project_form_submitted";

export type AnalyticsProps = {
  location?: string; // where a CTA sits: header, hero, page-header, cta-band, home-final, sequence, work-gap
  label?: string; // the CTA's visible label
  service?: string; // service key, e.g. "web"
  services?: string; // comma-separated service keys
  timeline?: string; // timeline option value
  slug?: string; // case-study slug
};

export type AnalyticsDetail = { event: AnalyticsEvent; props: AnalyticsProps & { path: string } };

function sendToProvider(detail: AnalyticsDetail) {
  // First-party visit statistics (lib/visit-client.ts → /api/visit → admin "Visitor analytics").
  const { path, ...props } = detail.props;
  void path;
  sendVisitEvent(detail.event, props);
}

export function track(event: AnalyticsEvent, props: AnalyticsProps = {}) {
  if (typeof window === "undefined") return;
  const detail: AnalyticsDetail = { event, props: { ...props, path: window.location.pathname } };
  window.dispatchEvent(new CustomEvent<AnalyticsDetail>("calix:analytics", { detail }));
  sendToProvider(detail);
  if (process.env.NODE_ENV !== "production") console.debug("[analytics]", event, detail.props);
}
