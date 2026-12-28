import { requirePage } from "@/lib/page-gate";
import { library, reviews } from "@/lib/video-store";
import Studio from "@/components/video/Studio";
export default async function Page() {
  await requirePage("page.production");
  return <Studio initial={library()} notes={reviews()} />;
}
