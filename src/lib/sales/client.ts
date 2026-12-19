import { readSalesApiKey } from "./connection";
import {
  LOCATION_ID,
  type Deal,
  type Call,
  type Appointment,
  type Task,
  type Pipeline,
} from "./model";
const BASE = "https://services.leadconnectorhq.com";
export class SalesGhlClient {
  constructor(private token = readSalesApiKey()) {}
  async get<T>(path: string, params: Record<string, string> = {}): Promise<T> {
    if (!this.token)
      throw new Error(
        "Connect GoHighLevel in Sales connection settings to load live data.",
      );
    const url = new URL(path, BASE);
    Object.entries(params).forEach(([k, v]) => {
      if (v) url.searchParams.set(k, v);
    });
    for (let attempt = 0; attempt < 3; attempt++) {
      const response = await fetch(url, {
        headers: {
          Authorization: `Bearer ${this.token}`,
          Version: "2021-07-28",
          Accept: "application/json",
        },
        cache: "no-store",
        signal: AbortSignal.timeout(20000),
      });
      if ((response.status === 429 || response.status >= 500) && attempt < 2) {
        await new Promise((r) =>
          setTimeout(
            r,
            Math.min(
              5000,
              Number(response.headers.get("retry-after") || 1) * 1000,
            ) *
              (attempt + 1),
          ),
        );
        continue;
      }
      if (!response.ok)
        throw new Error(
          `GHL ${response.status} on ${path.split("/").slice(0, 3).join("/")}. Check integration scopes and access.`,
        );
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
    const batches = await mapLimit(contacts, 4, async (c) => {
      const r = await this.get<{ tasks: Task[] }>(
        `/contacts/${encodeURIComponent(c.id)}/tasks`,
      );
      if (!Array.isArray(r.tasks))
        throw new Error("Unexpected tasks response.");
      return r.tasks.map((t) => ({ ...t, contactId: c.id }));
    });
    return batches.flat();
  }
  async calls(since: string) {
    const conversations: { id: string; lastMessageDate: number }[] = [];
    let cursor = "";
    for (let page = 0; ; page++) {
      if (page >= 1000)
        throw new Error("Conversation scan exceeded safety limit.");
      const r = await this.get<{
        conversations: { id: string; lastMessageDate: number }[];
      }>("/conversations/search", {
        locationId: LOCATION_ID,
        limit: "100",
        sort: "desc",
        sortBy: "last_message_date",
        startAfterDate: cursor,
      });
      if (!Array.isArray(r.conversations))
        throw new Error("Unexpected conversations response.");
      conversations.push(
        ...r.conversations.filter(
          (c) => c.lastMessageDate >= Date.parse(since),
        ),
      );
      if (
        r.conversations.length < 100 ||
        r.conversations.at(-1)!.lastMessageDate < Date.parse(since)
      )
        break;
      const next = String(r.conversations.at(-1)!.lastMessageDate);
      if (cursor === next)
        throw new Error(
          "Conversation cursor did not advance; call totals unavailable.",
        );
      cursor = next;
    }
    const calls = await mapLimit(
      [...new Map(conversations.map((c) => [c.id, c])).values()],
      4,
      async (c) => {
        const out: Call[] = [];
        let last = "";
        for (let page = 0; page < 1000; page++) {
          const r = await this.get<{
            messages: {
              messages: Call[];
              nextPage: boolean;
              lastMessageId: string;
            };
          }>(`/conversations/${encodeURIComponent(c.id)}/messages`, {
            limit: "100",
            type: "TYPE_CALL",
            lastMessageId: last,
          });
          if (!Array.isArray(r.messages?.messages))
            throw new Error("Unexpected call messages response.");
          out.push(
            ...r.messages.messages.filter(
              (m) => Date.parse(m.dateAdded) >= Date.parse(since),
            ),
          );
          if (
            !r.messages.nextPage ||
            r.messages.messages.some(
              (m) => Date.parse(m.dateAdded) < Date.parse(since),
            )
          )
            return out;
          if (!r.messages.lastMessageId || last === r.messages.lastMessageId)
            throw new Error("Call pagination did not advance.");
          last = r.messages.lastMessageId;
        }
        throw new Error("Call scan exceeded safety limit.");
      },
    );
    return [...new Map(calls.flat().map((c) => [c.id, c])).values()];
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
