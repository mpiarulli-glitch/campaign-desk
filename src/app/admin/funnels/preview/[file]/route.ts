import { can } from "@/lib/auth";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
export async function GET(
  _: Request,
  { params }: { params: Promise<{ file: string }> },
) {
  const { file } = await params;
  if (
    !/^\d{1,2}-(wide|phone)(-step)?\.jpg$/.test(file) ||
    !(await can("page.funnels"))
  )
    return new Response(null, { status: 404 });
  const data = await readFile(
    join(process.cwd(), "funnel-previews", file),
  ).catch(() => null);
  return data
    ? new Response(new Uint8Array(data), {
        headers: {
          "Content-Type": "image/jpeg",
          "Cache-Control": "private, no-store",
        },
      })
    : new Response(null, { status: 404 });
}
