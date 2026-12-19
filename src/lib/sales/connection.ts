import { getDb, nowIso } from "../db";
import { encryptSecret, decryptSecret } from "../secrets";
const KEY = "sales_ghl_api_key";
export function readSalesApiKey(): string | undefined {
  const row = getDb()
    .prepare("SELECT value FROM app_settings WHERE key = ?")
    .get(KEY) as { value: string } | undefined;
  if (row) {
    const token = decryptSecret(row.value);
    if (!token) throw new Error("Reconnect GHL in Sales connection settings.");
    return token;
  }
  return process.env.GHL_API_KEY || undefined;
}
export function salesConnectionStatus() {
  const row = getDb()
    .prepare("SELECT updated_at FROM app_settings WHERE key = ?")
    .get(KEY) as { updated_at: string } | undefined;
  return {
    configured: !!row || !!process.env.GHL_API_KEY,
    source: row ? "saved" : process.env.GHL_API_KEY ? "environment" : null,
    updatedAt: row?.updated_at || null,
  };
}
export function saveSalesApiKey(token: string) {
  const encrypted = encryptSecret(token);
  getDb()
    .prepare(
      `INSERT INTO app_settings (key,value,updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at`,
    )
    .run(KEY, encrypted, nowIso());
}
