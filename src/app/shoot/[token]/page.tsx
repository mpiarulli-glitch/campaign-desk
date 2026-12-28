import { publicReel } from "@/lib/film-store";
import Takes from "@/components/video/Takes";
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
  searchParams,
}: {
  searchParams: Promise<{ angle?: string }>;
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const pack = publicReel(token);
  if (pack) return <Takes {...pack} />;
  const data = readSheet(token);
  if (!data) notFound();
  const { angle } = await searchParams;
  const index =
    typeof angle === "string" && /^(10|[1-9])$/.test(angle)
      ? Number(angle) - 1
      : undefined;
  return <Reader key={index} initialHook={index} {...data} token={token} />;
}
