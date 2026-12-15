import { notFound } from "next/navigation";
import { clientSection } from "@/lib/client-sections";
import { ClientDesk } from "@/components/lifecycle/ClientDesk";

export default async function ClientDeskPage({
  params,
  searchParams,
}: {
  params: Promise<{ clientId: string; section: string }>;
  searchParams: Promise<{ period?: string }>;
}) {
  const { clientId, section } = await params;
  const active = clientSection(section);
  if (!active) notFound();
  const query = await searchParams;
  return (
    <div className="lh-page email-hub">
      <ClientDesk active={active.id} clientId={clientId} initialPeriod={query.period || ""} />
    </div>
  );
}
