import { SALES_AUTO_REFRESH_MS } from "./model";

export { SALES_AUTO_REFRESH_MS };

export function salesRefreshDue(
  lastSyncedAt: number | null | undefined,
  now = Date.now(),
  intervalMs = SALES_AUTO_REFRESH_MS,
) {
  if (!lastSyncedAt) return true;
  return now - lastSyncedAt >= intervalMs;
}

export function shouldAutoRefresh(options: {
  hidden: boolean;
  inFlight: boolean;
  lastSyncedAt: number | null | undefined;
  now?: number;
  intervalMs?: number;
  requireDue?: boolean;
}) {
  if (options.hidden || options.inFlight) return false;
  if (options.requireDue === false) return true;
  return salesRefreshDue(
    options.lastSyncedAt,
    options.now,
    options.intervalMs,
  );
}
