"use server";
import { setShot } from "@/lib/video-store";
export async function checkShot(
  token: string,
  version: number,
  i: number,
  done: boolean,
) {
  return setShot(token, version, i, done);
}
