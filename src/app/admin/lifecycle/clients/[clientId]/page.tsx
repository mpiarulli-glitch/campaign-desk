import { ClientDesk } from "@/components/lifecycle/ClientDesk";

export default async function ClientDeskPage({
  params,
  searchParams,
}: {
  params: Promise<{ clientId: string }>;
  searchParams: Promise<{ period?: string }>;
}) {
  const { clientId } = await params;
  const query = await searchParams;
  return (
    <div className="lh-page email-hub">
      <ClientDesk clientId={clientId} initialPeriod={query.period || ""} />
    </div>
  );
}
