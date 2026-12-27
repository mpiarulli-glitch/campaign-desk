"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import type { KnowledgeRecord } from "@/lib/lifecycle-intelligence";
type Client = { id: string; name: string };
type Industry = Client & { clients: Client[] };
type Bot = {
  id: string;
  name: string;
  client_ids: string;
  global_access: number;
  can_write: number;
  revoked_at: string | null;
  last_used_at: string | null;
};
const base = "/api/lifecycle/intelligence";
const blank = (): Partial<KnowledgeRecord> => ({
  kind: "document",
  title: "",
  body: "",
  scope: "department",
  scopeId: "",
  status: "draft",
  tags: [],
  evidence: "",
  hypothesis: "",
  outcome: "",
  interpretation: "",
  nextAction: "",
  confidence: "low",
});
async function api(path: string, method = "GET", body?: unknown) {
  const response = await fetch(path, {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
  });
  const data = await response.json();
  if (!response.ok) throw Error(data.error || "Unable to load. Please retry.");
  return data;
}
export function IntelligenceHub() {
  const [tab, setTab] = useState("library"),
    [records, setRecords] = useState<KnowledgeRecord[]>([]),
    [industries, setIndustries] = useState<Industry[]>([]),
    [clients, setClients] = useState<Client[]>([]),
    [permissions, setPermissions] = useState({
      global: false,
      write: false,
      owner: false,
    });
  const [loading, setLoading] = useState(true),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [query, setQuery] = useState(""),
    [scopeFilter, setScopeFilter] = useState(""),
    [statusFilter, setStatusFilter] = useState("");
  const [reading, setReading] = useState(false);
  const [original, setOriginal] = useState("");
  const [editor, setEditor] = useState<Partial<KnowledgeRecord> | null>(null),
    [history, setHistory] = useState<KnowledgeRecord[]>([]),
    [industryName, setIndustryName] = useState(""),
    [bots, setBots] = useState<Bot[]>([]),
    [botName, setBotName] = useState(""),
    [botClients, setBotClients] = useState<string[]>([]),
    [botGlobal, setBotGlobal] = useState(false),
    [botWrite, setBotWrite] = useState(false),
    [newToken, setNewToken] = useState("");
  const load = useCallback(async () => {
    try {
      const [library, groups] = await Promise.all([
        api(base),
        api(`${base}/industries`),
      ]);
      setRecords(library.records);
      setPermissions(library.permissions);
      setIndustries(groups.industries);
      setClients(groups.clients);
      setError("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    if (tab === "bots" && permissions.owner)
      void api(`${base}/bots`)
        .then((d) => setBots(d.bots))
        .catch((e) => setError(e.message));
  }, [tab, permissions.owner]);
  const dirty = !!editor && JSON.stringify(editor) !== original;
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  const editorOpen = !!editor;
  useEffect(() => {
    if (!editorOpen) return;
    const previous = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const panel = document.querySelector<HTMLElement>(".ki-editor");
    panel?.querySelector<HTMLElement>("button,input,select,textarea")?.focus();
    const trap = (event: KeyboardEvent) => {
      if (event.key !== "Tab" || !panel) return;
      const controls = [
        ...panel.querySelectorAll<HTMLElement>(
          "button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),summary,a[href]",
        ),
      ];
      const first = controls[0],
        last = controls[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    };
    document.addEventListener("keydown", trap);
    return () => {
      document.body.style.overflow = overflow;
      document.removeEventListener("keydown", trap);
      previous?.focus();
    };
  }, [editorOpen]);
  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const edit = (r?: KnowledgeRecord) => {
    setReading(!!r);
    setHistory([]);
    const next: Partial<KnowledgeRecord> = r
      ? { ...r }
      : {
          ...blank(),
          kind: tab === "learnings" ? "learning" : "document",
          scope: permissions.global ? "department" : "account",
          scopeId: permissions.global ? "" : clients[0]?.id || "",
        };
    setEditor(next);
    setOriginal(JSON.stringify(next));
  };
  const filtered = records.filter(
    (r) =>
      (tab !== "learnings" || r.kind === "learning") &&
      (!scopeFilter ||
        (scopeFilter === "department"
          ? r.scope === "department"
          : r.scopeId === scopeFilter)) &&
      (!statusFilter || r.status === statusFilter) &&
      [r.title, r.body, r.tags.join(" "), r.outcome, r.interpretation]
        .join(" ")
        .toLowerCase()
        .includes(query.toLowerCase()),
  );
  const scopeName = (r: KnowledgeRecord) =>
    r.scope === "department"
      ? "Department"
      : r.scope === "account"
        ? clients.find((c) => c.id === r.scopeId)?.name || "Account"
        : industries.find((i) => i.id === r.scopeId)?.name || "Industry";
  const editorWritable =
    permissions.write && (editor?.scope === "account" || permissions.global);
  const field = (
    key: keyof KnowledgeRecord,
    label: string,
    multiline = false,
    required = false,
  ) => (
    <label className="ki-field" key={key}>
      {label}
      {multiline ? (
        <textarea
          rows={key === "body" ? 10 : 3}
          required={required}
          value={String(editor?.[key] || "")}
          onChange={(e) => setEditor({ ...editor, [key]: e.target.value })}
        />
      ) : (
        <input
          required={required}
          maxLength={key === "title" ? 200 : 8000}
          value={String(editor?.[key] || "")}
          onChange={(e) => setEditor({ ...editor, [key]: e.target.value })}
        />
      )}
    </label>
  );
  return (
    <main className="ki-hub">
      <header className="ki-header">
        <div>
          <Link href="/admin/lifecycle" className="ki-back">
            ← Email Department
          </Link>
          <p className="ki-eyebrow">TEAM KNOWLEDGE · SHARED MEMORY</p>
          <h1>Learn once. Build on it.</h1>
          <p>
            Connect account experience to better work across the department.
          </p>
        </div>
        <button
          className="btn btn-primary"
          disabled={loading || !permissions.write}
          onClick={() => edit()}
        >
          + New resource
        </button>
      </header>
      <nav className="ki-nav" aria-label="Knowledge hub">
        {[
          ["library", "Knowledge library"],
          ["industries", "Industries"],
          ["learnings", "Learnings"],
          ...(permissions.owner ? [["bots", "Bot access"]] : []),
        ].map(([id, label]) => (
          <button
            key={id}
            aria-pressed={tab === id}
            onClick={() => {
              setTab(id);
              setScopeFilter("");
            }}
          >
            {label}
          </button>
        ))}
      </nav>
      {error && (
        <div role="alert" className="ki-error">
          {error} <button onClick={() => void load()}>Retry loading</button>
        </div>
      )}
      {loading ? (
        <div role="status" className="ki-empty">
          Loading your department workspace…
        </div>
      ) : null}
      {!loading && (tab === "library" || tab === "learnings") && (
        <>
          <div className="ki-filters">
            <input
              aria-label="Search resources"
              placeholder="Search titles, notes, tags…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <select
              aria-label="Filter scope"
              value={scopeFilter}
              onChange={(e) => setScopeFilter(e.target.value)}
            >
              <option value="">Every workspace</option>
              <option value="department">Department</option>
              <optgroup label="Industries">
                {industries.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.name}
                  </option>
                ))}
              </optgroup>
              <optgroup label="Accounts">
                {clients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </optgroup>
            </select>
            <select
              aria-label="Filter status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="">Every status</option>
              {["draft", "proposed", "approved", "archived"].map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
            <span>{filtered.length} resources</span>
          </div>
          {!filtered.length ? (
            <section className="ki-empty">
              <h2>
                {tab === "learnings"
                  ? "Turn experience into your next advantage."
                  : "Your team's knowledge starts here."}
              </h2>
              <p>
                {query || scopeFilter || statusFilter
                  ? "No resources match these filters."
                  : "Add a playbook, training resource, or evidence-backed learning. Nothing here is generated or prefilled."}
              </p>
              <button className="btn btn-primary" onClick={() => edit()}>
                Create {tab === "learnings" ? "learning" : "resource"}
              </button>
            </section>
          ) : (
            <div className="ki-grid">
              {filtered.map((r) => (
                <button className="ki-card" key={r.id} onClick={() => edit(r)}>
                  <div className="ki-card-top">
                    <span>
                      {r.kind === "learning" ? "↗ Learning" : "▤ Document"}
                    </span>
                    <span className={`ki-status ${r.status}`}>{r.status}</span>
                  </div>
                  <h2>{r.title}</h2>
                  <p>
                    {(r.kind === "learning" ? r.outcome : r.body).slice(
                      0,
                      180,
                    ) || "No content added yet."}
                  </p>
                  <div className="ki-tags">
                    {r.tags.map((t) => (
                      <span key={t}>{t}</span>
                    ))}
                  </div>
                  <footer>
                    {scopeName(r)}
                    <small>
                      v{r.version} · {r.updatedBy} ·{" "}
                      {new Date(r.updatedAt).toLocaleDateString()}
                    </small>
                  </footer>
                </button>
              ))}
            </div>
          )}
        </>
      )}
      {!loading && tab === "industries" && (
        <>
          <div className="ki-section-heading">
            <div>
              <h2>Industry workspaces</h2>
              <p>
                Group real accounts and gather lessons that apply to their
                market.
              </p>
            </div>
            {permissions.global && (
              <form
                className="ki-inline"
                onSubmit={(e) => {
                  e.preventDefault();
                  void run(async () => {
                    await api(`${base}/industries`, "POST", {
                      name: industryName,
                    });
                    setIndustryName("");
                    await load();
                  });
                }}
              >
                <input
                  aria-label="New industry name"
                  placeholder="Industry name"
                  required
                  maxLength={100}
                  value={industryName}
                  onChange={(e) => setIndustryName(e.target.value)}
                />
                <button className="btn btn-primary" disabled={busy}>
                  Add industry
                </button>
              </form>
            )}
          </div>
          {!industries.length && (
            <div className="ki-empty">
              No industries yet. Create the groups your department uses.
            </div>
          )}
          <div className="ki-grid">
            {industries.map((i) => (
              <section className="ki-card" key={i.id}>
                <div className="ki-card-top">
                  <span>Industry</span>
                  <span>{i.clients.length} accounts</span>
                </div>
                <h2>{i.name}</h2>
                <p>
                  {i.clients.map((c) => c.name).join(" · ") ||
                    "No accounts assigned yet."}
                </p>
                <button
                  className="btn btn-ghost"
                  onClick={() => {
                    setTab("library");
                    setScopeFilter(i.id);
                  }}
                >
                  View industry resources (
                  {
                    records.filter(
                      (r) => r.scope === "industry" && r.scopeId === i.id,
                    ).length
                  }
                  ) →
                </button>
              </section>
            ))}
          </div>
          <section className="ki-panel">
            <h2>Account grouping</h2>
            <p>
              Assignments are explicit. Changing a group never moves private
              account records into shared knowledge.
            </p>
            <div className="ki-account-list">
              {clients.map((c) => (
                <div key={c.id}>
                  <Link href={`/admin/lifecycle/clients/${c.id}`}>
                    {c.name}
                  </Link>
                  <select
                    aria-label={`Industry for ${c.name}`}
                    disabled={busy || !permissions.global}
                    value={
                      industries.find((i) =>
                        i.clients.some((a) => a.id === c.id),
                      )?.id || ""
                    }
                    onChange={(e) =>
                      void run(async () => {
                        await api(`${base}/industries`, "PATCH", {
                          clientId: c.id,
                          industryId: e.target.value,
                        });
                        await load();
                      })
                    }
                  >
                    <option value="">Ungrouped</option>
                    {industries.map((i) => (
                      <option key={i.id} value={i.id}>
                        {i.name}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
          </section>
        </>
      )}
      {!loading && tab === "bots" && permissions.owner && (
        <>
          <section className="ki-panel">
            <h2>Give each bot its own access</h2>
            <p>
              Keys are shown once. Bots can read their workspaces and propose
              resources, but cannot approve guidance or manage other bots.
            </p>
            <form
              className="ki-bot-form"
              onSubmit={(e) => {
                e.preventDefault();
                void run(async () => {
                  const result = await api(`${base}/bots`, "POST", {
                    name: botName,
                    clientIds: botClients,
                    globalAccess: botGlobal,
                    canWrite: botWrite,
                  });
                  setNewToken(result.token);
                  setBotName("");
                  setBots((await api(`${base}/bots`)).bots);
                });
              }}
            >
              <label className="ki-field">
                Bot name
                <input
                  required
                  maxLength={100}
                  value={botName}
                  onChange={(e) => setBotName(e.target.value)}
                  placeholder="e.g. Lifecycle Research"
                />
              </label>
              <fieldset>
                <legend>Account access</legend>
                <div className="ki-checks">
                  {clients.map((c) => (
                    <label key={c.id}>
                      <input
                        type="checkbox"
                        checked={botClients.includes(c.id)}
                        onChange={(e) =>
                          setBotClients(
                            e.target.checked
                              ? [...botClients, c.id]
                              : botClients.filter((id) => id !== c.id),
                          )
                        }
                      />
                      {c.name}
                    </label>
                  ))}
                </div>
              </fieldset>
              <label className="ki-checkbox">
                <input
                  type="checkbox"
                  checked={botGlobal}
                  onChange={(e) => setBotGlobal(e.target.checked)}
                />{" "}
                Access all department and industry resources, including drafts
              </label>
              <label className="ki-checkbox">
                <input
                  type="checkbox"
                  checked={botWrite}
                  onChange={(e) => setBotWrite(e.target.checked)}
                />{" "}
                Allow creating and updating unapproved resources in assigned
                workspaces
              </label>
              <button className="btn btn-primary" disabled={busy}>
                Create bot key
              </button>
            </form>
            {newToken && (
              <div className="ki-token">
                <strong>Save this key now. It will not be shown again.</strong>
                <textarea
                  readOnly
                  aria-label="New bot API key"
                  value={newToken}
                />
                <button
                  className="btn btn-ghost"
                  onClick={() => setNewToken("")}
                >
                  I saved it · hide key
                </button>
              </div>
            )}
          </section>
          <section className="ki-panel">
            <h2>Connected bot identities</h2>
            {!bots.length ? (
              <p>No bot keys created yet.</p>
            ) : (
              bots.map((bot) => (
                <div className="ki-bot-row" key={bot.id}>
                  <div>
                    <strong>{bot.name}</strong>
                    <p>
                      {bot.revoked_at
                        ? "Revoked"
                        : bot.can_write
                          ? "Read + propose"
                          : "Read only"}{" "}
                      · {JSON.parse(bot.client_ids).length} accounts
                      {bot.global_access ? " + department/industries" : ""}
                    </p>
                    <small>
                      {bot.last_used_at
                        ? `Last used ${new Date(bot.last_used_at).toLocaleString()}`
                        : "Not used yet"}
                    </small>
                  </div>
                  <button
                    className="btn btn-ghost"
                    disabled={busy || !!bot.revoked_at}
                    onClick={() =>
                      void run(async () => {
                        await api(`${base}/bots?id=${bot.id}`, "DELETE");
                        setBots((await api(`${base}/bots`)).bots);
                      })
                    }
                  >
                    Revoke
                  </button>
                </div>
              ))
            )}
          </section>
          <section className="ki-panel">
            <h2>API quick start</h2>
            <p>
              Send <code>Authorization: Bearer YOUR_BOT_KEY</code> with each
              request. Keys belong in bot secrets, never in documents.
            </p>
            <pre>{`GET /api/bots/knowledge?status=approved&q=welcome\nGET /api/bots/knowledge/context?clientId=ACCOUNT_ID\nPOST /api/bots/knowledge\nGET /api/bots/knowledge/RECORD_ID\nPATCH /api/bots/knowledge/RECORD_ID`}</pre>
            <p>
              The context endpoint returns approved department, industry and
              account resources. PATCH requires the current version number. Full
              integration instructions are in the repository documentation.
            </p>
          </section>
        </>
      )}
      {editor && (
        <div className="ki-overlay">
          <section
            className="ki-editor"
            role="dialog"
            aria-modal="true"
            aria-labelledby="ki-editor-title"
          >
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void run(async () => {
                  await api(
                    editor.id ? `${base}/${editor.id}` : base,
                    editor.id ? "PATCH" : "POST",
                    { ...editor, tags: editor.tags?.filter(Boolean) },
                  );
                  setEditor(null);
                  await load();
                });
              }}
            >
              <header>
                <div>
                  <p className="ki-eyebrow">
                    {editor.id
                      ? `VERSION ${editor.version} · ${editor.author}`
                      : "NEW RESOURCE"}
                  </p>
                  <h2 id="ki-editor-title">
                    {editor.kind === "learning"
                      ? "Capture a learning"
                      : "Build your shared knowledge"}
                  </h2>
                </div>
                <button
                  type="button"
                  className="btn btn-ghost"
                  disabled={busy}
                  onClick={() => {
                    if (
                      !dirty ||
                      window.confirm("Close without saving these changes?")
                    )
                      setEditor(null);
                  }}
                >
                  Close
                </button>
              </header>
              {error && (
                <div role="alert" className="ki-error">
                  {error}
                </div>
              )}
              {editor.id && (
                <div className="ki-reader-nav">
                  <button
                    type="button"
                    className="btn btn-ghost"
                    aria-pressed={reading}
                    onClick={() => setReading(true)}
                  >
                    Read
                  </button>
                  {editorWritable && (
                    <button
                      type="button"
                      className="btn btn-ghost"
                      aria-pressed={!reading}
                      onClick={() => setReading(false)}
                    >
                      Edit
                    </button>
                  )}
                </div>
              )}
              {reading ? (
                <article className="ki-reading">
                  <span className={`ki-status ${editor.status}`}>
                    {editor.status}
                  </span>
                  <h1>{editor.title}</h1>
                  <p className="ki-reading-body">{editor.body}</p>
                  {editor.kind === "learning" &&
                    [
                      ["Hypothesis", editor.hypothesis],
                      ["Observed result", editor.outcome],
                      ["Interpretation", editor.interpretation],
                      ["Next action", editor.nextAction],
                      ["Confidence", editor.confidence],
                    ].map(([label, value]) => (
                      <section key={label}>
                        <h3>{label}</h3>
                        <p>{value || "Not recorded"}</p>
                      </section>
                    ))}
                  <h3>Evidence & sources</h3>
                  <p>{editor.evidence || "No evidence attached yet."}</p>
                  <small>
                    Last updated by {editor.updatedBy} · v{editor.version}
                  </small>
                </article>
              ) : (
                <fieldset className="ki-edit-fields" disabled={!editorWritable}>
                  <div className="ki-form-grid">
                    <label className="ki-field">
                      Resource type
                      <select
                        value={editor.kind}
                        onChange={(e) =>
                          setEditor({
                            ...editor,
                            kind: e.target.value as KnowledgeRecord["kind"],
                          })
                        }
                      >
                        <option value="document">Document / playbook</option>
                        <option value="learning">Learning record</option>
                      </select>
                    </label>
                    <label className="ki-field">
                      Workspace
                      <select
                        value={editor.scope}
                        onChange={(e) =>
                          setEditor({
                            ...editor,
                            scope: e.target.value as KnowledgeRecord["scope"],
                            scopeId: "",
                          })
                        }
                      >
                        {permissions.global && (
                          <>
                            <option value="department">Department</option>
                            <option value="industry">Industry</option>
                          </>
                        )}
                        <option value="account">Account</option>
                      </select>
                    </label>
                    {editor.scope !== "department" && (
                      <label className="ki-field">
                        {editor.scope === "account" ? "Account" : "Industry"}
                        <select
                          required
                          value={editor.scopeId}
                          onChange={(e) =>
                            setEditor({ ...editor, scopeId: e.target.value })
                          }
                        >
                          <option value="">Choose…</option>
                          {(editor.scope === "account"
                            ? clients
                            : industries
                          ).map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                    <label className="ki-field">
                      Status
                      <select
                        value={editor.status}
                        onChange={(e) =>
                          setEditor({
                            ...editor,
                            status: e.target.value as KnowledgeRecord["status"],
                          })
                        }
                      >
                        {[
                          "draft",
                          "proposed",
                          ...(permissions.global ? ["approved"] : []),
                          "archived",
                        ].map((s) => (
                          <option key={s}>{s}</option>
                        ))}
                      </select>
                    </label>
                  </div>
                  {field("title", "Title", false, true)}
                  {field("body", "Document / supporting notes", true)}
                  <label className="ki-field">
                    Tags · comma separated
                    <input
                      value={editor.tags?.join(", ") || ""}
                      onChange={(e) =>
                        setEditor({
                          ...editor,
                          tags: e.target.value.split(",").map((t) => t.trim()),
                        })
                      }
                    />
                  </label>
                  {editor.kind === "learning" && (
                    <>
                      <div className="ki-divider">
                        OBSERVATION → INTERPRETATION → NEXT STEP
                      </div>
                      {field("hypothesis", "What did we test, and why?", true)}
                      {field(
                        "outcome",
                        "What happened? Include actual metrics and reporting dates.",
                        true,
                        true,
                      )}
                      {field(
                        "interpretation",
                        "What might explain it? Separate evidence from assumptions.",
                        true,
                        true,
                      )}
                      {field(
                        "nextAction",
                        "What should we do next, and where does it apply?",
                        true,
                        true,
                      )}
                      <label className="ki-field">
                        Confidence
                        <select
                          value={editor.confidence}
                          onChange={(e) =>
                            setEditor({
                              ...editor,
                              confidence: e.target
                                .value as KnowledgeRecord["confidence"],
                            })
                          }
                        >
                          {["low", "medium", "high"].map((c) => (
                            <option key={c}>{c}</option>
                          ))}
                        </select>
                      </label>
                    </>
                  )}
                  {field(
                    "evidence",
                    "Evidence / source links · include reporting period and attribution settings",
                    true,
                  )}
                </fieldset>
              )}
              {editor.id && (
                <details
                  onToggle={(e) => {
                    if (e.currentTarget.open)
                      void api(`${base}/${editor.id}`)
                        .then((d) => setHistory(d.history))
                        .catch((e) => setError(e.message));
                  }}
                >
                  <summary>Version history</summary>
                  {history.map((v) => (
                    <article className="ki-version" key={v.version}>
                      <strong>
                        v{v.version} · {v.updatedBy} · {v.status}
                      </strong>
                      <small>{new Date(v.updatedAt).toLocaleString()}</small>
                      <p>{v.title}</p>
                      <pre>
                        {JSON.stringify(
                          {
                            body: v.body,
                            hypothesis: v.hypothesis,
                            outcome: v.outcome,
                            interpretation: v.interpretation,
                            nextAction: v.nextAction,
                            evidence: v.evidence,
                          },
                          null,
                          2,
                        )}
                      </pre>
                    </article>
                  ))}
                </details>
              )}
              <footer>
                <span>Saved versions keep their author and evidence.</span>
                {!reading && editorWritable && (
                  <button className="btn btn-primary" disabled={busy}>
                    {busy ? "Saving…" : "Save resource"}
                  </button>
                )}
              </footer>
            </form>
          </section>
        </div>
      )}
    </main>
  );
}
