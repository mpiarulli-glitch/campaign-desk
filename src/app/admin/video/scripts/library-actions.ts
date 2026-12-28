"use server";
import { can, sessionUserSlug } from "@/lib/auth";
import { personLabel } from "@/lib/people";
import { addReel, updateReel } from "@/lib/film-store";
import type { Change } from "@/lib/film";
async function actor() {
  const slug = await sessionUserSlug();
  if (!slug || !(await can("page.production"))) throw Error("Unauthorized");
  return personLabel(slug);
}
export async function createPack(
  client: string,
  booking: string,
  title: string,
  raw: string,
) {
  await actor();
  return addReel(client, booking, title, raw);
}
export async function mutatePack(id: number, version: number, action: Change) {
  return updateReel(id, version, action, await actor());
}
