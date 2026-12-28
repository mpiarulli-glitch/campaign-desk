import { notFound } from "next/navigation";
import { readSheet } from "@/lib/video-store";
import Reader from "@/components/video/Reader";
export const dynamic = "force-dynamic";
export const metadata = {
  title: "Video shoot sheet · MEG",
  robots: { index: false, follow: false },
  referrer: "no-referrer" as const,
};
export default async function Page({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const data = readSheet(token);
  if (!data) notFound();
  return <Reader {...data} token={token} />;
}
