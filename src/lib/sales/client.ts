import type {History} from "./call-history";
import { readSalesApiKey } from "./connection";
import {
  isContractLengthFieldName,
  LOCATION_ID,
  type Deal,
  type Call,
  type Appointment,
  type Task,
  type Pipeline,
} from "./model";
const BASE = "https://services.leadconnectorhq.com";
export class IncompleteExport extends Error {
  constructor(readonly records: Call[], readonly gaps: { start: string; end: string }[]) {
    super("Call export was incomplete. Unique call count differed from the export total.");
  }
}

// Space request starts across sales clients, including task scans and retries.
let queue = Promise.resolve();
let nextStart = 0;
function slot() {
  queue = queue.catch(() => {}).then(async () => {
    if (nextStart - performance.now() > 10000)
      throw Object.assign(new Error("GHL is rate limiting requests. Sales will retry automatically."), { status: 429 });
    while (nextStart > performance.now())
      await new Promise(resolve => setTimeout(resolve, nextStart - performance.now()));
    nextStart = performance.now() + 140;
  });
  return queue;
}

export function retryDelay(header: string | null, attempt: number) {
  const ms = header && /^\d+(\.\d+)?$/.test(header)
    ? Number(header) * 1000 : Date.parse(header || "") - Date.now();
  return Math.max(2000 * 2 ** attempt, Number.isFinite(ms) ? ms : 0);
}

export class SalesGhlClient {
  constructor(private token = readSalesApiKey()) {}
  async get<T>(
    path: string,
    params: Record<string, string> = {},
    version = "2021-07-28",
  ): Promise<T> {
    if (!this.token)
      throw new Error(
        "Connect GoHighLevel in Sales connection settings to load live data.",
      );
    const url = new URL(path, BASE);
    Object.entries(params).forEach(([k, v]) => {
      if (v) url.searchParams.set(k, v);
    });
    for (let attempt = 0; attempt < 3; attempt++) {
      await slot();
      let response:Response;
      try {response = await fetch(url, {
        headers: {
          Authorization: `Bearer ${this.token}`,
          Version: version,
          Accept: "application/json",
        },
        cache: "no-store",
        signal: AbortSignal.timeout(20000),
      });
      } catch(error) {
        if(attempt>=1)throw error;
        await new Promise(resolve=>setTimeout(resolve,1000));
        continue;
      }
      if (response.status === 429) {
        const delay = retryDelay(response.headers.get("retry-after"), attempt);
        nextStart = Math.max(nextStart, performance.now() + delay);
        if (attempt < 2 && delay <= 10000) continue;
      } else if (response.status >= 500 && attempt < 2) {
        await new Promise(resolve => setTimeout(resolve, 1000 * (attempt + 1)));
        continue;
      }
      if (!response.ok) {
        const error = new Error(
          response.status === 429
            ? "GHL is rate limiting requests. Sales will retry automatically."
            : `GHL ${response.status} on ${path.split("/").slice(0, 3).join("/")}. Check integration scopes and access.`,
        ) as Error & { status?: number };
        error.status = response.status;
        throw error;
      }
      return response.json();
    }
    throw new Error("GHL is temporarily unavailable.");
  }
  async users() {
    return (
      await this.get<{
        users: {
          id: string;
          name?: string;
          firstName?: string;
          lastName?: string;
          phone?: string;
        }[];
      }>("/users/", { locationId: LOCATION_ID })
    ).users;
  }
  // Field ID for "Contract Length". GHL_CONTRACT_LENGTH_FIELD_ID wins; otherwise it is
  // looked up by name, which needs the locations/customFields.readonly scope.
  async contractLengthFieldId(name: string) {
    const configured = process.env.GHL_CONTRACT_LENGTH_FIELD_ID?.trim();
    if (configured) return configured;
    const r = await this.get<{
      customFields?: { id: string; name?: string; model?: string }[];
    }>(`/locations/${LOCATION_ID}/customFields`, { model: "opportunity" });
    const match = (r.customFields || []).find(
      (f) =>
        f.name?.trim().toLowerCase() === name.toLowerCase() ||
        isContractLengthFieldName(f.name) ||
        isContractLengthFieldName(
          (f as { fieldKey?: string; key?: string }).fieldKey ||
            (f as { key?: string }).key,
        ),
    );
    if (!match) throw new Error(`No opportunity custom field named ${name}.`);
    return match.id;
  }
  async documents(dateFrom: string, dateTo: string) {
    const out: import("./agreements").AgreementDocument[] = [];
    for (let skip = 0; skip < 2000; skip += 50) {
      const r = await this.get<{
        documents?: {
          _id?: string;
          documentId?: string;
          status?: string[] | string;
          deleted?: boolean;
          createdAt?: string;
          updatedAt?: string;
          recipients?: { id?: string; role?: string; hasCompleted?: boolean }[];
          links?: { createdBy?: string }[];
        }[];
        total?: number;
      }>(
        "/proposals/document",
        {
          locationId: LOCATION_ID,
          limit: "50",
          skip: String(skip),
          dateFrom,
          dateTo,
        },
        "v3",
      );
      if (!Array.isArray(r.documents))
        throw new Error("Unexpected documents response.");
      for (const doc of r.documents) {
        out.push({
          id: doc.documentId || doc._id || "",
          status: Array.isArray(doc.status)
            ? doc.status
            : doc.status
              ? [doc.status]
              : [],
          deleted: doc.deleted,
          createdAt: doc.createdAt,
          updatedAt: doc.updatedAt,
          createdBy: doc.links?.find((l) => l.createdBy)?.createdBy,
          recipients: doc.recipients,
        });
      }
      if (!r.documents.length || out.length >= (r.total ?? out.length))
        return out.filter((d) => d.id);
    }
    throw new Error("Document scan exceeded safety limit; no partial totals shown.");
  }
  async pipelines() {
    return (
      await this.get<{ pipelines: Pipeline[] }>("/opportunities/pipelines", {
        locationId: LOCATION_ID,
      })
    ).pipelines;
  }
  async opportunities() {
    const out: Deal[] = [];
    let cursor = "",
      id = "";
    for (let page = 0; page < 1000; page++) {
      const r = await this.get<{
        opportunities: Deal[];
        meta: {
          nextPageUrl?: string;
          startAfter?: number;
          startAfterId?: string;
        };
      }>("/opportunities/search", {
        location_id: LOCATION_ID,
        limit: "100",
        startAfter: cursor,
        startAfterId: id,
      });
      if (!Array.isArray(r.opportunities))
        throw new Error("Unexpected opportunities response.");
      out.push(...r.opportunities);
      if (!r.meta?.nextPageUrl)
        return [...new Map(out.map((x) => [x.id, x])).values()];
      const next = String(r.meta.startAfter || "");
      if (!next || (next === cursor && id === r.meta.startAfterId))
        throw new Error("Opportunity pagination did not advance.");
      cursor = next;
      id = r.meta.startAfterId || "";
    }
    throw new Error(
      "Opportunity scan exceeded safety limit; no partial totals shown.",
    );
  }
  async appointments(start: string, end: string, calendarId: string) {
    const r = await this.get<{ events: Appointment[] }>("/calendars/events", {
      locationId: LOCATION_ID,
      calendarId,
      startTime: String(Date.parse(start)),
      endTime: String(Date.parse(end)),
    });
    if (!Array.isArray(r.events))
      throw new Error("Unexpected calendar response.");
    return r.events;
  }
  async contacts() {
    const out: { id: string }[] = [];
    let after = "",
      id = "";
    for (let page = 0; page < 1000; page++) {
      const r = await this.get<{
        contacts: { id: string }[];
        meta: {
          nextPageUrl?: string;
          startAfter?: number;
          startAfterId?: string;
        };
      }>("/contacts/", {
        locationId: LOCATION_ID,
        limit: "100",
        startAfter: after,
        startAfterId: id,
      });
      if (!Array.isArray(r.contacts))
        throw new Error("Unexpected contacts response.");
      out.push(...r.contacts);
      if (!r.meta?.nextPageUrl) return out;
      const next = String(r.meta.startAfter || "");
      if (!next || (next === after && id === r.meta.startAfterId))
        throw new Error("Contact pagination did not advance.");
      after = next;
      id = r.meta.startAfterId || "";
    }
    throw new Error("Contact scan exceeded safety limit.");
  }
  async tasks() {
    const contacts = await this.contacts();
    const deadline = Date.now() + 25_000;
    const batches = await mapLimit(contacts, 4, async (c) => {
      if (Date.now() > deadline)
        throw new Error(
          "Follow-up task sync timed out. Refresh to try again.",
        );
      const r = await this.get<{ tasks: Task[] }>(
        `/contacts/${encodeURIComponent(c.id)}/tasks`,
      );
      if (!Array.isArray(r.tasks))
        throw new Error("Unexpected tasks response.");
      return r.tasks.map((t) => ({ ...t, contactId: c.id }));
    });
    return batches.flat();
  }
  async calls(since: string, history?: History) {
    // Freeze the upper bound across all retries. Adjacent queries share
    // their boundary, so an inclusive endpoint can return the same ID twice.
    const end = new Date().toISOString();
    const gaps: IncompleteExport["gaps"] = [];
    let splits = 0;
    const deadline = Date.now() + 30000;
    const read = async (
      start: string,
      stop: string,
      missing: IncompleteExport["gaps"],
    ): Promise<Call[]> => {
      const cached = history?.read(start, stop);
      if (cached && !cached.split && cached.fresh) return cached.calls;
      const a = Date.parse(start),
        b = Date.parse(stop);
      if (!cached?.split) {
        try {
          const rows = await this.callWindow(start, stop);
          history?.save(start, stop, rows);
          return rows;
        } catch (error) {
          if (!(error instanceof IncompleteExport)) throw error;
          if (b - a <= 3600000 || splits >= 8 || Date.now() >= deadline) {
            missing.push(...error.gaps);
            return error.records;
          }
          splits++;
          history?.save(start, stop, null);
        }
      }
      const middle = new Date(Math.floor((a + b) / 2)).toISOString();
      const before = missing.length;
      const left = await read(start, middle, missing);
      const right = await read(middle, stop, missing);
      const merged = new Map(left.map((call) => [call.id, call]));
      for (const call of right) merged.set(call.id, call);
      const rows = [...merged.values()];
      if (missing.length === before) history?.save(start, stop, rows);
      return rows;
    };
    // Never spend the retry budget paging through a month-sized export.
    // Bound concurrency and merge overlapping endpoints by call ID.
    const span = 3 * 86400000;
    const windows: [string, string][] = [];
    let start = since;
    while (Date.parse(end) - Date.parse(start) > span) {
      const stop = new Date(Date.parse(start) + span).toISOString();
      windows.push([start, stop]);
      start = stop;
    }
    if (history) {
      // Give the last few days stable boundaries too. Only today's tail
      // and the most recently closed hour need a live read every refresh.
      for (const size of [86400000, 3600000]) {
        const cut = new Date(
          Math.floor(Date.parse(end) / size) * size,
        ).toISOString();
        if (Date.parse(cut) > Date.parse(start) && cut < end) {
          windows.push([start, cut]);
          start = cut;
        }
      }
    }
    windows.push([start, end]);
    const batches = await mapLimit(windows, 2, async ([from, to]) => {
      const missing: IncompleteExport["gaps"] = [];
      const rows = await read(from, to, missing);
      if (missing.length) {
        const prior = history?.fallback(from, to);
        if (prior) return prior;
        gaps.push(...missing);
      }
      return rows;
    });
    const unique = new Map<string, Call>();
    for (const batch of batches)
      for (const call of batch) unique.set(call.id, call);
    if (gaps.length) throw new IncompleteExport([...unique.values()], gaps);
    return [...unique.values()];
  }

  private async callWindow(since: string, endDate: string) {
    // Export every call directly; conversation-by-conversation reads can take minutes
    // and miss records whose conversation search index is not current.
    const out = new Map<string, Call>();
    const seenCursors = new Set<string>();
    let cursor = "";
    let expectedTotal: number | undefined;
    for (let page = 0; page < 1000; page++) {
      const r = await this.get<{
        messages: Call[];
        nextCursor?: string | null;
        total: number;
      }>("/conversations/messages/export", {
        locationId: LOCATION_ID,
        channel: "Call",
        limit: "1000",
        sortBy: "createdAt",
        sortOrder: "desc",
        startDate: since,
        endDate,
        cursor,
      });
      if (!Array.isArray(r.messages) || !Number.isFinite(r.total))
        throw new Error("Unexpected call export response.");
      if (expectedTotal === undefined) expectedTotal = r.total;
      for (const call of r.messages) {
        if (
          !call.id ||
          !Number.isFinite(Date.parse(call.dateAdded)) ||
          !["inbound", "outbound"].includes(call.direction)
        )
          throw new Error(
            "A call record is missing attribution or timestamp fields; totals unavailable.",
          );
        out.set(call.id, call);
      }
      if (!r.nextCursor) {
        if (out.size !== expectedTotal) throw new IncompleteExport([...out.values()], [{start: since, end: endDate}]);
        return [...out.values()];
      }
      if (seenCursors.has(r.nextCursor))
        throw new Error(
          "Call export cursor did not advance; totals unavailable.",
        );
      seenCursors.add(r.nextCursor);
      cursor = r.nextCursor;
    }
    throw new Error(
      "Call export exceeded safety limit; no partial totals shown.",
    );
  }
}
async function mapLimit<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let index = 0;
  let failed = false;
  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, async () => {
      while (!failed) {
        const i = index++;
        if (i >= items.length) break;
        try {
          results[i] = await fn(items[i]);
        } catch (e) {
          failed = true;
          throw e;
        }
      }
    }),
  );
  return results;
}
