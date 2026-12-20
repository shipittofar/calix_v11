import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/admin/session";
import { SubjectDetail } from "@/components/admin/analytics/SubjectDetail";

export const metadata: Metadata = { title: "Visitor — visitor analytics" };
export const dynamic = "force-dynamic";

export default async function VisitorPage({ params, searchParams }: PageProps<"/admin/analytics/visitors/[id]">) {
  await requireAdmin("page");
  const { id } = await params;
  if (!/^[A-Za-z0-9_-]{8,40}$/.test(id)) notFound();
  const search = await searchParams;
  return <SubjectDetail subject={{ kind: "visitor", id }} confirmMissing={search.confirm === "missing"} />;
}
