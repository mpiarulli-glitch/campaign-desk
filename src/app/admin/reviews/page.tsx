import { requirePage } from "@/lib/page-gate";
import { ReviewInbox } from "@/components/reviews/ReviewInbox";
export const metadata = { title: "Review inbox | Campaign Desk" };
export default async function ReviewsPage() {
  await requirePage("page.campaigns");
  return (
    <main className="container container-wide stack">
      <h1 className="h1">Review inbox</h1>
      <p className="muted">
        Team includes all reviews and revisions you can access.
      </p>
      <ReviewInbox />
    </main>
  );
}
