import type { Metadata } from "next";
import { requireAdmin } from "@/lib/admin/session";
import { breakdown, resolveRange, summary, type BreakdownKind } from "@/lib/visits/report";
import { AnalyticsShell, SectionHead } from "@/components/admin/analytics/ui";
import { BreakdownTable } from "@/components/admin/analytics/parts";

export const metadata: Metadata = { title: "Devices and sources — visitor analytics" };
export const dynamic = "force-dynamic";

const GROUPS: { kind: BreakdownKind; title: string; label: string; help?: string; empty?: string }[] = [
  { kind: "device", title: "Device type", label: "Device type" },
  { kind: "model", title: "Device model", label: "Model", help: "Shown when the browser reveals it (most Android phones and Chromium browsers; iPhones only as “iPhone”).", empty: "Not revealed" },
  { kind: "browserVersion", title: "Browser and version", label: "Browser" },
  { kind: "osVersion", title: "Operating system and version", label: "Operating system" },
  { kind: "screen", title: "Screen size", label: "Screen (CSS pixels)" },
  { kind: "lang", title: "Browser language", label: "Language" },
  { kind: "tz", title: "Visitor time zone", label: "Time zone", help: "Set on the visitor’s device: a good guide to where they are." },
  { kind: "country", title: "Country", label: "Country", help: "Needs ANALYTICS_COUNTRY_HEADER set to a country header from the proxy (runbook, “Visit statistics”).", empty: "Not available" },
  { kind: "source", title: "Referring website", label: "Source", empty: "Direct or unknown" },
  { kind: "campaign", title: "Campaign (utm)", label: "Source / medium / campaign", empty: "No campaign" },
  { kind: "entry", title: "Landing page", label: "First page of the session" },
];

export default async function DevicesPage({ searchParams }: PageProps<"/admin/analytics/devices">) {
  await requireAdmin("page");
  const range = resolveRange(await searchParams);
  const total = summary(range).current.sessions;
  return (
    <AnalyticsShell current="/admin/analytics/devices" range={range} title="Devices and sources" intro={<p>Counted per session: a visitor who came three times on the same phone counts three sessions.</p>}>
      <div className="analytics-two">
        {GROUPS.map((g) => (
          <section key={g.kind} aria-labelledby={`g-${g.kind}`} className="grid gap-4 content-start">
            <SectionHead id={`g-${g.kind}`} title={g.title}>
              {g.help}
            </SectionHead>
            <BreakdownTable rows={breakdown(g.kind, range, 20)} label={g.label} caption={`Sessions by ${g.title.toLowerCase()}`} total={total} empty={g.empty} />
          </section>
        ))}
      </div>
    </AnalyticsShell>
  );
}
