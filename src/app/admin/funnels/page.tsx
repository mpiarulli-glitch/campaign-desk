import { requirePage } from "@/lib/page-gate";
import { getDb } from "@/lib/db";
import { catalog } from "./catalog";
import Library from "./Library";
export const dynamic = "force-dynamic";
export default async function Funnels() {
  await requirePage("page.funnels");
  const read = getDb().prepare("SELECT value FROM app_settings WHERE key=?");
  return (
    <Library
      initial={catalog.map((x) => {
        const row = read.get("funnels:v1:" + x.id) as
          { value: string } | undefined;
        return row
          ? JSON.parse(row.value)
          : { version: 0, extra: [], tests: {} };
      })}
    />
  );
}
