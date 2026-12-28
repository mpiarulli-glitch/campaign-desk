import { requirePage } from "@/lib/page-gate";
import { reels, selections } from "@/lib/film-store";
import ScriptLibrary from "@/components/video/ScriptLibrary";
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ shoot?: string }>;
}) {
  await requirePage("page.production");
  const { shoot } = await searchParams;
  return (
    <ScriptLibrary initial={reels()} {...selections()} shoot={shoot || ""} />
  );
}
