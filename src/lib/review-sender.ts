import { accessSubject } from "./auth";
import { allows, effectiveCampaignKind, type AccessSubject } from "./access";
import { campaignFitsKindScope } from "./campaigns";

export function maySendReview(who: AccessSubject | null, id: string): boolean {
  if (!who) return false;
  if (who.role === "admin") return true;
  return who.person === "kristine_turner" && !who.impersonating &&
    allows(who, "page.campaigns") &&
    campaignFitsKindScope(id, effectiveCampaignKind(who));
}

export async function canSendReview(id: string) {
  return maySendReview(await accessSubject(), id);
}
