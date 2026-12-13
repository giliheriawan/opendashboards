import { TablesPage } from "@/components/connections/tables-page";
import { Suspense } from "react";

export const metadata = { title: "Tables" };

export default function Page({ params }: { params: Promise<{ orgId: string; connectionId: string }> }) {
  return <Suspense fallback={<p className="p-6">Loading tables…</p>}><Content params={params} /></Suspense>;
}

async function Content({ params }: { params: Promise<{ orgId: string; connectionId: string }> }) {
  const { orgId, connectionId } = await params;
  return <TablesPage orgId={orgId} connectionId={connectionId} />;
}
