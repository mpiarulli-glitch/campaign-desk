import { notFound } from "next/navigation";
import { SalesDashboard } from "@/components/sales/SalesDashboard";
import { validSalesShare } from "@/lib/sales/sharing";
export const dynamic = "force-dynamic";
export const metadata = {
  title: "Road to $10M | MEG",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};
export default async function SharedSales({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  if (!validSalesShare(token)) notFound();
  return <SalesDashboard shareToken={token} />;
}
