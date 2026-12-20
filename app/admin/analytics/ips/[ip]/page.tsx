import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/admin/session";
import { SubjectDetail } from "@/components/admin/analytics/SubjectDetail";

export const metadata: Metadata = { title: "IP address — visitor analytics" };
export const dynamic = "force-dynamic";

export default async function IpPage({ params, searchParams }: PageProps<"/admin/analytics/ips/[ip]">) {
  await requireAdmin("page");
  let ip: string;
  try {
    ip = decodeURIComponent((await params).ip).slice(0, 64);
  } catch {
    notFound();
  }
  const search = await searchParams;
  return <SubjectDetail subject={{ kind: "ip", ip }} confirmMissing={search.confirm === "missing"} />;
}
