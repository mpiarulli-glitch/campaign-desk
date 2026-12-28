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
