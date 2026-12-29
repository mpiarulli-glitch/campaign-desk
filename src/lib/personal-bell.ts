import {
  accountManagerSlugFromOwner,
  resolvedReviewAssignee,
} from "./campaign-review-queue";
export type Responsibility = {
  internal_review_assignee: string;
  email_owner: string | null;
  account_manager: string | null;
};
export function responsibleForAlert(
  c: Responsibility,
  slug: string,
  internal: boolean,
) {
  if (!slug) return false;
  const manager = accountManagerSlugFromOwner(c.account_manager);
  if (!internal) return c.email_owner === slug || manager === slug;
  const reviewer = resolvedReviewAssignee(c)
    .toLowerCase()
    .replaceAll(" ", "_")
    .replace(/^christine_turner$/, "kristine_turner");
  return (reviewer || manager) === slug;
}
