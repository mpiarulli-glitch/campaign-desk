import { createHash, randomBytes } from "node:crypto";
import { nanoid } from "nanoid";
import { getDb, nowIso } from "./db";

export type IntelligenceActor = {
  id: string;
  bot: boolean;
  global: boolean;
  clients: string[] | null;
  write: boolean;
  owner?: boolean;
};
export type KnowledgeRecord = {
  id: string;
  kind: "document" | "learning";
  title: string;
  body: string;
  scope: "department" | "industry" | "account";
  scopeId: string;
  status: "draft" | "proposed" | "approved" | "archived";
  tags: string[];
  evidence: string;
  hypothesis: string;
  outcome: string;
  interpretation: string;
  nextAction: string;
  confidence: "low" | "medium" | "high";
  author: string;
  updatedBy: string;
  version: number;
  createdAt: string;
  updatedAt: string;
};
export class IntelligenceError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}
const initialized = new WeakSet<object>();
function db() {
  const d = getDb();
  if (!initialized.has(d)) {
    d.exec(`CREATE TABLE IF NOT EXISTS lifecycle_industries (id TEXT PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE UNIQUE, created_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS lifecycle_industry_accounts (client_id TEXT PRIMARY KEY REFERENCES rev_clients(id), industry_id TEXT NOT NULL REFERENCES lifecycle_industries(id));
      CREATE TABLE IF NOT EXISTS lifecycle_knowledge_records (id TEXT PRIMARY KEY, record_json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS lifecycle_knowledge_versions (record_id TEXT NOT NULL, version INTEGER NOT NULL, record_json TEXT NOT NULL, PRIMARY KEY(record_id,version));
      CREATE TABLE IF NOT EXISTS lifecycle_knowledge_bots (id TEXT PRIMARY KEY, name TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, client_ids TEXT NOT NULL, global_access INTEGER NOT NULL, can_write INTEGER NOT NULL, revoked_at TEXT, created_at TEXT NOT NULL, last_used_at TEXT);
      CREATE INDEX IF NOT EXISTS lifecycle_industry_accounts_industry ON lifecycle_industry_accounts(industry_id);`);
    initialized.add(d);
  }
  return d;
}
export function intelligenceClients(actor: IntelligenceActor) {
  return (
    db()
      .prepare(
        "SELECT id,name FROM rev_clients WHERE archived_at IS NULL ORDER BY name",
      )
      .all() as { id: string; name: string }[]
  ).filter((c) => actor.clients === null || actor.clients.includes(c.id));
}
export function intelligenceIndustries(actor: IntelligenceActor) {
  const clients = intelligenceClients(actor);
  const assignments = db()
    .prepare("SELECT client_id,industry_id FROM lifecycle_industry_accounts")
    .all() as { client_id: string; industry_id: string }[];
  return (
    db()
      .prepare("SELECT id,name FROM lifecycle_industries ORDER BY name")
      .all() as { id: string; name: string }[]
  )
    .map((i) => ({
      ...i,
      clients: clients.filter((c) =>
        assignments.some((a) => a.client_id === c.id && a.industry_id === i.id),
      ),
    }))
    .filter((i) => actor.global || i.clients.length);
}
export function createIndustry(actor: IntelligenceActor, name: unknown) {
  if (!actor.write || !actor.global || actor.bot)
    throw new IntelligenceError(
      "Only department team members can manage industries.",
      403,
    );
  const clean = text(name, 100, true);
  const existing = db()
    .prepare(
      "SELECT id,name FROM lifecycle_industries WHERE name = ? COLLATE NOCASE",
    )
    .get(clean);
  if (existing) return existing;
  const row = { id: nanoid(12), name: clean };
  db()
    .prepare("INSERT INTO lifecycle_industries VALUES (?,?,?)")
    .run(row.id, row.name, nowIso());
  return row;
}
export function assignIndustry(
  actor: IntelligenceActor,
  clientId: unknown,
  industryId: unknown,
) {
  if (!actor.write || !actor.global || actor.bot)
    throw new IntelligenceError(
      "Only department team members can group accounts.",
      403,
    );
  const client = intelligenceClients(actor).find((c) => c.id === clientId);
  if (!client) throw new IntelligenceError("Account not found.", 404);
  if (industryId === "") {
    db()
      .prepare("DELETE FROM lifecycle_industry_accounts WHERE client_id=?")
      .run(client.id);
    return;
  }
  if (
    !db()
      .prepare("SELECT id FROM lifecycle_industries WHERE id=?")
      .get(text(industryId, 80, true))
  )
    throw new IntelligenceError("Industry not found.", 404);
  db()
    .prepare(
      "INSERT INTO lifecycle_industry_accounts VALUES (?,?) ON CONFLICT(client_id) DO UPDATE SET industry_id=excluded.industry_id",
    )
    .run(client.id, industryId);
}
function text(value: unknown, max: number, required = false): string {
  if (value === undefined || value === null) {
    if (required) throw new IntelligenceError("A required field is missing.");
    return "";
  }
  if (typeof value !== "string" || value.length > max)
    throw new IntelligenceError(`Text must be at most ${max} characters.`);
  const result = value.trim();
  if (required && !result)
    throw new IntelligenceError("A required field is empty.");
  return result;
}
function readable(actor: IntelligenceActor, r: KnowledgeRecord) {
  if (r.scope === "account")
    return actor.clients === null || actor.clients.includes(r.scopeId);
  if (!actor.global)
    return (
      r.status === "approved" &&
      (r.scope === "department" ||
        intelligenceIndustries(actor).some((i) => i.id === r.scopeId))
    );
  return true;
}
function writable(actor: IntelligenceActor, r: KnowledgeRecord) {
  return (
    actor.write &&
    (r.scope === "account"
      ? actor.clients === null || actor.clients.includes(r.scopeId)
      : actor.global)
  );
}
export function listKnowledge(
  actor: IntelligenceActor,
  filters: {
    q?: string;
    kind?: string;
    scope?: string;
    scopeId?: string;
    status?: string;
  } = {},
) {
  const needle = (filters.q || "").toLowerCase().slice(0, 300);
  return (
    db()
      .prepare("SELECT record_json FROM lifecycle_knowledge_records")
      .all() as { record_json: string }[]
  )
    .map((row) => JSON.parse(row.record_json) as KnowledgeRecord)
    .filter(
      (r) =>
        readable(actor, r) &&
        (!filters.kind || r.kind === filters.kind) &&
        (!filters.scope || r.scope === filters.scope) &&
        (!filters.scopeId || r.scopeId === filters.scopeId) &&
        (!filters.status || r.status === filters.status) &&
        (!needle ||
          [r.title, r.body, r.tags.join(" "), r.outcome, r.interpretation]
            .join(" ")
            .toLowerCase()
            .includes(needle)),
    )
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}
export function getKnowledge(actor: IntelligenceActor, id: string) {
  const row = db()
    .prepare("SELECT record_json FROM lifecycle_knowledge_records WHERE id=?")
    .get(id) as { record_json: string } | undefined;
  const record = row ? (JSON.parse(row.record_json) as KnowledgeRecord) : null;
  if (!record || !readable(actor, record))
    throw new IntelligenceError("Record not found.", 404);
  return record;
}
export function knowledgeHistory(actor: IntelligenceActor, id: string) {
  getKnowledge(actor, id);
  return (
    db()
      .prepare(
        "SELECT record_json FROM lifecycle_knowledge_versions WHERE record_id=? ORDER BY version DESC",
      )
      .all(id) as { record_json: string }[]
  )
    .map((r) => JSON.parse(r.record_json) as KnowledgeRecord)
    .filter((r) => readable(actor, r));
}
export function saveKnowledge(
  actor: IntelligenceActor,
  input: Record<string, unknown>,
  id?: string,
) {
  const old = id ? getKnowledge(actor, id) : null;
  if (old && !writable(actor, old))
    throw new IntelligenceError("You cannot change this record.", 403);
  if (old && input.version !== old.version)
    throw new IntelligenceError(
      "This record changed. Reload before saving.",
      409,
    );
  const merged = { ...old, ...input };
  if (
    !["document", "learning"].includes(String(merged.kind)) ||
    !["department", "industry", "account"].includes(String(merged.scope)) ||
    !["draft", "proposed", "approved", "archived"].includes(
      String(merged.status),
    ) ||
    !["low", "medium", "high"].includes(String(merged.confidence))
  )
    throw new IntelligenceError(
      "Choose valid type, scope, status and confidence.",
    );
  const now = nowIso();
  const r: KnowledgeRecord = {
    id: old?.id || nanoid(14),
    kind: merged.kind as KnowledgeRecord["kind"],
    scope: merged.scope as KnowledgeRecord["scope"],
    scopeId: text(merged.scopeId, 80),
    title: text(merged.title, 200, true),
    body: text(merged.body, 60000),
    status: merged.status as KnowledgeRecord["status"],
    tags: [],
    evidence: text(merged.evidence, 8000),
    hypothesis: text(merged.hypothesis, 8000),
    outcome: text(merged.outcome, 8000),
    interpretation: text(merged.interpretation, 8000),
    nextAction: text(merged.nextAction, 8000),
    confidence: merged.confidence as KnowledgeRecord["confidence"],
    author: old?.author || actor.id,
    updatedBy: actor.id,
    version: (old?.version || 0) + 1,
    createdAt: old?.createdAt || now,
    updatedAt: now,
  };
  if (!Array.isArray(merged.tags) || merged.tags.length > 20)
    throw new IntelligenceError("Use up to 20 tags.");
  r.tags = [...new Set(merged.tags.map((t) => text(t, 60, true)))];
  if (r.scope === "department") r.scopeId = "";
  if (
    r.scope === "account" &&
    !intelligenceClients(actor).some((c) => c.id === r.scopeId)
  )
    throw new IntelligenceError("Account not found.", 404);
  if (
    r.scope === "industry" &&
    !intelligenceIndustries(actor).some((i) => i.id === r.scopeId)
  )
    throw new IntelligenceError("Industry not found.", 404);
  if (!writable(actor, r))
    throw new IntelligenceError("This scope is outside your permissions.", 403);
  if (actor.bot && (r.status === "approved" || old?.status === "approved"))
    throw new IntelligenceError(
      "Bots must propose changes for human review.",
      403,
    );
  if (r.status === "approved" && !actor.global)
    throw new IntelligenceError(
      "A department reviewer must approve this record.",
      403,
    );
  if (
    r.kind === "learning" &&
    (!r.outcome || !r.interpretation || !r.nextAction)
  )
    throw new IntelligenceError(
      "Add the result, interpretation and next action.",
    );
  if (
    r.kind === "learning" &&
    ["proposed", "approved"].includes(r.status) &&
    !r.evidence
  )
    throw new IntelligenceError(
      "Link or describe the source evidence before proposing this learning.",
    );
  db().transaction(() => {
    if (old) {
      const result = db()
        .prepare(
          "UPDATE lifecycle_knowledge_records SET record_json=? WHERE id=? AND json_extract(record_json,'$.version')=?",
        )
        .run(JSON.stringify(r), r.id, old.version);
      if (!result.changes)
        throw new IntelligenceError(
          "This record changed. Reload before saving.",
          409,
        );
    } else
      db()
        .prepare("INSERT INTO lifecycle_knowledge_records VALUES (?,?)")
        .run(r.id, JSON.stringify(r));
    db()
      .prepare("INSERT INTO lifecycle_knowledge_versions VALUES (?,?,?)")
      .run(r.id, r.version, JSON.stringify(r));
  })();
  return r;
}
export function listKnowledgeBots(actor: IntelligenceActor) {
  if (!actor.owner) throw new IntelligenceError("Owner access required.", 403);
  return db()
    .prepare(
      "SELECT id,name,client_ids,global_access,can_write,revoked_at,created_at,last_used_at FROM lifecycle_knowledge_bots ORDER BY created_at DESC",
    )
    .all();
}
export function createKnowledgeBot(
  actor: IntelligenceActor,
  input: Record<string, unknown>,
) {
  if (!actor.owner) throw new IntelligenceError("Owner access required.", 403);
  const name = text(input.name, 100, true);
  if (
    !Array.isArray(input.clientIds) ||
    input.clientIds.some(
      (id) =>
        typeof id !== "string" ||
        !intelligenceClients(actor).some((c) => c.id === id),
    )
  )
    throw new IntelligenceError("Choose valid accounts.");
  if (
    typeof input.globalAccess !== "boolean" ||
    typeof input.canWrite !== "boolean"
  )
    throw new IntelligenceError("Choose explicit bot permissions.");
  if (!input.globalAccess && !input.clientIds.length)
    throw new IntelligenceError(
      "Choose at least one account or department access.",
    );
  const token = `cdk_${randomBytes(32).toString("base64url")}`,
    id = nanoid(14);
  db()
    .prepare(
      "INSERT INTO lifecycle_knowledge_bots (id,name,token_hash,client_ids,global_access,can_write,created_at) VALUES (?,?,?,?,?,?,?)",
    )
    .run(
      id,
      name,
      createHash("sha256").update(token).digest("hex"),
      JSON.stringify([...new Set(input.clientIds)]),
      Number(input.globalAccess),
      Number(input.canWrite),
      nowIso(),
    );
  return { id, name, token };
}
export function revokeKnowledgeBot(actor: IntelligenceActor, id: string) {
  if (!actor.owner) throw new IntelligenceError("Owner access required.", 403);
  db()
    .prepare("UPDATE lifecycle_knowledge_bots SET revoked_at=? WHERE id=?")
    .run(nowIso(), id);
}
export function knowledgeBotActor(
  header: string | null,
): IntelligenceActor | null {
  const token = /^Bearer (cdk_[A-Za-z0-9_-]{43})$/i.exec(header || "")?.[1];
  if (!token) return null;
  const row = db()
    .prepare(
      "SELECT * FROM lifecycle_knowledge_bots WHERE token_hash=? AND revoked_at IS NULL",
    )
    .get(createHash("sha256").update(token).digest("hex")) as
    | {
        id: string;
        client_ids: string;
        global_access: number;
        can_write: number;
      }
    | undefined;
  if (!row) return null;
  db()
    .prepare("UPDATE lifecycle_knowledge_bots SET last_used_at=? WHERE id=?")
    .run(nowIso(), row.id);
  return {
    id: `bot:${row.id}`,
    bot: true,
    global: !!row.global_access,
    clients: JSON.parse(row.client_ids),
    write: !!row.can_write,
  };
}
