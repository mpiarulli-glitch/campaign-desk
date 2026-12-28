"use server";
import { can } from "@/lib/auth";
import { saveOffer, removeOffer } from "@/lib/video-store";
import type { Offer } from "@/lib/video-script";
export async function save(input: Offer, id: number, version: number) {
  if (!(await can("page.production"))) throw Error("Unauthorized");
  return saveOffer(input, id, version);
}
export async function remove(id: number, version: number) {
  if (!(await can("page.production"))) throw Error("Unauthorized");
  return removeOffer(id, version);
}
import { sessionUserSlug } from "@/lib/auth";
import { personLabel } from "@/lib/people";
import { reviews, postReview, resolveReview } from "@/lib/video-store";
export async function feedback(
  action:
    | { id: number; done: boolean }
    | {
        offer: number;
        version: number;
        angle: number;
        part: number;
        message: string;
      }
    | null,
) {
  const slug = await sessionUserSlug();
  if (!slug || !(await can("page.production"))) throw Error("Unauthorized");
  if (action) {
    if ("offer" in action)
      postReview(
        action.offer,
        action.version,
        action.angle,
        action.part,
        personLabel(slug),
        action.message,
      );
    else resolveReview(action.id, action.done);
  }
  return reviews();
}

import { generateVideo } from "@/lib/video-generate";
import type { Brief } from "@/lib/video-brief";
export async function generate(brief: Brief, wpm: number, offline: boolean) {
  if (!(await can("page.production"))) throw Error("Unauthorized");
  try {
    return await generateVideo(brief, wpm, offline);
  } catch {
    return null;
  }
}
