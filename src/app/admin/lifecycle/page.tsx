"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { AttributionRollupPanel } from "@/components/lifecycle/AttributionRollupPanel";
import { ConversionLogPanel } from "@/components/lifecycle/ConversionLogPanel";
import { AutomationsPanel } from "@/components/lifecycle/AutomationsPanel";
import { ClientHub } from "@/components/lifecycle/ClientHub";
import { SubjectBankPanel } from "@/components/lifecycle/SubjectBankPanel";
import { KnowledgePanel } from "@/components/lifecycle/KnowledgePanel";
import { LinkedInHub } from "@/components/lifecycle/LinkedInHub";
import { NotesPanel } from "@/components/lifecycle/NotesPanel";
import { ReportPanel } from "@/components/lifecycle/ReportPanel";
import { ToolsPanel } from "@/components/lifecycle/ToolsPanel";
import type { LifecycleDashboard } from "@/components/lifecycle/types";

type Tool =
  | "subjects"
  | "linkedin"
  | "automations"
  | "sops"
  | "knowledge"
  | "notes"
  | "report"
  | "tools"
  | "wins"
  | "conversions";

const HUB_TOOLS: Array<{ id: Tool; label: string }> = [
  { id: "wins", label: "Email & SMS wins" },
  { id: "conversions", label: "Conversion log" },
  { id: "subjects", label: "Subject lines" },
  { id: "automations", label: "Automations" },
  { id: "report", label: "Account report" },
  { id: "tools", label: "GHL tools" },
  { id: "sops", label: "Playbooks" },
  { id: "knowledge", label: "Knowledge" },
  { id: "notes", label: "Notes" },
  { id: "linkedin", label: "LinkedIn" },
];

export default function LifecyclePage() {
  const router = useRouter();
  const [tool, setTool] = useState<Tool | null>(null);
  const [data, setData] = useState<LifecycleDashboard | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [denied, setDenied] = useState(false);

  useEffect(() => {
    const previous = document.title;
    document.title = "Email Department Hub · Campaign Desk";
    return () => {
      document.title = previous;
    };
  }, []);

  const loadTools = useCallback(async (force = false) => {
    if (force) setSyncing(true);
    try {
      const res = await fetch(`/api/lifecycle${force ? "?refresh=1" : ""}`);
      if (res.status === 401) {
        setDenied(true);
        return;
      }
      if (res.ok) setData(await res.json());
    } finally {
      setSyncing(false);
    }
  }, []);

  useEffect(() => {
    // Email wins loads its own GHL scan — skip the heavy Lifecycle tools sync.
    if (tool && tool !== "wins" && tool !== "conversions" && !data) void loadTools();
  }, [tool, data, loadTools]);

  useEffect(() => {
    if (denied) router.push("/login");
  }, [denied, router]);

  const refresh = useCallback(() => void loadTools(false), [loadTools]);

  return (
    <div className="lh-page email-hub">
      <header className="edh-bar">
        <h1>Email Department Hub</h1>
        <Link className="btn btn-ghost btn-sm" href="/admin/lifecycle/intelligence">Knowledge & industries ↗</Link>
        {tool ? (
          <div className="edh-bar-actions">
            {tool === "linkedin" || tool === "tools" ? (
              <button
                className="btn btn-ghost btn-sm"
                disabled={syncing}
                onClick={() => void loadTools(true)}
              >
                {syncing ? "Syncing" : "Resync"}
              </button>
            ) : null}

          </div>
        ) : null}
      </header>
      <nav className="hub-nav" aria-label="Email department">
        <button type="button" aria-pressed={!tool} onClick={() => setTool(null)}>Clients</button>
        {HUB_TOOLS.slice(0, 2).map(item => (
          <button key={item.id} type="button" aria-pressed={tool === item.id} onClick={() => setTool(item.id)}>
            {item.label}
          </button>
        ))}
        <select aria-label="More sections" value={HUB_TOOLS.slice(0, 2).some(item => item.id === tool) ? "" : tool || ""} onChange={event => setTool(event.target.value as Tool)}>
          <option value="" disabled>More sections</option>
          {HUB_TOOLS.slice(2).map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select>
      </nav>

      {tool === null ? (
        <ClientHub
          onOpenTools={() => setTool("tools")}
        />
      ) : null}

      {tool === "conversions" ? (
        <div className="hud">
          <div className="hud-page">
            <ConversionLogPanel />
          </div>
        </div>
      ) : null}

      {tool === "wins" ? (
        <div className="hud">
          <div className="hud-page">
            <AttributionRollupPanel
              onOpenClient={(clientId) => {
                setTool(null);
                if (typeof window !== "undefined") {
                  const url = new URL(window.location.href);
                  url.searchParams.set("client", clientId);
                  window.history.replaceState({}, "", url.toString());
                  window.dispatchEvent(new PopStateEvent("popstate"));
                }
              }}
            />
          </div>
        </div>
      ) : null}

      {tool && tool !== "wins" && tool !== "conversions" && !data ? <p className="lh-empty">Loading…</p> : null}

      {tool && tool !== "wins" && tool !== "conversions" && data ? (
        <div className="hud">
          <div className="hud-page">
            {tool === "linkedin" ? (
              <LinkedInHub
                data={data.linkedIn}
                clients={data.clients}
                counts={data.counts}
                refreshSettings={data.refreshSettings}
                onChanged={refresh}
              />
            ) : null}
            {tool === "automations" ? (
              <AutomationsPanel
                automations={data.automations}
                ghl={data.ghl}
                clients={data.clients}
                onChanged={refresh}
              />
            ) : null}
            {tool === "sops" ? (
              <div className="hud-panel">
                <div className="hud-panel-head">
                  <h2 className="hud-panel-title">Playbooks</h2>
                  <Link href="/admin/hub" className="hud-link">
                    Edit in Team Hub
                  </Link>
                </div>
                {data.sops.length === 0 ? (
                  <p className="hud-empty">No SOPs written yet.</p>
                ) : (
                  data.sops.map((s) => (
                    <div key={s.id} className="hud-row">
                      <span>
                        {s.link ? (
                          <a href={s.link} target="_blank" rel="noreferrer">
                            {s.title}
                          </a>
                        ) : (
                          s.title
                        )}
                      </span>
                      <span className="hud-row-meta">{s.category || "Uncategorised"}</span>
                    </div>
                  ))
                )}
              </div>
            ) : null}
            {tool === "knowledge" ? <KnowledgePanel /> : null}
            {tool === "notes" ? (
              <NotesPanel
                notes={data.notes}
                links={data.links}
                clients={data.clients}
                onChanged={refresh}
              />
            ) : null}
            {tool === "subjects" ? <SubjectBankPanel /> : null}
            {tool === "report" ? <ReportPanel clients={data.clients} /> : null}
            {tool === "tools" ? <ToolsPanel /> : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
